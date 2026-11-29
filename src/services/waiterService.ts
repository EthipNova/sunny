import { supabase } from "../lib/supabase.ts";
import type {
  MenuCategoryDb,
  MenuItemDb,
  RestaurantTableDb,
  OrderDb,
  OrderStatusHistoryDb,
  BillRequestDb,
  BillDb,
  NotificationDb,
  RestaurantSettingsDb,
  OrderType,
  OrderStatusDb,
  PaymentStatusDb,
  OrderHistorySummary,
  OrderHistoryPageResult,
  OrderDetailResult,
  HistoryFilterParams,
  AddItemPayload,
  CreateWaiterOrderParams,
  CreateWaiterOrderResponse,
} from "../types/database.ts";

export interface ActiveWaiterSummary {
  id: string;
  full_name: string;
}

export interface CreateOrderParams {
  waiterId?: string;
  waiterName: string;
  credential: string;
  clientRequestId?: string;
  orderType: OrderType;
  tableId?: number | null;
  tableNumber?: string;
  notes?: string;
  items: {
    menuItemId: number;
    name?: string;
    quantity: number;
    unitPrice?: number;
    specialInstructions?: string;
  }[];
  subtotal?: number;
  taxAmount?: number;
  serviceCharge?: number;
  totalAmount?: number;
}

export interface ModifyOrderItem {
  menuItemId: number;
  name?: string;
  quantity: number;
  unitPrice?: number;
  specialInstructions?: string;
}

export interface ModifyOrderParams {
  orderId: number;
  orderNumber?: string;
  waiterId?: string;
  items: ModifyOrderItem[];
  subtotal?: number;
  taxAmount?: number;
  serviceCharge?: number;
  totalAmount?: number;
  notes?: string;
  isCurrentlyPreparing?: boolean;
}

export interface ServiceResult<T> {
  data: T | null;
  error: Error | null;
  isRlsBlocked?: boolean;
  isConflict?: boolean;
  isDuplicate?: boolean;
}

interface AddItemsToExistingOrderSuccess {
  success: true;
  id: number | string;
  order_number: string;
}

type AddItemsToExistingOrderResponse =
  | AddItemsToExistingOrderSuccess
  | {
      success: false;
      error: string;
    };

function isAddItemsToExistingOrderResponse(
  data: unknown
): data is AddItemsToExistingOrderResponse {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }

  const response = data as Record<string, unknown>;
  if (response.success === false) {
    return typeof response.error === "string";
  }

  return (
    response.success === true &&
    (typeof response.id === "number" || typeof response.id === "string") &&
    typeof response.order_number === "string"
  );
}

interface OrderReadyError extends Error {
  code?: string;
}

interface MarkOrderReadyResult {
  order: Pick<OrderDb, "id" | "order_status">;
  alreadyReady: boolean;
}

interface MarkOrderReadyResponse {
  data: MarkOrderReadyResult | null;
  error: OrderReadyError | null;
  historyWarning?: OrderReadyError | null;
  refreshRequired?: boolean;
}

function orderReadyError(message: string, code?: string): OrderReadyError {
  const error: OrderReadyError = new Error(message);
  if (code) error.code = code;
  return error;
}

function isOrderStatusDb(status: unknown): status is OrderStatusDb {
  return (
    status === "placed" ||
    status === "accepted" ||
    status === "preparing" ||
    status === "ready" ||
    status === "served" ||
    status === "cancelled"
  );
}

export type CreateWaiterOrderMapping =
  | { ok: true; order: OrderDb; duplicate: boolean }
  | { ok: false; error: string; conflict: boolean };

/**
 * Pure mapper for the create_waiter_order structured JSONB contract.
 * - success === false & conflict === true -> idempotency conflict error
 * - success === false -> generic credential failure message
 * - success === true (with or without duplicate: true) -> treated as success
 */
export function mapCreateWaiterOrderResult(data: unknown): CreateWaiterOrderMapping {
  if (!data || typeof data !== "object") {
    return {
      ok: false,
      error: "Empty response received from order service.",
      conflict: false,
    };
  }

  const res = data as Partial<CreateWaiterOrderResponse>;

  if (res.success === false) {
    if ("conflict" in res && res.conflict) {
      return {
        ok: false,
        error:
          res.error ||
          "Idempotency conflict: request ID already associated with another staff attribution.",
        conflict: true,
      };
    }

    return {
      ok: false,
      error: res.error || "Incorrect waiter credential or account unavailable",
      conflict: false,
    };
  }

  const order = res as OrderDb & { duplicate?: boolean };
  if (!order.id) {
    return {
      ok: false,
      error: "Order creation returned an unexpected response.",
      conflict: false,
    };
  }

  return {
    ok: true,
    order,
    duplicate: Boolean(order.duplicate),
  };
}

// Track Supabase communication status
let hasRlsError = false;
let lastErrorMessage: string | null = null;

export function getSupabaseStatus() {
  return {
    isBlocked: hasRlsError,
    errorMessage: lastErrorMessage,
  };
}

/**
 * Waiter Service Layer
 * Directly connected to Supabase PostgreSQL database.
 * No mock data or silent fallback substitutions.
 */
/**
 * Safely parses the live get_waiter_order_history_page RPC JSONB response.
 * The RPC returns a single jsonb object: { total_count, limit, offset, orders[] }.
 * It is NOT an array (no data[0]).
 * Reads data.total_count and data.orders directly.
 * Maps fields strictly from the live RPC keys:
 * id, order_number, order_type, order_status, payment_status,
 * waiter_id, waiter_name, total_amount, subtotal, created_at, item_count.
 * Does NOT read table_number or updated_at.
 */
export function parseOrderHistoryResponse(data: unknown): OrderHistoryPageResult {
  if (!data || typeof data !== "object") {
    return {
      total_count: 0,
      limit: 20,
      offset: 0,
      orders: [],
    };
  }

  const rawObj = data as Record<string, unknown>;
  const totalCount =
    typeof rawObj.total_count === "number"
      ? rawObj.total_count
      : Number(rawObj.total_count || 0);
  const limit = typeof rawObj.limit === "number" ? rawObj.limit : Number(rawObj.limit || 20);
  const offset = typeof rawObj.offset === "number" ? rawObj.offset : Number(rawObj.offset || 0);

  const rawOrders = Array.isArray(rawObj.orders) ? rawObj.orders : [];

  const orders: OrderHistorySummary[] = rawOrders.map((rawItem: unknown) => {
    const item = (rawItem && typeof rawItem === "object" ? rawItem : {}) as Record<string, unknown>;
    return {
      id: Number(item.id),
      order_number: String(item.order_number ?? ""),
      order_type: item.order_type as OrderType,
      order_status: item.order_status as OrderStatusDb,
      payment_status: item.payment_status as PaymentStatusDb,
      waiter_id: String(item.waiter_id ?? ""),
      waiter_name: item.waiter_name != null ? String(item.waiter_name) : null,
      total_amount: Number(item.total_amount ?? 0),
      subtotal: Number(item.subtotal ?? 0),
      created_at: String(item.created_at ?? ""),
      item_count: Number(item.item_count ?? 0),
    };
  });

  return {
    total_count: isNaN(totalCount) ? 0 : totalCount,
    limit: isNaN(limit) ? 20 : limit,
    offset: isNaN(offset) ? 0 : offset,
    orders,
  };
}

export const waiterService = {
  /**
   * Fetch menu categories from menu_categories
   */
  async fetchCategories(): Promise<ServiceResult<MenuCategoryDb[]>> {
    try {
      const { data, error } = await supabase
        .from("menu_categories")
        .select("*")
        .eq("is_active", true)
        .order("display_order", { ascending: true });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchCategories] Supabase query failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch available items from menu_items
   */
  async fetchMenuItems(categoryId?: number): Promise<ServiceResult<MenuItemDb[]>> {
    try {
      let query = supabase
        .from("menu_items")
        .select("*, category:menu_categories(*)")
        .eq("is_available", true);

      if (categoryId) {
        query = query.eq("category_id", categoryId);
      }

      const { data, error } = await query;

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchMenuItems] Supabase query failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch restaurant settings (currency, tax rate, service charge)
   */
  async fetchRestaurantSettings(): Promise<ServiceResult<RestaurantSettingsDb>> {
    try {
      const { data, error } = await supabase
        .from("restaurant_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchRestaurantSettings] Supabase query failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      return { data, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch active waiters for the shared tablet waiter picker.
   * Calls secure RPC get_active_waiters() which exposes strictly (id, full_name)
   * to authorized staff roles, preventing exposure of email or personal profile data.
   */
  async fetchActiveWaiters(): Promise<ServiceResult<ActiveWaiterSummary[]>> {
    try {
      const { data, error } = await supabase.rpc("get_active_waiters");

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchActiveWaiters] get_active_waiters RPC failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: (data as ActiveWaiterSummary[]) || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch dining tables from restaurant_tables
   */
  async fetchTables(): Promise<ServiceResult<RestaurantTableDb[]>> {
    try {
      const { data, error } = await supabase
        .from("restaurant_tables")
        .select("*")
        .eq("is_active", true)
        .order("id", { ascending: true });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchTables] Supabase query failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch orders assigned to the logged-in waiter
   */
  async fetchWaiterOrders(waiterId: string): Promise<ServiceResult<OrderDb[]>> {
    try {
      const { data, error } = await supabase
        .from("orders")
        .select("*, table:restaurant_tables(*), order_items(*), bill_requests(*), bills(*, bill_items(*))")
        .eq("waiter_id", waiterId)
        .order("created_at", { ascending: false });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchWaiterOrders] Supabase query failed:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Submit a new customer order with line items atomically.
   * Invokes PostgreSQL RPC create_waiter_order to ensure atomic execution:
   * - Attribute order to selected active waiter (shared tablet)
   * - Table locking & occupancy check (if table selected)
   * - Trusted price lookup from menu_items
   * - Master order insertion
   * - Line items insertion
   * - Status history logging
   * - Kitchen & Cashier notification creation
   */
  async submitOrder(params: CreateOrderParams): Promise<ServiceResult<OrderDb>> {
    if (!params.items || params.items.length === 0) {
      return { data: null, error: new Error("Order must contain at least one item.") };
    }

    if (!params.waiterName || params.waiterName.trim() === "") {
      return { data: null, error: new Error("Please enter a waiter name to record the order.") };
    }

    if (!params.credential || params.credential.trim() === "") {
      return { data: null, error: new Error("Please enter your waiter PIN to record the order.") };
    }

    const clientRequestId = params.clientRequestId || crypto.randomUUID();

    try {
      const rpcItems = params.items.map((i) => ({
        menu_item_id: i.menuItemId,
        quantity: i.quantity,
        special_instructions: i.specialInstructions || null,
      }));

      const rpcPayload: CreateWaiterOrderParams = {
        p_order_type: params.orderType,
        p_table_id: null,
        p_items: rpcItems,
        p_notes: params.notes || "",
        p_waiter_id: null,
        p_waiter_name: params.waiterName.trim(),
        p_credential: params.credential,
        p_client_request_id: clientRequestId,
      };

      const { data, error } = await supabase.rpc("create_waiter_order", rpcPayload);

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.submitOrder] create_waiter_order RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      const mapped = mapCreateWaiterOrderResult(data);
      if ("error" in mapped) {
        hasRlsError = false;
        lastErrorMessage = mapped.error;
        return {
          data: null,
          error: new Error(mapped.error),
          isConflict: mapped.conflict,
        };
      }

      hasRlsError = false;
      return {
        data: mapped.order,
        error: null,
        isDuplicate: mapped.duplicate,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Modify existing order items and recalculate totals atomically.
   * Invokes PostgreSQL RPC modify_waiter_order:
   * - Order eligibility check (cannot modify completed/paid orders)
   * - Authoritative price recalculation from menu_items
   * - Atomic line items replacement
   * - Status history audit trail
   * - Kitchen & Cashier notification
   */
  async modifyOrder(params: ModifyOrderParams): Promise<ServiceResult<OrderDb>> {
    if (!params.items || params.items.length === 0) {
      return { data: null, error: new Error("Order must contain at least one item.") };
    }

    try {
      const rpcItems = params.items.map((i) => ({
        menu_item_id: i.menuItemId,
        quantity: i.quantity,
        special_instructions: i.specialInstructions || null,
      }));

      const { data, error } = await supabase.rpc("modify_waiter_order", {
        p_order_id: params.orderId,
        p_items: rpcItems,
        p_notes: params.notes || "",
      });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.modifyOrder] modify_waiter_order RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      hasRlsError = false;
      return { data: data as OrderDb, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Release a dining table (sets status back to available)
   * Invokes release_dining_table RPC with audit logging
   */
  async releaseTable(tableId: number, waiterId?: string, notes?: string): Promise<ServiceResult<RestaurantTableDb>> {
    try {
      const { data, error } = await supabase.rpc("release_dining_table", {
        p_table_id: tableId,
        p_notes: notes || "",
      });

      if (error) {
        return { data: null, error: new Error(error.message), isRlsBlocked: error.code === "42501" };
      }

      return { data: data as RestaurantTableDb, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg) };
    }
  },

  /**
   * Mark an order as served (from ready status)
   * Primary path invokes atomic RPC serve_waiter_order ensuring status progression
   * and order_status_history audit trail occur in a single database transaction.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async markOrderServed(orderId: number, _waiterId?: string): Promise<ServiceResult<OrderDb>> {
    try {
      // Invoke atomic RPC serve_waiter_order (updates order to served, writes audit history, emits notification in single transaction)
      const { data: rpcData, error: rpcError } = await supabase.rpc("serve_waiter_order", {
        p_order_id: orderId,
      });

      if (rpcError) {
        return { data: null, error: new Error(rpcError.message), isRlsBlocked: rpcError.code === "42501" };
      }

      return { data: rpcData as OrderDb, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg) };
    }
  },

  /**
   * Mark an eligible order as ready. The database remains authoritative for
   * whether the authenticated waiter is permitted to make this transition.
   */
  async markOrderReady(orderId: number): Promise<MarkOrderReadyResponse> {
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) {
        return { data: null, error: orderReadyError(authError.message, authError.code) };
      }
      if (!authData.user) {
        return { data: null, error: orderReadyError("No authenticated Supabase user is available.") };
      }

      const { data: current, error: readError } = await supabase
        .from("orders")
        .select("id, order_status")
        .eq("id", orderId)
        .maybeSingle();

      if (readError) {
        return { data: null, error: orderReadyError(readError.message, readError.code) };
      }
      if (!current) {
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} was not found or is no longer available.`),
          refreshRequired: true,
        };
      }

      const currentStatus = current.order_status;
      if (!isOrderStatusDb(currentStatus)) {
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} has an unrecognized status.`),
          refreshRequired: true,
        };
      }

      if (currentStatus === "ready" || currentStatus === "served") {
        return {
          data: { order: { id: current.id, order_status: currentStatus }, alreadyReady: true },
          error: null,
        };
      }
      if (currentStatus === "cancelled") {
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} is cancelled and cannot be marked ready.`),
          refreshRequired: true,
        };
      }
      if (!["placed", "accepted", "preparing"].includes(currentStatus)) {
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} cannot be marked ready from status "${currentStatus}".`),
          refreshRequired: true,
        };
      }

      const { data: updatedRows, error: updateError } = await supabase
        .from("orders")
        .update({ order_status: "ready" })
        .eq("id", orderId)
        .eq("order_status", currentStatus)
        .select("id, order_status");

      if (updateError) {
        return { data: null, error: orderReadyError(updateError.message, updateError.code) };
      }

      const updated = updatedRows?.[0];
      if (!updated) {
        const { data: latest, error: latestError } = await supabase
          .from("orders")
          .select("id, order_status")
          .eq("id", orderId)
          .maybeSingle();

        if (latestError) {
          return { data: null, error: orderReadyError(latestError.message, latestError.code) };
        }
        if (!latest) {
          return {
            data: null,
            error: orderReadyError(`Order ${orderId} was not found or is no longer available.`),
            refreshRequired: true,
          };
        }
        if (latest.order_status === "cancelled") {
          return {
            data: null,
            error: orderReadyError(`Order ${orderId} is cancelled and cannot be marked ready.`),
            refreshRequired: true,
          };
        }
        if (latest.order_status === "ready" || latest.order_status === "served") {
          return {
            data: {
              order: { id: latest.id, order_status: latest.order_status },
              alreadyReady: true,
            },
            error: null,
          };
        }
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} changed before it could be marked ready.`),
          refreshRequired: true,
        };
      }
      if (updated.order_status !== "ready") {
        return {
          data: null,
          error: orderReadyError(`Order ${orderId} did not return ready status after the update.`),
          refreshRequired: true,
        };
      }

      const { error: historyError } = await supabase.from("order_status_history").insert({
        order_id: orderId,
        previous_status: currentStatus,
        new_status: "ready",
        changed_by: authData.user.id,
        notes: "Marked ready by waiter.",
      });

      return {
        data: {
          order: { id: updated.id, order_status: "ready" },
          alreadyReady: false,
        },
        error: null,
        historyWarning: historyError
          ? orderReadyError(historyError.message, historyError.code)
          : null,
      };
    } catch (err: unknown) {
      return {
        data: null,
        error: orderReadyError(err instanceof Error ? err.message : String(err)),
      };
    }
  },

  /**
   * Cancel an order with required reason (only if eligible)
   */
  async cancelOrder(
    orderId: number,
    waiterId: string,
    reason: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _tableId?: number | null
  ): Promise<ServiceResult<OrderDb>> {
    if (!reason || reason.trim() === "") {
      return { data: null, error: new Error("Cancellation requires a valid reason.") };
    }

    try {
      // Invoke trusted atomic RPC function (cancels order, logs audit history, locks table and releases table only if no other active order, creates verified notifications)
      const { data: rpcData, error: rpcError } = await supabase.rpc("cancel_waiter_order", {
        p_order_id: orderId,
        p_reason: reason.trim(),
      });

      if (rpcError) {
        return { data: null, error: new Error(rpcError.message), isRlsBlocked: rpcError.code === "42501" };
      }

      return { data: rpcData as OrderDb, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg) };
    }
  },

  /**
   * Request a bill for an order (with duplicate pending check)
   */
  async requestBill(orderId: number, waiterId: string, note?: string): Promise<ServiceResult<BillRequestDb>> {
    try {
      // Invoke trusted atomic RPC function (checks duplicate pending request, records bill request, emits verified cashier notification)
      const { data: rpcData, error: rpcError } = await supabase.rpc("request_order_bill", {
        p_order_id: orderId,
        p_note: note || "Bill requested by customer",
      });

      if (rpcError) {
        const isRls = rpcError.code === "42501";
        hasRlsError = isRls;
        lastErrorMessage = rpcError.message;
        return { data: null, error: new Error(rpcError.message), isRlsBlocked: isRls };
      }

      hasRlsError = false;
      return { data: rpcData as BillRequestDb, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      hasRlsError = true;
      lastErrorMessage = msg;
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch approved bill details for an order
   */
  async fetchBillDetails(orderId: number): Promise<ServiceResult<BillDb>> {
    try {
      const { data, error } = await supabase
        .from("bills")
        .select("*, bill_items(*)")
        .eq("order_id", orderId)
        .maybeSingle();

      if (error) {
        return { data: null, error: new Error(error.message), isRlsBlocked: error.code === "42501" };
      }

      return { data, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg) };
    }
  },

  /**
   * Fetch notifications for waiter
   */
  async fetchNotifications(waiterId: string): Promise<ServiceResult<NotificationDb[]>> {
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .or(`recipient_user_id.eq.${waiterId},recipient_role.eq.waiter`)
        .order("created_at", { ascending: false })
        .limit(20);

      if (error) {
        return { data: [], error: new Error(error.message), isRlsBlocked: error.code === "42501" };
      }

      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: [], error: new Error(msg) };
    }
  },

  /**
   * Mark a notification as read
   */
  async markNotificationRead(id: number): Promise<void> {
    try {
      await supabase.from("notifications").update({ is_read: true }).eq("id", id);
    } catch (err) {
      console.warn("Error marking notification read:", err);
    }
  },

  /**
   * Fetch order status history for an order
   */
  async fetchOrderHistory(orderId: number): Promise<ServiceResult<OrderStatusHistoryDb[]>> {
    try {
      const { data, error } = await supabase
        .from("order_status_history")
        .select("*")
        .eq("order_id", orderId)
        .order("changed_at", { ascending: true });

      if (error) {
        return { data: null, error: new Error(error.message), isRlsBlocked: error.code === "42501" };
      }

      return { data: data || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg) };
    }
  },

  /**
   * Fetch distinct waiter names recorded in past orders for filter & suggestions
   */
  async fetchDistinctWaiterNames(): Promise<ServiceResult<string[]>> {
    try {
      const { data, error } = await supabase.rpc("get_distinct_waiter_names");
      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchDistinctWaiterNames] RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }
      return { data: (data as string[]) || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch active waiter names from Supabase managed list (waiter_names)
   * Uses RPC get_active_waiter_names
   */
  async fetchActiveWaiterNames(): Promise<ServiceResult<string[]>> {
    try {
      const { data, error } = await supabase.rpc("get_active_waiter_names");
      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchActiveWaiterNames] RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }
      return { data: (data as string[]) || [], error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch paginated waiter order history with server-side filters
   */
  async fetchOrderHistoryPage(params: HistoryFilterParams): Promise<ServiceResult<OrderHistoryPageResult>> {
    try {
      const cleanWaiterName = params.waiterName?.trim() || null;
      const cleanOrderType = params.orderType?.trim() || null;
      const cleanOrderStatus = params.orderStatus?.trim() || null;
      const cleanSearch = params.search?.trim() || null;
      const cleanStartTime = params.startTime?.trim() || null;
      const cleanEndTime = params.endTime?.trim() || null;

      const { data, error } = await supabase.rpc("get_waiter_order_history_page", {
        p_waiter_name: cleanWaiterName && cleanWaiterName.toLowerCase() !== "all" ? cleanWaiterName : null,
        p_order_type: cleanOrderType && cleanOrderType.toLowerCase() !== "all" ? cleanOrderType : null,
        p_order_status: cleanOrderStatus && cleanOrderStatus.toLowerCase() !== "all" ? cleanOrderStatus : null,
        p_start_time: cleanStartTime,
        p_end_time: cleanEndTime,
        p_search: cleanSearch,
        p_limit: Math.min(50, Math.max(1, params.limit || 20)),
        p_offset: Math.max(0, params.offset || 0),
      });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchOrderHistoryPage] RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      const parsed = parseOrderHistoryResponse(data);
      return { data: parsed, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Fetch complete order details including items, audit logs, and can_add_items flag
   */
  async fetchOrderDetail(orderId: number): Promise<ServiceResult<OrderDetailResult>> {
    try {
      const { data, error } = await supabase.rpc("get_waiter_order_detail", {
        p_order_id: orderId,
      });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        console.warn("[waiterService.fetchOrderDetail] RPC error:", error.message);
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      return { data: data as OrderDetailResult, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Add new line items to an existing order after server-side PIN verification.
   */
  async addItemsToOrder(
    orderId: number,
    items: AddItemPayload[],
    credential: string
  ): Promise<ServiceResult<AddItemsToExistingOrderSuccess>> {
    if (!items || items.length === 0) {
      return { data: null, error: new Error("Must select at least one item to add.") };
    }
    if (credential.length === 0) {
      return { data: null, error: new Error("Enter your PIN to add items.") };
    }

    try {
      const rpcItems = items.map((i) => ({
        menu_item_id: i.menuItemId,
        quantity: i.quantity,
        special_instructions: i.specialInstructions?.trim() || null,
      }));

      const { data, error } = await supabase.rpc("add_items_to_existing_order", {
        p_order_id: orderId,
        p_items: rpcItems,
        p_credential: credential,
      });

      if (error) {
        hasRlsError = error.code === "42501";
        lastErrorMessage = error.message;
        return { data: null, error: new Error(error.message), isRlsBlocked: hasRlsError };
      }

      if (!isAddItemsToExistingOrderResponse(data)) {
        return {
          data: null,
          error: new Error("Invalid response received from the item addition service."),
        };
      }

      if (data.success === false) {
        return { data: null, error: new Error(data.error) };
      }

      return { data, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { data: null, error: new Error(msg), isRlsBlocked: true };
    }
  },

  /**
   * Realtime subscription for orders, bill requests, and notifications
   */
  subscribeToWaiterUpdates(
    waiterId: string,
    onOrderUpdate: () => void,
    onNotification: (notif: NotificationDb) => void
  ) {
    const channel = supabase
      .channel(`waiter-channel-${waiterId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        () => onOrderUpdate()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bill_requests" },
        () => onOrderUpdate()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "restaurant_tables" },
        () => onOrderUpdate()
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications" },
        (payload) => {
          const newNotif = payload.new as NotificationDb;
          if (
            newNotif.recipient_role === "waiter" ||
            newNotif.recipient_user_id === waiterId
          ) {
            onNotification(newNotif);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  parseOrderHistoryResponse,
};
