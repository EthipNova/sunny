import { supabase } from "../lib/supabase";
import type { DbOrder, DbOrderItem, DbBillRequest, DbRestaurantTable, DbProfile } from "../types/database";
import type { Order, OrderItem, OrderStatus, BillStatus, PaymentStatus } from "../types";

export interface EnrichedOrderItem extends OrderItem {
  id?: string;
  lineTotal: number;
  specialInstructions?: string;
}

export interface EnrichedOrder extends Order {
  rawId: string;
  orderType?: "dine_in" | "takeaway";
  tableLabel: string;
  itemDetails: EnrichedOrderItem[];
  activeBillRequestId?: string;
}

export interface LiveCashierData {
  orders: EnrichedOrder[];
  billRequests: (DbBillRequest & { order?: EnrichedOrder })[];
  rawOrders: DbOrder[];
  authStatus: {
    isAuthenticated: boolean;
    userEmail?: string;
    userId?: string;
  };
}

function mapOrderStatus(status?: string): OrderStatus {
  switch (status?.toLowerCase()) {
    case "placed":
    case "submitted":
      return "submitted";
    case "received":
      return "received";
    case "accepted":
      return "accepted";
    case "preparing":
      return "preparing";
    case "ready":
      return "ready";
    case "served":
      return "served";
    case "completed":
      return "completed";
    default:
      return "submitted";
  }
}

function mapPaymentStatus(status?: string): PaymentStatus {
  switch (status?.toLowerCase()) {
    case "unpaid":
    case "pending":
      return "pending";
    case "awaiting_verification":
      return "awaiting_verification";
    case "verified":
      return "verified";
    case "rejected":
      return "rejected";
    case "paid":
      return "paid";
    default:
      return "pending";
  }
}

function mapBillStatus(status?: string): BillStatus {
  switch (status?.toLowerCase()) {
    case "pending":
    case "requested":
      return "requested";
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    default:
      return "none";
  }
}

/**
 * Fetches all orders, order items, active bill requests, tables, and staff profiles from Supabase.
 * Ensures deduplication, correct relationship mapping, and diagnostic auth context.
 */
export async function fetchCashierLiveQueue(): Promise<LiveCashierData> {
  // Check active Supabase Auth session
  const { data: sessionData } = await supabase.auth.getSession();
  const activeUser = sessionData?.session?.user;
  const authStatus = {
    isAuthenticated: !!activeUser,
    userEmail: activeUser?.email,
    userId: activeUser?.id,
  };

  const authContext = activeUser
    ? `authenticated as ${activeUser.email} (ID: ${activeUser.id.slice(0, 8)}...)`
    : `unauthenticated (anon role)`;

  // 1. Fetch orders from Supabase
  const { data: dbOrders, error: ordersErr } = await supabase
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false });

  if (ordersErr) {
    if (ordersErr.message.toLowerCase().includes("permission denied")) {
      throw new Error(
        `Permission denied on table 'orders' while ${authContext}. Please verify PostgreSQL table SELECT grants or RLS policies in the Supabase Dashboard.`
      );
    }
    throw new Error(`Failed to load orders from Supabase: ${ordersErr.message}`);
  }

  // 2. Fetch order items (graceful fallback if empty or separate permission issue)
  let dbItems: DbOrderItem[] = [];
  try {
    const { data: items, error: itemsErr } = await supabase
      .from("order_items")
      .select("*");
    if (!itemsErr && items) {
      dbItems = items as DbOrderItem[];
    } else if (itemsErr) {
      console.warn("Could not load order_items:", itemsErr.message);
    }
  } catch (err) {
    console.warn("Error fetching order_items:", err);
  }

  // 3. Fetch bill requests (graceful fallback if table is empty or unmigrated)
  let dbBills: DbBillRequest[] = [];
  try {
    const { data: bills, error: billsErr } = await supabase
      .from("bill_requests")
      .select("*")
      .order("requested_at", { ascending: false });
    if (!billsErr && bills) {
      dbBills = bills as DbBillRequest[];
    } else if (billsErr) {
      console.warn("Could not load bill_requests:", billsErr.message);
    }
  } catch (err) {
    console.warn("Error fetching bill_requests:", err);
  }

  // 4. Fetch tables (for human-readable table labels)
  const tableMap = new Map<string, string>();
  try {
    const { data: dbTables } = await supabase
      .from("restaurant_tables")
      .select("id, table_number");
    if (dbTables) {
      for (const t of dbTables as DbRestaurantTable[]) {
        tableMap.set(String(t.id), t.table_number);
      }
    }
  } catch (err) {
    console.warn("Error fetching restaurant_tables:", err);
  }

  // 5. Fetch profiles (for waiter full names)
  const profileMap = new Map<string, string>();
  try {
    const { data: dbProfiles } = await supabase
      .from("profiles")
      .select("id, full_name");
    if (dbProfiles) {
      for (const p of dbProfiles as DbProfile[]) {
        profileMap.set(String(p.id), p.full_name);
      }
    }
  } catch (err) {
    console.warn("Error fetching profiles:", err);
  }

  // Group items by order_id with deduplication
  const itemsByOrder = new Map<string, EnrichedOrderItem[]>();
  const seenItemKeys = new Set<string>();

  if (dbItems) {
    for (const item of dbItems as DbOrderItem[]) {
      const itemKey = `${item.order_id}_${item.id || item.menu_item_id}_${item.item_name}`;
      if (seenItemKeys.has(itemKey)) continue;
      seenItemKeys.add(itemKey);

      const orderIdKey = String(item.order_id);
      if (!itemsByOrder.has(orderIdKey)) {
        itemsByOrder.set(orderIdKey, []);
      }

      const unitPrice = Number(item.unit_price) || 0;
      const qty = Number(item.quantity) || 1;
      const lineTotal = Number(item.line_total ?? item.subtotal) || unitPrice * qty;

      itemsByOrder.get(orderIdKey)!.push({
        id: String(item.id),
        menuItemId: String(item.menu_item_id || item.id),
        name: item.item_name,
        price: unitPrice,
        qty,
        lineTotal,
        specialInstructions: item.special_instructions,
      });
    }
  }

  // Group active bill request by order_id
  const billByOrder = new Map<string, DbBillRequest>();
  if (dbBills) {
    for (const bill of dbBills as DbBillRequest[]) {
      const orderIdKey = String(bill.order_id);
      // Keep newest or active bill request
      if (!billByOrder.has(orderIdKey) || bill.status === "pending" || bill.status === "requested") {
        billByOrder.set(orderIdKey, bill);
      }
    }
  }

  // Map into domain EnrichedOrder objects with order deduplication
  const orders: EnrichedOrder[] = [];
  const seenOrderIds = new Set<string>();

  for (const dbOrder of (dbOrders as DbOrder[] || [])) {
    const rawId = String(dbOrder.id);
    if (seenOrderIds.has(rawId)) continue;
    seenOrderIds.add(rawId);

    const orderNum = dbOrder.order_number || `SB-${rawId}`;
    const itemDetails = itemsByOrder.get(rawId) || [];
    const billReq = billByOrder.get(rawId);

    // Resolve table number and human label
    let tableNum = 1;
    let tableLabel = dbOrder.order_type === "takeaway" ? "Takeaway" : "Table 1";

    if (dbOrder.table_id) {
      const resolvedLabel = tableMap.get(String(dbOrder.table_id));
      if (resolvedLabel) {
        tableLabel = `Table ${resolvedLabel}`;
        const parsed = parseInt(resolvedLabel.replace(/\D/g, ""), 10);
        if (!isNaN(parsed) && parsed > 0) tableNum = parsed;
      } else {
        const parsed = parseInt(String(dbOrder.table_id).replace(/\D/g, ""), 10);
        if (!isNaN(parsed) && parsed > 0) {
          tableNum = parsed;
          tableLabel = `Table ${parsed}`;
        }
      }
    } else if (dbOrder.order_type === "takeaway") {
      tableLabel = "Takeaway";
    }

    const waiterName = dbOrder.waiter_id
      ? profileMap.get(String(dbOrder.waiter_id)) || "Waiter"
      : "Waiter";

    const total =
      Number(dbOrder.total_amount) ||
      Number(dbOrder.total) ||
      Number(dbOrder.subtotal) ||
      itemDetails.reduce((s, i) => s + i.price * i.qty, 0);

    const createdAt = dbOrder.created_at
      ? new Date(dbOrder.created_at).getTime()
      : dbOrder.submitted_at
      ? new Date(dbOrder.submitted_at).getTime()
      : Date.now();

    const orderStatus = mapOrderStatus(dbOrder.order_status || dbOrder.status);
    const paymentStatus = mapPaymentStatus(dbOrder.payment_status);
    const billStatus = billReq ? mapBillStatus(billReq.status) : "none";

    orders.push({
      id: orderNum,
      rawId,
      orderType: dbOrder.order_type,
      table: tableNum,
      tableLabel,
      waiterId: dbOrder.waiter_id ? String(dbOrder.waiter_id) : "",
      waiterName,
      items: itemDetails,
      itemDetails,
      activeBillRequestId: billReq ? String(billReq.id) : undefined,
      notes: dbOrder.special_instructions || dbOrder.notes || "",
      total,
      status: orderStatus,
      createdAt,
      statusTimes: {
        submitted: createdAt,
        served: dbOrder.served_at ? new Date(dbOrder.served_at).getTime() : undefined,
        completed: dbOrder.completed_at ? new Date(dbOrder.completed_at).getTime() : undefined,
      },
      bill: {
        status: billStatus,
        requestedAt: billReq?.requested_at ? new Date(billReq.requested_at).getTime() : undefined,
        decidedAt: billReq?.reviewed_at ? new Date(billReq.reviewed_at).getTime() : undefined,
      },
      payment: {
        status: paymentStatus,
      },
    });
  }

  // Attach resolved order to bill requests
  const orderLookup = new Map<string, EnrichedOrder>();
  for (const o of orders) {
    orderLookup.set(o.rawId, o);
    orderLookup.set(o.id, o);
  }

  const enrichedBillRequests = (dbBills as DbBillRequest[] || []).map((b) => ({
    ...b,
    order: orderLookup.get(String(b.order_id)),
  }));

  return {
    orders,
    billRequests: enrichedBillRequests,
    rawOrders: dbOrders as DbOrder[] || [],
    authStatus,
  };
}

/**
 * Subscribes to real-time database changes on orders, bill_requests, and order_items.
 */
export function subscribeCashierLiveQueue(onUpdate: () => void): () => void {
  const channel = supabase
    .channel("cashier-live-sync")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => {
      onUpdate();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "bill_requests" }, () => {
      onUpdate();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, () => {
      onUpdate();
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Cashier reviews and approves a bill request.
 */
export async function approveBillRequest(billId: string | number, cashierId?: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("bill_requests")
    .update({
      status: "approved",
      reviewed_at: now,
      reviewed_by: cashierId || null,
    })
    .eq("id", billId);

  if (error) {
    throw new Error(`Failed to approve bill request: ${error.message}`);
  }
}

/**
 * Cashier reviews and rejects a bill request.
 */
export async function rejectBillRequest(billId: string | number, reason?: string, cashierId?: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("bill_requests")
    .update({
      status: "rejected",
      rejection_reason: reason || "Rejected by cashier",
      reviewed_at: now,
      reviewed_by: cashierId || null,
    })
    .eq("id", billId);

  if (error) {
    throw new Error(`Failed to reject bill request: ${error.message}`);
  }
}
