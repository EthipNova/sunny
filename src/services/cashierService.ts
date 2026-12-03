import { supabase } from "../lib/supabase";
import type { DbOrder, DbOrderItem, DbBillRequest } from "../types/database";
import { fmtETB } from "../types";
import type { Order, OrderItem, OrderStatus, BillStatus, PaymentStatus, PaymentMethod } from "../types";

export interface EnrichedOrderItem extends OrderItem {
  id?: string;
  lineTotal: number;
  specialInstructions?: string;
}

export interface CashierBill {
  id: string | number;
  order_id: string | number;
  bill_request_id: string | number;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  service_charge: number;
  total_amount: number;
  status: "issued" | "partially_paid" | "paid" | "cancelled";
  created_at: string;
}

export interface CashierBillItem {
  id: string | number;
  bill_id: string | number;
  menu_item_id: string | number | null;
  item_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface CashierPayment {
  id: string | number;
  bill_id: string | number;
  cashier_id: string;
  payment_method: PaymentMethod;
  amount: number;
  amount_received: number;
  change_amount: number;
  transaction_reference: string | null;
  status: "pending" | "awaiting_verification" | "verified" | "rejected" | "refunded";
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
  proofs: CashierPaymentProof[];
}

export interface CashierPaymentProof {
  id: string | number;
  payment_id: string | number;
  file_url: string;
  file_name: string;
  file_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

export interface EnrichedOrder extends Order {
  rawId: string;
  orderType?: "dine_in" | "takeaway";
  tableLabel: string;
  itemDetails: EnrichedOrderItem[];
  activeBillRequestId?: string;
  billRecord?: CashierBill;
  billItems: CashierBillItem[];
  payments: CashierPayment[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  serviceCharge: number;
  totalAmount: number;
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

interface SupabaseError {
  message: string;
  code?: string;
}

interface SupabaseStorageError extends SupabaseError {
  statusCode?: string;
}

function throwDatabaseError(action: string, table: string, columns: string, error: SupabaseError): never {
  throw new Error(
    `${action} failed on ${table} (${columns}) [${error.code || "unknown"}]: ${error.message}`
  );
}

function throwStorageError(action: string, error: SupabaseStorageError): never {
  throw new Error(
    `${action} failed on storage bucket payment-proofs [${error.statusCode || error.code || "unknown"}]: ${error.message}`
  );
}

function requireReturnedRow<T>(data: T | null, action: string, table: string, columns: string): T {
  if (!data) {
    throw new Error(`${action} returned no rows from ${table} (${columns}) [NO_ROWS]`);
  }
  return data;
}

function mapOrderStatus(status?: string): OrderStatus {
  switch (status?.toLowerCase()) {
    case "placed":
      return "placed";
    case "accepted":
      return "accepted";
    case "preparing":
      return "preparing";
    case "ready":
      return "ready";
    case "served":
      return "served";
    case "cancelled":
      return "cancelled";
    default:
      return "placed";
  }
}

function mapPaymentStatus(status?: string): PaymentStatus {
  switch (status?.toLowerCase()) {
    case "partially_paid":
    case "verified":
      return "verified";
    case "paid":
      return "paid";
    case "awaiting_verification":
      return "awaiting_verification";
    case "rejected":
      return "rejected";
    case "unpaid":
    case "pending":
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

async function getCashierId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    throwDatabaseError("Get authenticated cashier", "auth.users", "id", error);
  }
  if (!data.user?.id) {
    throw new Error("No authenticated cashier user is available [AUTH_REQUIRED]");
  }
  return data.user.id;
}

/**
 * Fetches live cashier data directly from Supabase.
 */
export async function fetchCashierLiveQueue(): Promise<LiveCashierData> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) {
    throwDatabaseError("Load authenticated user", "auth.users", "id,email", userError);
  }

  const { data: dbOrders, error: ordersError } = await supabase
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false });
  if (ordersError) throwDatabaseError("Load", "orders", "*", ordersError);

  const { data: dbItems, error: itemsError } = await supabase
    .from("order_items")
    .select("*");
  if (itemsError) throwDatabaseError("Load", "order_items", "*", itemsError);

  const { data: dbBills, error: billsError } = await supabase
    .from("bill_requests")
    .select("*")
    .order("requested_at", { ascending: false });
  if (billsError) throwDatabaseError("Load", "bill_requests", "*", billsError);

  const { data: billRecords, error: billRecordsError } = await supabase
    .from("bills")
    .select("*")
    .order("created_at", { ascending: false });
  if (billRecordsError) throwDatabaseError("Load", "bills", "*", billRecordsError);

  const { data: dbBillItems, error: billItemsError } = await supabase
    .from("bill_items")
    .select("*");
  if (billItemsError) throwDatabaseError("Load", "bill_items", "*", billItemsError);

  const { data: dbPayments, error: paymentsError } = await supabase
    .from("payments")
    .select("*")
    .order("created_at", { ascending: false });
  if (paymentsError) throwDatabaseError("Load", "payments", "*", paymentsError);

  const { data: dbPaymentProofs, error: paymentProofsError } = await supabase
    .from("payment_proofs")
    .select("id,payment_id,file_url,file_name,file_type,uploaded_by,uploaded_at");
  if (paymentProofsError) {
    throwDatabaseError(
      "Load",
      "payment_proofs",
      "id,payment_id,file_url,file_name,file_type,uploaded_by,uploaded_at",
      paymentProofsError
    );
  }

  const itemsByOrder = new Map<string, EnrichedOrderItem[]>();
  for (const item of (dbItems || []) as DbOrderItem[]) {
    const key = String(item.order_id);
    const items = itemsByOrder.get(key) || [];
    const price = Number(item.unit_price);
    const quantity = Number(item.quantity);
    items.push({
      id: String(item.id),
      menuItemId: item.menu_item_id == null ? "" : String(item.menu_item_id),
      name: item.item_name,
      price,
      qty: quantity,
      lineTotal: item.line_total == null ? price * quantity : Number(item.line_total),
      specialInstructions: item.special_instructions,
    });
    itemsByOrder.set(key, items);
  }

  const billRequestByOrder = new Map<string, DbBillRequest>();
  for (const request of (dbBills || []) as DbBillRequest[]) {
    const key = String(request.order_id);
    const current = billRequestByOrder.get(key);
    if (!current || (request.status === "pending" && current.status !== "pending")) {
      billRequestByOrder.set(key, request);
    }
  }

  const billItemsById = new Map<string, CashierBillItem[]>();
  for (const row of (dbBillItems || []) as Array<Omit<CashierBillItem, "line_total"> & { line_total?: number | null }>) {
    const item: CashierBillItem = {
      ...row,
      line_total: row.line_total == null
        ? Number(row.quantity) * Number(row.unit_price)
        : Number(row.line_total),
    };
    const key = String(item.bill_id);
    const items = billItemsById.get(key) || [];
    items.push(item);
    billItemsById.set(key, items);
  }

  const paymentsByBillId = new Map<string, CashierPayment[]>();
  const proofsByPaymentId = new Map<string, CashierPaymentProof[]>();
  for (const proof of (dbPaymentProofs || []) as CashierPaymentProof[]) {
    const key = String(proof.payment_id);
    const proofs = proofsByPaymentId.get(key) || [];
    proofs.push(proof);
    proofsByPaymentId.set(key, proofs);
  }
  for (const paymentRow of (dbPayments || []) as Omit<CashierPayment, "proofs">[]) {
    const payment: CashierPayment = {
      ...paymentRow,
      proofs: proofsByPaymentId.get(String(paymentRow.id)) || [],
    };
    const key = String(payment.bill_id);
    const payments = paymentsByBillId.get(key) || [];
    payments.push(payment);
    paymentsByBillId.set(key, payments);
  }

  const billByOrder = new Map<string, CashierBill>();
  for (const bill of (billRecords || []) as CashierBill[]) {
    if (!billByOrder.has(String(bill.order_id))) {
      billByOrder.set(String(bill.order_id), bill);
    }
  }

  const orders: EnrichedOrder[] = [];
  const seenOrderIds = new Set<string>();
  for (const dbOrder of (dbOrders || []) as DbOrder[]) {
    const rawId = String(dbOrder.id);
    if (seenOrderIds.has(rawId)) continue;
    seenOrderIds.add(rawId);

    const orderNumber = dbOrder.order_number || `Order #${rawId}`;
    const orderItems = itemsByOrder.get(rawId) || [];
    const request = billRequestByOrder.get(rawId);
    const bill = billByOrder.get(rawId);
    const orderPayments = bill ? paymentsByBillId.get(String(bill.id)) || [] : [];
    const latestVerifiedPayment = orderPayments.find((payment) => payment.status === "verified");
    const tableLabel = dbOrder.order_type === "takeaway"
      ? "Takeaway"
      : dbOrder.table_id == null
      ? "Table unavailable"
      : `Table ${dbOrder.table_id}`;
    const waiterName = dbOrder.waiter_name?.trim() || "Waiter";
    const createdAt = dbOrder.created_at ? new Date(dbOrder.created_at).getTime() : Date.now();
    const totalAmount = Number(dbOrder.total_amount ?? 0);

    orders.push({
      id: orderNumber,
      rawId,
      orderType: dbOrder.order_type,
      table: Number(dbOrder.table_id) || 0,
      tableLabel,
      waiterId: dbOrder.waiter_id ? String(dbOrder.waiter_id) : "",
      waiterName,
      items: orderItems,
      itemDetails: orderItems,
      activeBillRequestId: request ? String(request.id) : undefined,
      notes: dbOrder.special_instructions || dbOrder.notes || "",
      total: totalAmount,
      totalAmount,
      subtotal: Number(dbOrder.subtotal ?? 0),
      discountAmount: Number(dbOrder.discount_amount ?? 0),
      taxAmount: Number(dbOrder.tax_amount ?? 0),
      serviceCharge: Number(dbOrder.service_charge ?? 0),
      status: mapOrderStatus(dbOrder.order_status || dbOrder.status),
      createdAt,
      statusTimes: {
        placed: createdAt,
        served: dbOrder.served_at ? new Date(dbOrder.served_at).getTime() : undefined,
      },
      bill: {
        status: request ? mapBillStatus(request.status) : "none",
        requestedAt: request?.requested_at ? new Date(request.requested_at).getTime() : undefined,
        decidedAt: request?.reviewed_at ? new Date(request.reviewed_at).getTime() : undefined,
      },
      payment: {
        status: mapPaymentStatus(dbOrder.payment_status),
        method: orderPayments[0]?.payment_method,
        paidAt: latestVerifiedPayment?.verified_at
          ? new Date(latestVerifiedPayment.verified_at).getTime()
          : undefined,
      },
      billRecord: bill,
      billItems: bill ? billItemsById.get(String(bill.id)) || [] : [],
      payments: orderPayments,
    });
  }

  const orderLookup = new Map<string, EnrichedOrder>();
  for (const order of orders) {
    orderLookup.set(order.rawId, order);
    orderLookup.set(order.id, order);
  }

  return {
    orders,
    billRequests: ((dbBills || []) as DbBillRequest[]).map((request) => ({
      ...request,
      order: orderLookup.get(String(request.order_id)),
    })),
    rawOrders: (dbOrders || []) as DbOrder[],
    authStatus: {
      isAuthenticated: !!userData.user,
      userEmail: userData.user?.email,
      userId: userData.user?.id,
    },
  };
}

/**
 * Refreshes the queue when relevant Supabase rows change.
 */
export function subscribeCashierLiveQueue(onUpdate: () => void): () => void {
  const channel = supabase
    .channel("cashier-live-sync")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "bill_requests" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "bills" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "bill_items" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "payment_proofs" }, onUpdate)
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

async function findBillForOrder(orderId: string | number): Promise<CashierBill> {
  const { data, error } = await supabase
    .from("bills")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throwDatabaseError("Load bill", "bills", "order_id,created_at", error);
  return requireReturnedRow(data as CashierBill | null, "Find bill", "bills", "order_id");
}

async function updateBillAndOrderPaymentStatus(bill: CashierBill): Promise<void> {
  const { data: payments, error: paymentsError } = await supabase
    .from("payments")
    .select("amount")
    .eq("bill_id", bill.id)
    .eq("status", "verified");
  if (paymentsError) throwDatabaseError("Read verified total", "payments", "amount,status,bill_id", paymentsError);

  const verifiedTotal = (payments || []).reduce(
    (total: number, payment: { amount: number }) => total + Number(payment.amount),
    0
  );
  const fullyPaid = verifiedTotal >= Number(bill.total_amount);
  const billStatus = fullyPaid ? "paid" : "partially_paid";
  const orderPaymentStatus = fullyPaid ? "paid" : "partially_paid";
  const updatedAt = new Date().toISOString();

  const { data: updatedBill, error: billError } = await supabase
    .from("bills")
    .update({ status: billStatus, updated_at: updatedAt })
    .eq("id", bill.id)
    .select("id");
  if (billError) {
    throwDatabaseError("Update payment status", "bills", "status,updated_at", billError);
  }
  if (!updatedBill?.length) {
    throw new Error(`Update returned no rows from bills (status,updated_at) [NO_ROWS]`);
  }

  const { data: updatedOrder, error: orderError } = await supabase
    .from("orders")
    .update({ payment_status: orderPaymentStatus })
    .eq("id", bill.order_id)
    .select("id");
  if (orderError) {
    throwDatabaseError("Update payment status", "orders", "payment_status", orderError);
  }
  if (!updatedOrder?.length) {
    throw new Error(`Update returned no rows from orders (payment_status) [NO_ROWS]`);
  }
}

/**
 * Creates or reuses the bill, copies the order lines, then approves the request.
 */
export async function approveBillRequest(billRequestId: string | number): Promise<void> {
  const cashierId = await getCashierId();
  const { data: request, error: requestError } = await supabase
    .from("bill_requests")
    .select("id,order_id,status")
    .eq("id", billRequestId)
    .maybeSingle();
  if (requestError) {
    throwDatabaseError("Load bill request", "bill_requests", "id,order_id,status", requestError);
  }
  const billRequest = requireReturnedRow(
    request as { id: string | number; order_id: string | number; status: string } | null,
    "Find bill request",
    "bill_requests",
    "id"
  );
  if (billRequest.status === "rejected") {
    throw new Error(`Cannot approve a rejected bill request [INVALID_STATUS]`);
  }

  const loadBillForOrder = async (): Promise<CashierBill | null> => {
    const { data, error } = await supabase
      .from("bills")
      .select("*")
      .eq("order_id", billRequest.order_id)
      .maybeSingle();
    if (error) {
      throwDatabaseError("Check existing bill", "bills", "order_id", error);
    }
    return data as CashierBill | null;
  };

  let bill = await loadBillForOrder();
  let reusedBill = bill !== null;
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id,subtotal,discount_amount,tax_amount,service_charge,total_amount")
    .eq("id", billRequest.order_id)
    .maybeSingle();
  if (orderError) {
    throwDatabaseError(
      "Load order totals",
      "orders",
      "id,subtotal,discount_amount,tax_amount,service_charge,total_amount",
      orderError
    );
  }
  const orderTotals = requireReturnedRow(
    order as {
      id: string | number;
      subtotal: number;
      discount_amount: number;
      tax_amount: number;
      service_charge: number;
      total_amount: number;
    } | null,
    "Find order",
    "orders",
    "id"
  );

  const ensureMatchingBillTotal = (existing: CashierBill): void => {
    const billTotal = Number(existing.total_amount);
    const orderTotal = Number(orderTotals.total_amount);
    if (!Number.isFinite(billTotal) || !Number.isFinite(orderTotal)) {
      throw new Error(`Cannot compare bill and order totals [INVALID_ORDER_TOTAL]`);
    }
    if (billTotal !== orderTotal) {
      throw new Error(
        `This order already has a bill with a different total (${fmtETB(billTotal)} vs ${fmtETB(orderTotal)}). Resolve it before approving.`
      );
    }
  };

  if (bill) {
    ensureMatchingBillTotal(bill);
  } else {
    const requiredAmounts = [
      ["subtotal", orderTotals.subtotal],
      ["discount_amount", orderTotals.discount_amount],
      ["tax_amount", orderTotals.tax_amount],
      ["service_charge", orderTotals.service_charge],
      ["total_amount", orderTotals.total_amount],
    ] as const;
    for (const [column, value] of requiredAmounts) {
      if (value == null || !Number.isFinite(Number(value))) {
        throw new Error(`Cannot create bill: orders.${column} is missing or invalid [INVALID_ORDER_TOTAL]`);
      }
    }

    const { data: insertedBill, error: insertBillError } = await supabase
      .from("bills")
      .insert({
        order_id: orderTotals.id,
        bill_request_id: billRequest.id,
        prepared_by: cashierId,
        subtotal: orderTotals.subtotal,
        discount_amount: orderTotals.discount_amount,
        tax_amount: orderTotals.tax_amount,
        service_charge: orderTotals.service_charge,
        total_amount: orderTotals.total_amount,
        status: "issued",
      })
      .select("*")
      .single();
    if (insertBillError) {
      if (insertBillError.code !== "23505") {
        throwDatabaseError(
          "Insert bill",
          "bills",
          "order_id,bill_request_id,prepared_by,subtotal,discount_amount,tax_amount,service_charge,total_amount,status",
          insertBillError
        );
      }

      bill = await loadBillForOrder();
      if (!bill) {
        throwDatabaseError(
          "Insert bill",
          "bills",
          "order_id,bill_request_id,prepared_by,subtotal,discount_amount,tax_amount,service_charge,total_amount,status",
          insertBillError
        );
      }
      reusedBill = true;
      ensureMatchingBillTotal(bill);
    } else {
      bill = requireReturnedRow(
        insertedBill as CashierBill | null,
        "Insert bill",
        "bills",
        "id"
      );
    }
  }

  const { data: existingItems, error: existingItemsError } = await supabase
    .from("bill_items")
    .select("id,menu_item_id,item_name,quantity,unit_price")
    .eq("bill_id", bill.id);
  if (existingItemsError) {
    throwDatabaseError(
      "Check bill items",
      "bill_items",
      "id,menu_item_id,item_name,quantity,unit_price",
      existingItemsError
    );
  }

  if (!reusedBill || !existingItems?.length) {
    const { data: orderItems, error: orderItemsError } = await supabase
      .from("order_items")
      .select("menu_item_id,item_name,quantity,unit_price")
      .eq("order_id", billRequest.order_id);
    if (orderItemsError) {
      throwDatabaseError(
        "Load order items",
        "order_items",
        "menu_item_id,item_name,quantity,unit_price",
        orderItemsError
      );
    }

    const itemKey = (item: {
      menu_item_id: string | number | null;
      item_name: string;
      quantity: number;
      unit_price: number;
    }) => JSON.stringify([
      item.menu_item_id == null ? null : String(item.menu_item_id),
      item.item_name,
      Number(item.quantity),
      Number(item.unit_price),
    ]);
    const expectedItems = (orderItems || []) as Array<{
      menu_item_id: string | number | null;
      item_name: string;
      quantity: number;
      unit_price: number;
    }>;
    const remainingCounts = new Map<string, number>();
    for (const item of expectedItems) {
      if (
        !item.item_name ||
        !Number.isFinite(Number(item.quantity)) ||
        !Number.isFinite(Number(item.unit_price))
      ) {
        throw new Error(`Cannot copy an invalid order item into the bill [INVALID_ORDER_ITEM]`);
      }
      const key = itemKey(item);
      remainingCounts.set(key, (remainingCounts.get(key) || 0) + 1);
    }

    for (const item of (existingItems || []) as Array<{
      menu_item_id: string | number | null;
      item_name: string;
      quantity: number;
      unit_price: number;
    }>) {
      const key = itemKey(item);
      const remaining = remainingCounts.get(key) || 0;
      if (remaining === 0) {
        throw new Error(`Existing bill items do not match the order items [BILL_ITEMS_MISMATCH]`);
      }
      remainingCounts.set(key, remaining - 1);
    }

    const missingItems = expectedItems.filter((item) => {
      const key = itemKey(item);
      const remaining = remainingCounts.get(key) || 0;
      if (!remaining) return false;
      remainingCounts.set(key, remaining - 1);
      return true;
    });
    if (missingItems.length) {
      const { data: insertedItems, error: insertItemsError } = await supabase
        .from("bill_items")
        .insert(missingItems.map((item) => ({
          bill_id: bill!.id,
          menu_item_id: item.menu_item_id ?? null,
          item_name: item.item_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
        })))
        .select("id");
      if (insertItemsError) {
        throwDatabaseError(
          "Insert bill items",
          "bill_items",
          "bill_id,menu_item_id,item_name,quantity,unit_price",
          insertItemsError
        );
      }
      if (!insertedItems || insertedItems.length !== missingItems.length) {
        throw new Error(
          `Insert bill items returned ${insertedItems?.length || 0} rows; expected ${missingItems.length} [ROW_COUNT_MISMATCH]`
        );
      }
    }
  }

  const reviewedAt = new Date().toISOString();
  const { data: updatedRequest, error: updateRequestError } = await supabase
    .from("bill_requests")
    .update({
      status: "approved",
      reviewed_by: cashierId,
      reviewed_at: reviewedAt,
    })
    .eq("id", billRequest.id)
    .select("id");
  if (updateRequestError) {
    throwDatabaseError(
      "Approve bill request",
      "bill_requests",
      "status,reviewed_by,reviewed_at",
      updateRequestError
    );
  }
  if (!updatedRequest?.length) {
    throw new Error(
      `Approve bill request returned no rows from bill_requests (status,reviewed_by,reviewed_at) [NO_ROWS]`
    );
  }
}

export async function rejectBillRequest(
  billRequestId: string | number,
  reason = "Rejected by cashier"
): Promise<void> {
  const cashierId = await getCashierId();
  const { data, error } = await supabase
    .from("bill_requests")
    .update({
      status: "rejected",
      reviewed_by: cashierId,
      reviewed_at: new Date().toISOString(),
      rejection_reason: reason,
    })
    .eq("id", billRequestId)
    .select("id");
  if (error) {
    throwDatabaseError(
      "Reject bill request",
      "bill_requests",
      "status,reviewed_by,reviewed_at,rejection_reason",
      error
    );
  }
  if (!data?.length) {
    throw new Error(
      `Reject bill request returned no rows from bill_requests (status,reviewed_by,reviewed_at,rejection_reason) [NO_ROWS]`
    );
  }
}

/**
 * Cash is verified on collection; digital payments await cashier verification.
 */
export async function recordPayment(
  orderId: string | number,
  method: PaymentMethod,
  amountReceived?: number,
  transactionReference?: string
): Promise<string | number> {
  const cashierId = await getCashierId();
  const bill = await findBillForOrder(orderId);
  if (bill.status === "cancelled") {
    throw new Error(`Cannot collect payment for a cancelled bill [INVALID_STATUS]`);
  }

  const { data: verifiedPayments, error: paymentsError } = await supabase
    .from("payments")
    .select("amount")
    .eq("bill_id", bill.id)
    .eq("status", "verified");
  if (paymentsError) {
    throwDatabaseError("Read payment balance", "payments", "amount,status,bill_id", paymentsError);
  }
  const paidAmount = (verifiedPayments || []).reduce(
    (total: number, payment: { amount: number }) => total + Number(payment.amount),
    0
  );
  const amount = Math.max(0, Number((Number(bill.total_amount) - paidAmount).toFixed(2)));
  if (amount <= 0) {
    throw new Error(`This bill is already fully paid [NO_BALANCE_DUE]`);
  }

  const { data: awaitingPayments, error: awaitingPaymentsError } = await supabase
    .from("payments")
    .select("id")
    .eq("bill_id", bill.id)
    .eq("status", "awaiting_verification");
  if (awaitingPaymentsError) {
    throwDatabaseError(
      "Check awaiting payments",
      "payments",
      "id,bill_id,status",
      awaitingPaymentsError
    );
  }
  if (awaitingPayments?.length) {
    throw new Error(`This bill already has a payment awaiting verification [PAYMENT_AWAITING_VERIFICATION]`);
  }

  let reference: string | null = null;
  let received = amount;
  let change = 0;
  if (method === "cash") {
    received = Number(amountReceived);
    if (!Number.isFinite(received) || received < amount) {
      throw new Error(`Cash received must be at least ${amount.toFixed(2)} [INVALID_AMOUNT]`);
    }
    change = Number((received - amount).toFixed(2));
  } else {
    reference = transactionReference?.trim() || null;
    if (!reference) {
      throw new Error(`A non-empty transaction reference is required for digital payments [INVALID_REFERENCE]`);
    }
  }

  const isCash = method === "cash";
  const verifiedAt = isCash ? new Date().toISOString() : null;
  const { data: insertedPayment, error: insertPaymentError } = await supabase
    .from("payments")
    .insert({
      bill_id: bill.id,
      cashier_id: cashierId,
      payment_method: method,
      amount,
      amount_received: received,
      change_amount: change,
      transaction_reference: reference,
      status: isCash ? "verified" : "awaiting_verification",
      verified_by: isCash ? cashierId : null,
      verified_at: verifiedAt,
    })
    .select("id");
  if (insertPaymentError) {
    throwDatabaseError(
      "Insert payment",
      "payments",
      "bill_id,cashier_id,payment_method,amount,amount_received,change_amount,transaction_reference,status,verified_by,verified_at",
      insertPaymentError
    );
  }
  if (!insertedPayment?.length) {
    throw new Error(`Insert payment returned no rows from payments (bill_id,cashier_id,payment_method,amount,amount_received,change_amount,transaction_reference,status,verified_by,verified_at) [NO_ROWS]`);
  }

  if (isCash) {
    await updateBillAndOrderPaymentStatus(bill);
  }
  return insertedPayment[0].id;
}

/**
 * Verifies or rejects an awaiting digital payment.
 */
export async function verifyPayment(paymentId: string | number, approve: boolean): Promise<void> {
  const cashierId = await getCashierId();
  const verifiedAt = new Date().toISOString();
  const { data: updatedPayment, error: updatePaymentError } = await supabase
    .from("payments")
    .update({
      status: approve ? "verified" : "rejected",
      verified_by: cashierId,
      verified_at: verifiedAt,
    })
    .eq("id", paymentId)
    .eq("status", "awaiting_verification")
    .select("id,bill_id");
  if (updatePaymentError) {
    throwDatabaseError(
      approve ? "Verify payment" : "Reject payment",
      "payments",
      "status,verified_by,verified_at",
      updatePaymentError
    );
  }
  if (!updatedPayment?.length) {
    throw new Error(
      `Payment verification returned no rows from payments (status,verified_by,verified_at) [NO_ROWS]`
    );
  }

  if (approve) {
    const { data: bill, error: billError } = await supabase
      .from("bills")
      .select("*")
      .eq("id", updatedPayment[0].bill_id)
      .maybeSingle();
    if (billError) throwDatabaseError("Load verified payment bill", "bills", "id", billError);
    const verifiedBill = requireReturnedRow(
      bill as CashierBill | null,
      "Find verified payment bill",
      "bills",
      "id"
    );
    await updateBillAndOrderPaymentStatus(verifiedBill);
  }
}

export async function uploadPaymentProof(paymentId: string | number, file: File): Promise<void> {
  const cashierId = await getCashierId();
  const safeFileName = file.name.trim().replace(/[^A-Za-z0-9._-]/g, "_") || "receipt";
  const storagePath = `${paymentId}/${Date.now()}-${safeFileName}`;
  const { error: uploadError } = await supabase.storage
    .from("payment-proofs")
    .upload(storagePath, file, {
      contentType: file.type,
      upsert: false,
    });
  if (uploadError) {
    throwStorageError(`Upload proof ${storagePath}`, uploadError);
  }

  const { data, error } = await supabase
    .from("payment_proofs")
    .insert({
      payment_id: paymentId,
      file_url: storagePath,
      file_name: file.name,
      file_type: file.type,
      uploaded_by: cashierId,
    })
    .select("id")
    .single();
  if (error) {
    throwDatabaseError(
      "Insert payment proof",
      "payment_proofs",
      "payment_id,file_url,file_name,file_type,uploaded_by",
      error
    );
  }
  requireReturnedRow(
    data as { id: string | number } | null,
    "Insert payment proof",
    "payment_proofs",
    "id"
  );
}

export async function getSignedPaymentProofUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from("payment-proofs")
    .createSignedUrl(storagePath, 60);
  if (error) {
    throwStorageError(`Create signed URL for ${storagePath}`, error);
  }
  if (!data?.signedUrl) {
    throw new Error(`Create signed URL returned no URL for ${storagePath} [NO_SIGNED_URL]`);
  }
  return data.signedUrl;
}
