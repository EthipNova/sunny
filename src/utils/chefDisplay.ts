/**
 * Pure local types and helpers exclusively for the read-only Chef display pages
 * (/chef and /chef/history). Kept self-contained so shared types/helpers stay untouched.
 */

export type ChefLiveOrderStatus = "placed" | "accepted" | "preparing";
export type ChefHistoryRange = "7d" | "30d" | "all";
export type ChefRealtimeState = "connecting" | "subscribed" | "error" | "closed";

export const CHEF_LIVE_STATUSES: readonly ChefLiveOrderStatus[] = [
  "placed",
  "accepted",
  "preparing",
];

export const CHEF_HISTORY_TRIGGER_STATUSES: readonly string[] = [
  "ready",
  "served",
  "completed",
  "cancelled",
];

export const CHEF_LIVE_PAGE_SIZE = 25;
export const CHEF_HISTORY_PAGE_SIZE = 25;
export const CHEF_RPC_MISSING_MESSAGE = "Database update pending, contact admin";
export const CHEF_TABLE_UNAVAILABLE_TEXT = "Table info unavailable";
export const CHEF_ITEMS_UNAVAILABLE_TEXT = "Items could not be loaded";
export const CHEF_NO_ITEMS_TEXT = "No items recorded";

export interface ChefOrderItem {
  id: number;
  order_id: number;
  item_name: string;
  quantity: number;
  special_instructions?: string | null;
}

export interface ChefTableRow {
  id: number;
  table_number: string;
}

export interface ChefRawLiveOrder {
  id: number;
  order_number: string | null;
  table_id: number | null;
  order_type: "dine_in" | "takeaway";
  order_status: ChefLiveOrderStatus;
  notes?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface ChefLiveOrder extends ChefRawLiveOrder {
  table_number: string | null;
  order_items: ChefOrderItem[];
}

export interface ChefRawHistoryOrder {
  id: number;
  order_number: string | null;
  table_id: number | null;
  order_type: "dine_in" | "takeaway";
  order_status: string;
  notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  completion_at?: string | null;
  ready_previous_status?: string | null;
}

export interface ChefHistoryOrder extends ChefRawHistoryOrder {
  table_number: string | null;
  order_items: ChefOrderItem[];
}

export interface ChefLiveQueueResult {
  orders: ChefLiveOrder[];
  itemsLoaded: boolean;
  itemsError: string | null;
  tablesLoaded: boolean;
  tablesError: string | null;
  fetchedAt: number;
}

export interface ChefHistoryPageResult {
  total_count: number;
  page: number;
  page_size: number;
  orders: ChefHistoryOrder[];
  itemsLoaded: boolean;
  itemsError: string | null;
  tablesLoaded: boolean;
  tablesError: string | null;
  rpcMissing: boolean;
  rpcMissingMessage: string | null;
  fetchedAt: number;
}

export function clampPageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize)) return CHEF_HISTORY_PAGE_SIZE;
  return Math.min(100, Math.max(1, Math.floor(pageSize)));
}

export function normalizePage(page: number): number {
  if (!Number.isFinite(page)) return 0;
  return Math.max(0, Math.floor(page));
}

export function normalizeHistoryRange(range: string): ChefHistoryRange {
  if (range === "7d" || range === "30d" || range === "all") {
    return range;
  }
  return "all";
}

export function computeTotalPages(totalCount: number, pageSize: number): number {
  const safeSize = clampPageSize(pageSize);
  const safeTotal = Math.max(0, Math.floor(Number.isFinite(totalCount) ? totalCount : 0));
  return Math.max(1, Math.ceil(safeTotal / safeSize));
}

export function paginateLiveOrders<T>(
  orders: readonly T[],
  page: number,
  pageSize: number = CHEF_LIVE_PAGE_SIZE
): {
  items: T[];
  page: number;
  totalPages: number;
  otherPagesCount: number;
} {
  const safeSize = clampPageSize(pageSize);
  const totalPages = computeTotalPages(orders.length, safeSize);
  const clampedPage = Math.min(normalizePage(page), totalPages - 1);
  const start = clampedPage * safeSize;
  const items = orders.slice(start, start + safeSize);
  return {
    items,
    page: clampedPage,
    totalPages,
    otherPagesCount: Math.max(0, orders.length - items.length),
  };
}

export function isRpcMissingError(
  error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "PGRST202") return true;
  const combined = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return (
    combined.includes("pgrst202") ||
    combined.includes("could not find the function public.get_chef_order_history_page")
  );
}

export function isHistoryRelevantStatus(status: unknown): boolean {
  if (typeof status !== "string") return false;
  return CHEF_HISTORY_TRIGGER_STATUSES.includes(status.toLowerCase());
}

export function extractOrderIds(orders: ReadonlyArray<{ id: number }>): number[] {
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const order of orders) {
    if (typeof order.id === "number" && Number.isFinite(order.id) && !seen.has(order.id)) {
      seen.add(order.id);
      ids.push(order.id);
    }
  }
  return ids;
}

export function extractUniqueTableIds(
  orders: ReadonlyArray<{ table_id: number | null | undefined }>
): number[] {
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const order of orders) {
    const tid = order.table_id;
    if (typeof tid === "number" && Number.isFinite(tid) && tid > 0 && !seen.has(tid)) {
      seen.add(tid);
      ids.push(tid);
    }
  }
  return ids;
}

export function hydrateOrdersWithItemsAndTables<
  T extends { id: number; table_id: number | null }
>(
  orders: readonly T[],
  items: readonly ChefOrderItem[],
  tables: readonly ChefTableRow[]
): Array<T & { table_number: string | null; order_items: ChefOrderItem[] }> {
  const itemsByOrder = new Map<number, ChefOrderItem[]>();
  for (const item of items) {
    const existing = itemsByOrder.get(item.order_id);
    if (existing) {
      existing.push(item);
    } else {
      itemsByOrder.set(item.order_id, [item]);
    }
  }

  const tableMap = new Map<number, string>();
  for (const table of tables) {
    if (typeof table.id === "number" && table.table_number != null) {
      tableMap.set(table.id, String(table.table_number));
    }
  }

  return orders.map((order) => ({
    ...order,
    table_number: order.table_id !== null ? tableMap.get(order.table_id) ?? null : null,
    order_items: itemsByOrder.get(order.id) ?? [],
  }));
}

export function parseChefHistoryRpcPayload(
  data: unknown,
  fallbackPage: number,
  fallbackPageSize: number
): {
  total_count: number;
  page: number;
  page_size: number;
  orders: ChefRawHistoryOrder[];
} {
  if (!data || typeof data !== "object") {
    return {
      total_count: 0,
      page: normalizePage(fallbackPage),
      page_size: clampPageSize(fallbackPageSize),
      orders: [],
    };
  }

  const obj = data as Record<string, unknown>;
  const totalCountRaw = Number(obj.total_count ?? 0);
  const pageRaw = Number(obj.page ?? fallbackPage);
  const pageSizeRaw = Number(obj.page_size ?? fallbackPageSize);
  const rawOrders = Array.isArray(obj.orders) ? obj.orders : [];

  const orders: ChefRawHistoryOrder[] = rawOrders
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .map((row) => ({
      id: Number(row.id),
      order_number: row.order_number != null ? String(row.order_number) : null,
      table_id: row.table_id != null ? Number(row.table_id) : null,
      order_type: row.order_type === "takeaway" ? "takeaway" : "dine_in",
      order_status: String(row.order_status ?? ""),
      notes: row.notes != null ? String(row.notes) : null,
      created_at: String(row.created_at ?? ""),
      updated_at: row.updated_at != null ? String(row.updated_at) : null,
      completion_at: row.completion_at != null ? String(row.completion_at) : null,
      ready_previous_status:
        row.ready_previous_status != null ? String(row.ready_previous_status) : null,
    }));

  return {
    total_count: Number.isFinite(totalCountRaw) ? Math.max(0, totalCountRaw) : 0,
    page: Number.isFinite(pageRaw) ? normalizePage(pageRaw) : normalizePage(fallbackPage),
    page_size: Number.isFinite(pageSizeRaw)
      ? clampPageSize(pageSizeRaw)
      : clampPageSize(fallbackPageSize),
    orders,
  };
}

export function formatChefLocation(
  orderType: "dine_in" | "takeaway",
  tableId: number | null,
  tableNumber: string | null,
  tablesLoaded: boolean = true
): string {
  if (tableId === null) {
    return orderType === "takeaway" ? "Takeaway" : "Dine-in";
  }
  if (!tablesLoaded) {
    return CHEF_TABLE_UNAVAILABLE_TEXT;
  }
  if (tableNumber && tableNumber.trim().length > 0) {
    return `TABLE ${tableNumber.trim()}`;
  }
  return CHEF_TABLE_UNAVAILABLE_TEXT;
}

export function formatLiveStatusBadge(status: ChefLiveOrderStatus): string {
  switch (status) {
    case "placed":
      return "NEW ORDER";
    case "accepted":
      return "ACCEPTED";
    case "preparing":
      return "PREPARING";
  }
}

export function formatHistoryStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case "ready":
      return "Ready";
    case "served":
      return "Served";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "placed":
      return "Placed";
    case "accepted":
      return "Accepted";
    case "preparing":
      return "Preparing";
    default:
      return status
        ? status.charAt(0).toUpperCase() + status.slice(1).toLowerCase()
        : "Unknown";
  }
}

export function findNewlyPlacedOrderIds(
  previousKnownPlacedIds: ReadonlySet<number> | null,
  nextOrders: ReadonlyArray<{ id: number; order_status: string }>
): number[] {
  if (previousKnownPlacedIds === null) {
    return [];
  }
  const newlyPlaced: number[] = [];
  for (const order of nextOrders) {
    if (order.order_status === "placed" && !previousKnownPlacedIds.has(order.id)) {
      newlyPlaced.push(order.id);
    }
  }
  return newlyPlaced;
}

export function elapsedMinutes(createdAt: string, nowMs: number = Date.now()): number {
  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 60000));
}

export function formatElapsedTime(minutes: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(minutes) ? minutes : 0));
  if (safe < 60) {
    return `${safe}m`;
  }
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hours}h ${String(mins).padStart(2, "0")}m`;
}

export function formatLocalTime12h(
  input: string | number | null | undefined
): string {
  if (input === null || input === undefined || input === "") return "—";
  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatLocalDateTime12h(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}
