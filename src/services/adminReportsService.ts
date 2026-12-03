import { supabase } from "../lib/supabase.ts";
import { calculateDailyPaymentRevenue } from "../utils/dailyPaymentRevenue.ts";

export type ReportTimeframe = "daily" | "weekly" | "monthly" | "yearly";

export interface ReportOrderItemRow {
  id: number;
  menu_item_id: number | null;
  item_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface ReportOrderRow {
  id: number;
  order_number: string;
  table_id: number | null;
  order_type: string;
  order_status: string;
  payment_status: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  service_charge: number;
  total_amount: number;
  created_at: string;
  updated_at?: string;
  order_items?: ReportOrderItemRow[];
}

export interface ReportPaymentRow {
  id: number;
  bill_id?: number;
  payment_method: "cash" | "telebirr" | "cbe_birr";
  amount: number;
  status: string;
  verified_at?: string | null;
  created_at: string;
}

export interface ReportBillRow {
  id: number;
  order_id: number;
  status: string;
  created_at: string;
}

export interface ReportStatusHistoryRow {
  id: number;
  order_id: number;
  previous_status?: string | null;
  new_status: string;
  changed_at: string;
  notes?: string | null;
}

export interface ReportMenuSummary {
  totalDishes: number;
  availableDishes: number;
  unavailableDishes: number;
}

export interface ReportsDataset {
  orders: ReportOrderRow[];
  totalOrdersCount?: number;
  payments: ReportPaymentRow[];
  bills: ReportBillRow[];
  statusHistory: ReportStatusHistoryRow[];
  menuSummary: ReportMenuSummary;
}

export interface ComputedReports {
  sales: {
    totalSales: number;
    dailySales: number;
    weeklySales: number;
    monthlySales: number;
    yearlySales: number;
    avgOrderValue: number;
    revenueOrderCount: number;
  };
  orders: {
    totalOrders: number;
    todayOrders: number;
    weeklyOrders: number;
    monthlyOrders: number;
    yearlyOrders: number;
    pendingOrders: number;
    confirmedOrders: number;
    completedOrders: number;
    rejectedOrders: number;
    cancelledOrders: number;
    byStatus: Record<string, number>;
    recentOrders: ReportOrderRow[];
  };
  trendBuckets: { label: string; revenue: number; count: number }[];
  topItems: { name: string; qty: number; revenue: number }[];
  paymentBreakdown: {
    cash: number;
    telebirr: number;
    cbe_birr: number;
    totalVerified: number;
    awaitingVerificationCount: number;
    rejectedCount: number;
  };
}

const PAGE_SIZE = 1000;

async function fetchAllOrdersPaginated(): Promise<{ rows: ReportOrderRow[]; exactCount: number | null }> {
  const allRows: ReportOrderRow[] = [];
  let from = 0;
  let exactCount: number | null = null;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error, count } = await supabase
      .from("orders")
      .select(
        "id, order_number, table_id, order_type, order_status, payment_status, subtotal, discount_amount, tax_amount, service_charge, total_amount, created_at, updated_at, order_items(id, menu_item_id, item_name, quantity, unit_price, line_total)",
        from === 0 ? { count: "exact" } : undefined
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error(`Failed to load orders: ${error.message}`);
    }

    if (from === 0 && typeof count === "number") {
      exactCount = count;
    }

    const pageRows = (data || []) as ReportOrderRow[];
    allRows.push(...pageRows);

    if (pageRows.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return { rows: allRows, exactCount };
}

async function fetchAllPaymentsPaginated(): Promise<ReportPaymentRow[]> {
  const allRows: ReportPaymentRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from("payments")
      .select("id, payment_method, amount, status, verified_at, created_at")
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error(`Failed to load payments: ${error.message}`);
    }

    const pageRows = (data || []) as ReportPaymentRow[];
    allRows.push(...pageRows);

    if (pageRows.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return allRows;
}

async function fetchAllBillsPaginated(): Promise<ReportBillRow[]> {
  const allRows: ReportBillRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from("bills")
      .select("id, order_id, status, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error(`Failed to load bills: ${error.message}`);
    }

    const pageRows = (data || []) as ReportBillRow[];
    allRows.push(...pageRows);

    if (pageRows.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return allRows;
}

export class AdminReportsService {
  static subscribeToUpdates(
    onUpdate: () => void,
    onConnectionChange: (connected: boolean) => void
  ): () => void {
    const channel = supabase
      .channel("admin-reports-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, onUpdate)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, onUpdate)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, onUpdate)
      .on("postgres_changes", { event: "*", schema: "public", table: "bills" }, onUpdate)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "order_status_history" },
        onUpdate
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items" }, onUpdate)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          onConnectionChange(true);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          onConnectionChange(false);
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }

  /**
   * Fetch all real-time reporting data from Supabase tables:
   * public.orders (+ order_items), public.payments, public.bills,
   * public.order_status_history, and public.menu_items.
   */
  static async fetchReportsData(): Promise<ReportsDataset> {
    const [ordersResult, payments, bills, historyRes, menuRes] = await Promise.all([
      fetchAllOrdersPaginated(),
      fetchAllPaymentsPaginated(),
      fetchAllBillsPaginated(),
      supabase
        .from("order_status_history")
        .select("id, order_id, previous_status, new_status, changed_at, notes")
        .order("changed_at", { ascending: false })
        .limit(15),
      supabase.from("menu_items").select("id, is_available"),
    ]);

    if (historyRes.error) {
      throw new Error(`Failed to load order status history: ${historyRes.error.message}`);
    }
    if (menuRes.error) {
      throw new Error(`Failed to load menu summary: ${menuRes.error.message}`);
    }

    const menuRows = menuRes.data || [];
    const availableDishes = menuRows.filter((m) => Boolean(m.is_available)).length;

    return {
      orders: ordersResult.rows,
      totalOrdersCount: ordersResult.exactCount ?? ordersResult.rows.length,
      payments,
      bills,
      statusHistory: (historyRes.data || []) as ReportStatusHistoryRow[],
      menuSummary: {
        totalDishes: menuRows.length,
        availableDishes,
        unavailableDishes: menuRows.length - availableDishes,
      },
    };
  }
}

/**
 * Pure computation of all Sales, Order, Payment, and Trend metrics from real DB rows.
 */
export function computeReports(
  dataset: ReportsDataset,
  timeframe: ReportTimeframe,
  nowDate: Date = new Date()
): ComputedReports {
  const { orders, payments, bills } = dataset;

  const startOfToday = new Date(nowDate);
  startOfToday.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - 6);

  const startOfMonth = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1);
  const startOfYear = new Date(nowDate.getFullYear(), 0, 1);

  const activeBillStatuses = new Set(["issued", "partially_paid", "paid"]);
  const latestBillsByOrder = new Map<string, ReportBillRow>();
  const activeBillsByOrder = new Map<string, ReportBillRow>();
  const keepLatestBill = (target: Map<string, ReportBillRow>, bill: ReportBillRow): void => {
    const key = String(bill.order_id);
    const currentBill = target.get(key);
    if (
      !currentBill ||
      new Date(bill.created_at).getTime() > new Date(currentBill.created_at).getTime()
    ) {
      target.set(key, bill);
    }
  };

  for (const bill of bills) {
    keepLatestBill(latestBillsByOrder, bill);
    if (activeBillStatuses.has((bill.status || "").toLowerCase())) {
      keepLatestBill(activeBillsByOrder, bill);
    }
  }

  // Partially paid bills are active too; only cancelled bills are inactive in the current status set.
  const revenueOrders = orders.flatMap((order) => {
    const status = (order.order_status || "").toLowerCase();
    const payStatus = (order.payment_status || "").toLowerCase();
    if (status === "cancelled" || status === "rejected" || payStatus === "rejected") {
      return [];
    }
    const orderKey = String(order.id);
    const activeBill = activeBillsByOrder.get(orderKey);
    if (status !== "completed" && payStatus !== "paid" && !activeBill) return [];
    return [{
      order,
      revenueTime: new Date(latestBillsByOrder.get(orderKey)?.created_at ?? order.created_at).getTime(),
    }];
  });

  let totalSales = 0;
  const dailySales = calculateDailyPaymentRevenue(payments, nowDate);
  let weeklySales = 0;
  let monthlySales = 0;
  let yearlySales = 0;

  for (const { order, revenueTime } of revenueOrders) {
    const amount = Number(order.total_amount) || 0;
    totalSales += amount;
    if (revenueTime >= startOfWeek.getTime()) weeklySales += amount;
    if (revenueTime >= startOfMonth.getTime()) monthlySales += amount;
    if (revenueTime >= startOfYear.getTime()) yearlySales += amount;
  }

  const avgOrderValue = revenueOrders.length > 0 ? totalSales / revenueOrders.length : 0;

  // Order period counts & status grouping
  const byStatus: Record<string, number> = {};
  let todayOrders = 0;
  let weeklyOrders = 0;
  let monthlyOrders = 0;
  let yearlyOrders = 0;

  let pendingOrders = 0;
  let confirmedOrders = 0;
  let completedOrders = 0;
  let rejectedOrders = 0;
  let cancelledOrders = 0;

  for (const o of orders) {
    const status = (o.order_status || "submitted").toLowerCase();
    const payStatus = (o.payment_status || "").toLowerCase();
    const orderTime = new Date(o.created_at).getTime();

    if (orderTime >= startOfToday.getTime()) todayOrders++;
    if (orderTime >= startOfWeek.getTime()) weeklyOrders++;
    if (orderTime >= startOfMonth.getTime()) monthlyOrders++;
    if (orderTime >= startOfYear.getTime()) yearlyOrders++;

    byStatus[status] = (byStatus[status] || 0) + 1;

    if (status === "pending" || status === "submitted" || status === "placed" || status === "received") {
      pendingOrders++;
    } else if (
      status === "confirmed" ||
      status === "accepted" ||
      status === "preparing" ||
      status === "ready" ||
      status === "served"
    ) {
      confirmedOrders++;
    } else if (status === "completed") {
      completedOrders++;
    } else if (status === "cancelled") {
      cancelledOrders++;
    }

    if (status === "rejected" || payStatus === "rejected") {
      rejectedOrders++;
    }
  }

  // Sales trend buckets based on selected timeframe
  const trendBuckets: { label: string; revenue: number; count: number }[] = [];

  if (timeframe === "daily") {
    for (let i = 6; i >= 0; i--) {
      const dStart = new Date(startOfToday);
      dStart.setDate(dStart.getDate() - i);
      const dEnd = new Date(dStart);
      dEnd.setDate(dEnd.getDate() + 1);

      const matching = revenueOrders.filter(({ revenueTime }) => {
        return revenueTime >= dStart.getTime() && revenueTime < dEnd.getTime();
      });

      trendBuckets.push({
        label: dStart.toLocaleDateString("en-US", { weekday: "short" }),
        revenue: matching.reduce((s, { order }) => s + (Number(order.total_amount) || 0), 0),
        count: matching.length,
      });
    }
  } else if (timeframe === "weekly") {
    for (let w = 3; w >= 0; w--) {
      const wEnd = new Date(startOfToday);
      wEnd.setDate(wEnd.getDate() + 1 - w * 7);
      const wStart = new Date(wEnd);
      wStart.setDate(wStart.getDate() - 7);

      const matching = revenueOrders.filter(({ revenueTime }) => {
        return revenueTime >= wStart.getTime() && revenueTime < wEnd.getTime();
      });

      trendBuckets.push({
        label: w === 0 ? "This Wk" : `${w}w ago`,
        revenue: matching.reduce((s, { order }) => s + (Number(order.total_amount) || 0), 0),
        count: matching.length,
      });
    }
  } else if (timeframe === "monthly") {
    for (let m = 5; m >= 0; m--) {
      const mStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - m, 1);
      const mEnd = new Date(nowDate.getFullYear(), nowDate.getMonth() - m + 1, 1);

      const matching = revenueOrders.filter(({ revenueTime }) => {
        return revenueTime >= mStart.getTime() && revenueTime < mEnd.getTime();
      });

      trendBuckets.push({
        label: mStart.toLocaleDateString("en-US", { month: "short" }),
        revenue: matching.reduce((s, { order }) => s + (Number(order.total_amount) || 0), 0),
        count: matching.length,
      });
    }
  } else {
    for (let y = 2; y >= 0; y--) {
      const year = nowDate.getFullYear() - y;
      const yStart = new Date(year, 0, 1);
      const yEnd = new Date(year + 1, 0, 1);

      const matching = revenueOrders.filter(({ revenueTime }) => {
        return revenueTime >= yStart.getTime() && revenueTime < yEnd.getTime();
      });

      trendBuckets.push({
        label: String(year),
        revenue: matching.reduce((s, { order }) => s + (Number(order.total_amount) || 0), 0),
        count: matching.length,
      });
    }
  }

  // Top selling items (from non-cancelled, non-rejected orders)
  const itemMap: Record<string, { name: string; qty: number; revenue: number }> = {};
  for (const o of orders) {
    const status = (o.order_status || "").toLowerCase();
    if (status === "cancelled" || status === "rejected" || !Array.isArray(o.order_items)) continue;
    for (const item of o.order_items) {
      const name = item.item_name || "Unknown Dish";
      const qty = Number(item.quantity) || 0;
      const lineRev =
        item.line_total !== undefined && item.line_total !== null
          ? Number(item.line_total)
          : qty * (Number(item.unit_price) || 0);

      if (!itemMap[name]) itemMap[name] = { name, qty: 0, revenue: 0 };
      itemMap[name].qty += qty;
      itemMap[name].revenue += lineRev;
    }
  }
  const topItems = Object.values(itemMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  // Payment breakdown from real payments table
  let cash = 0;
  let telebirr = 0;
  let cbe_birr = 0;
  let awaitingVerificationCount = 0;
  let rejectedCount = 0;

  for (const p of payments) {
    if (p.status === "verified" || p.status === "paid") {
      const amt = Number(p.amount) || 0;
      if (p.payment_method === "cash") cash += amt;
      else if (p.payment_method === "telebirr") telebirr += amt;
      else if (p.payment_method === "cbe_birr") cbe_birr += amt;
    } else if (p.status === "awaiting_verification" || p.status === "pending") {
      awaitingVerificationCount++;
    } else if (p.status === "rejected") {
      rejectedCount++;
    }
  }

  return {
    sales: {
      totalSales,
      dailySales,
      weeklySales,
      monthlySales,
      yearlySales,
      avgOrderValue,
      revenueOrderCount: revenueOrders.length,
    },
    orders: {
      totalOrders: dataset.totalOrdersCount ?? orders.length,
      todayOrders,
      weeklyOrders,
      monthlyOrders,
      yearlyOrders,
      pendingOrders,
      confirmedOrders,
      completedOrders,
      rejectedOrders,
      cancelledOrders,
      byStatus,
      recentOrders: orders.slice(0, 10),
    },
    trendBuckets,
    topItems,
    paymentBreakdown: {
      cash,
      telebirr,
      cbe_birr,
      totalVerified: cash + telebirr + cbe_birr,
      awaitingVerificationCount,
      rejectedCount,
    },
  };
}
