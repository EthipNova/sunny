import { supabase } from "../lib/supabase";
import {
  CHEF_HISTORY_PAGE_SIZE,
  CHEF_LIVE_STATUSES,
  CHEF_RPC_MISSING_MESSAGE,
  clampPageSize,
  extractOrderIds,
  extractUniqueTableIds,
  hydrateOrdersWithItemsAndTables,
  isHistoryRelevantStatus,
  isRpcMissingError,
  normalizeHistoryRange,
  normalizePage,
  parseChefHistoryRpcPayload,
  type ChefHistoryPageResult,
  type ChefHistoryRange,
  type ChefLiveQueueResult,
  type ChefOrderItem,
  type ChefRawLiveOrder,
  type ChefRealtimeState,
  type ChefTableRow,
} from "../utils/chefDisplay";

export type {
  ChefLiveOrderStatus,
  ChefHistoryRange,
  ChefOrderItem,
  ChefLiveOrder,
  ChefHistoryOrder,
  ChefLiveQueueResult,
  ChefHistoryPageResult,
  ChefRealtimeState,
} from "../utils/chefDisplay";

interface BatchEnrichmentResult {
  items: ChefOrderItem[];
  itemsLoaded: boolean;
  itemsError: string | null;
  tables: ChefTableRow[];
  tablesLoaded: boolean;
  tablesError: string | null;
}

/**
 * Batch-loads order_items for the given order IDs and table numbers for the given table IDs
 * in at most one read-only query per table. Failures on either secondary lookup remain
 * non-fatal so authorized orders stay visible with explicit fallback labels.
 */
async function batchLoadItemsAndTables(
  orderIds: number[],
  tableIds: number[]
): Promise<BatchEnrichmentResult> {
  const itemsPromise =
    orderIds.length > 0
      ? supabase
          .from("order_items")
          .select("id, order_id, item_name, quantity, special_instructions")
          .in("order_id", orderIds)
          .order("id", { ascending: true })
      : Promise.resolve({ data: [] as ChefOrderItem[], error: null });

  const tablesPromise =
    tableIds.length > 0
      ? supabase
          .from("restaurant_tables")
          .select("id, table_number")
          .in("id", tableIds)
      : Promise.resolve({ data: [] as ChefTableRow[], error: null });

  const [itemsRes, tablesRes] = await Promise.all([itemsPromise, tablesPromise]);

  const itemsLoaded = !itemsRes.error;
  const itemsError = itemsRes.error
    ? `Could not load order_items (${itemsRes.error.code ?? "error"}): ${itemsRes.error.message}`
    : null;

  const tablesLoaded = !tablesRes.error;
  const tablesError = tablesRes.error
    ? `Could not load restaurant_tables (${tablesRes.error.code ?? "error"}): ${tablesRes.error.message}`
    : null;

  return {
    items: itemsLoaded ? ((itemsRes.data ?? []) as ChefOrderItem[]) : [],
    itemsLoaded,
    itemsError,
    tables: tablesLoaded ? ((tablesRes.data ?? []) as ChefTableRow[]) : [],
    tablesLoaded,
    tablesError,
  };
}

/**
 * Read-only fetch of active kitchen orders (`placed`, `accepted`, `preparing`), oldest first.
 */
export async function fetchChefQueue(): Promise<ChefLiveQueueResult> {
  const { data: orderData, error: ordersError } = await supabase
    .from("orders")
    .select(
      "id, order_number, table_id, order_type, order_status, notes, created_at, updated_at"
    )
    .in("order_status", [...CHEF_LIVE_STATUSES])
    .order("created_at", { ascending: true });

  if (ordersError) {
    throw new Error(
      `Failed to fetch live orders (${ordersError.code ?? "error"}): ${ordersError.message}`
    );
  }

  const rawOrders = (orderData ?? []) as ChefRawLiveOrder[];
  const orderIds = extractOrderIds(rawOrders);
  const tableIds = extractUniqueTableIds(rawOrders);

  const enrichment = await batchLoadItemsAndTables(orderIds, tableIds);

  return {
    orders: hydrateOrdersWithItemsAndTables(rawOrders, enrichment.items, enrichment.tables),
    itemsLoaded: enrichment.itemsLoaded,
    itemsError: enrichment.itemsError,
    tablesLoaded: enrichment.tablesLoaded,
    tablesError: enrichment.tablesError,
    fetchedAt: Date.now(),
  };
}

/**
 * Read-only paginated fetch of kitchen order history via `get_chef_order_history_page`.
 * Zero-based `page`, default range `'all'`, page size 25. Never falls back to client-side filtering.
 */
export async function fetchChefOrderHistoryPage(params: {
  range: ChefHistoryRange;
  page: number;
  pageSize?: number;
}): Promise<ChefHistoryPageResult> {
  const safeRange = normalizeHistoryRange(params.range);
  const safePage = normalizePage(params.page);
  const safePageSize = clampPageSize(params.pageSize ?? CHEF_HISTORY_PAGE_SIZE);

  const { data, error } = await supabase.rpc("get_chef_order_history_page", {
    p_range: safeRange,
    p_page: safePage,
    p_page_size: safePageSize,
  });

  if (error) {
    if (isRpcMissingError(error)) {
      return {
        total_count: 0,
        page: safePage,
        page_size: safePageSize,
        orders: [],
        itemsLoaded: true,
        itemsError: null,
        tablesLoaded: true,
        tablesError: null,
        rpcMissing: true,
        rpcMissingMessage: CHEF_RPC_MISSING_MESSAGE,
        fetchedAt: Date.now(),
      };
    }

    throw new Error(
      `Failed to load chef order history (${error.code ?? "error"}): ${error.message}`
    );
  }

  const parsed = parseChefHistoryRpcPayload(data, safePage, safePageSize);
  const orderIds = extractOrderIds(parsed.orders);
  const tableIds = extractUniqueTableIds(parsed.orders);

  const enrichment = await batchLoadItemsAndTables(orderIds, tableIds);

  return {
    total_count: parsed.total_count,
    page: parsed.page,
    page_size: parsed.page_size,
    orders: hydrateOrdersWithItemsAndTables(
      parsed.orders,
      enrichment.items,
      enrichment.tables
    ),
    itemsLoaded: enrichment.itemsLoaded,
    itemsError: enrichment.itemsError,
    tablesLoaded: enrichment.tablesLoaded,
    tablesError: enrichment.tablesError,
    rpcMissing: false,
    rpcMissingMessage: null,
    fetchedAt: Date.now(),
  };
}

/**
 * Subscribes to Realtime postgres_changes on `orders` and `order_items` for Current Orders.
 */
export function subscribeChefQueue(
  onUpdate: () => void,
  onStatusChange?: (state: ChefRealtimeState, message?: string) => void
): () => void {
  onStatusChange?.("connecting");

  const channel = supabase
    .channel("chef-live-queue")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, onUpdate)
    .subscribe((status, error) => {
      if (status === "SUBSCRIBED") {
        onStatusChange?.("subscribed");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        onStatusChange?.(
          "error",
          `Realtime ${status}: ${error?.message ?? "Subscription unavailable."}`
        );
      } else if (status === "CLOSED") {
        onStatusChange?.("closed");
      }
    });

  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Subscribes to Realtime changes on `orders` when an order reaches `ready` or later
 * (`ready`, `served`, `completed`, `cancelled`) for the Order History page.
 */
export function subscribeChefHistory(
  onOrderCompleted: () => void,
  onStatusChange?: (state: ChefRealtimeState, message?: string) => void
): () => void {
  onStatusChange?.("connecting");

  const channel = supabase
    .channel("chef-history-sync")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "orders" },
      (payload) => {
        const nextRow = (payload.new ?? null) as Record<string, unknown> | null;
        if (nextRow && isHistoryRelevantStatus(nextRow.order_status)) {
          onOrderCompleted();
        }
      }
    )
    .subscribe((status, error) => {
      if (status === "SUBSCRIBED") {
        onStatusChange?.("subscribed");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        onStatusChange?.(
          "error",
          `Realtime ${status}: ${error?.message ?? "Subscription unavailable."}`
        );
      } else if (status === "CLOSED") {
        onStatusChange?.("closed");
      }
    });

  return () => {
    void supabase.removeChannel(channel);
  };
}
