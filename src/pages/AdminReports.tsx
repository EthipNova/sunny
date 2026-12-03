import { useState, useEffect, useMemo, useCallback } from "react";
import { fmtETB } from "../types";
import { MetricCard, SectionTitle } from "../components/ui-bits";
import {
  Coins,
  Receipt,
  Flame,
  Package,
  WarningCircle,
  ArrowsClockwise,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import {
  AdminReportsService,
  computeReports,
  type ReportsDataset,
  type ReportTimeframe,
} from "../services/adminReportsService";

const CANONICAL_STATUSES = [
  "pending",
  "submitted",
  "placed",
  "received",
  "confirmed",
  "accepted",
  "preparing",
  "ready",
  "served",
  "completed",
  "rejected",
  "cancelled",
];

export default function AdminReports() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<ReportTimeframe>("daily");
  const [dataset, setDataset] = useState<ReportsDataset>({
    orders: [],
    payments: [],
    bills: [],
    statusHistory: [],
    menuSummary: { totalDishes: 0, availableDishes: 0, unavailableDishes: 0 },
  });

  const loadReports = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await AdminReportsService.fetchReportsData();
      setDataset(data);
      setError(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();

    let timer: ReturnType<typeof setInterval> | null = null;
    let realtimeConnected = false;
    const stopPolling = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const startPolling = () => {
      if (!timer) {
        timer = setInterval(() => {
          if (document.visibilityState === "visible") void loadReports(true);
        }, 15000);
      }
    };
    const unsubscribe = AdminReportsService.subscribeToUpdates(
      () => {
        if (document.visibilityState === "visible") void loadReports(true);
      },
      (connected) => {
        realtimeConnected = connected;
        if (connected) stopPolling();
        else if (document.visibilityState === "visible") startPolling();
      }
    );
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadReports(true);
        if (!realtimeConnected) startPolling();
      } else {
        stopPolling();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    if (document.visibilityState === "visible") startPolling();

    return () => {
      unsubscribe();
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [loadReports]);

  const stats = useMemo(() => computeReports(dataset, timeframe), [dataset, timeframe]);
  const maxTrendRev = Math.max(...stats.trendBuckets.map((b) => b.revenue), 1);

  const displayedStatuses = useMemo(() => {
    const keys = new Set<string>([
      "submitted",
      "accepted",
      "preparing",
      "ready",
      "served",
      "completed",
      "cancelled",
    ]);
    for (const s of Object.keys(stats.orders.byStatus)) {
      keys.add(s);
    }
    return CANONICAL_STATUSES.filter((s) => keys.has(s)).concat(
      Array.from(keys).filter((s) => !CANONICAL_STATUSES.includes(s))
    );
  }, [stats.orders.byStatus]);

  if (loading) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-zinc-200">
        <div className="w-6 h-6 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
        <p className="text-sm text-zinc-500 font-medium">Loading live reports from Supabase...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 rounded-2xl border border-red-200 p-8 text-center">
        <WarningCircle className="w-8 h-8 text-red-500 mx-auto mb-2" />
        <h3 className="font-['Archivo'] font-bold text-base text-red-900 mb-1">
          Failed to Load Reports from Supabase
        </h3>
        <p className="text-sm text-red-700 max-w-md mx-auto mb-4">{error}</p>
        <button
          onClick={() => void loadReports()}
          className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 text-white hover:bg-red-700 transition cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* Header & Refresh */}
      <div className="flex items-center justify-between mb-4">
        <p className="text-xs text-zinc-500">
          Live data from <code className="text-zinc-700">public.orders</code>,{" "}
          <code className="text-zinc-700">order_items</code>,{" "}
          <code className="text-zinc-700">payments</code>, and{" "}
          <code className="text-zinc-700">menu_items</code>
        </p>
        <button
          onClick={() => void loadReports()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-50 transition cursor-pointer"
        >
          <ArrowsClockwise className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Sales Summary Metrics */}
      <SectionTitle>Sales Summary</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <MetricCard label="Total Sales" value={fmtETB(stats.sales.totalSales)} accent="text-green-700" />
        <MetricCard label="Daily (Today)" value={fmtETB(stats.sales.dailySales)} accent="text-zinc-900" />
        <MetricCard label="Weekly (7d)" value={fmtETB(stats.sales.weeklySales)} accent="text-zinc-900" />
        <MetricCard label="Monthly" value={fmtETB(stats.sales.monthlySales)} accent="text-zinc-900" />
        <MetricCard label="Yearly" value={fmtETB(stats.sales.yearlySales)} accent="text-zinc-900" />
        <MetricCard label="Avg Order Value" value={fmtETB(stats.sales.avgOrderValue)} accent="text-blue-600" />
      </div>

      {/* Order Summary Metrics */}
      <SectionTitle>Order Summary</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-3">
        <MetricCard label="Total Orders" value={stats.orders.totalOrders} accent="text-zinc-900" />
        <MetricCard label="Today's Orders" value={stats.orders.todayOrders} accent="text-zinc-900" />
        <MetricCard label="Weekly (7d)" value={stats.orders.weeklyOrders} accent="text-zinc-900" />
        <MetricCard label="Monthly" value={stats.orders.monthlyOrders} accent="text-zinc-900" />
        <MetricCard label="Yearly" value={stats.orders.yearlyOrders} accent="text-zinc-900" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
        <MetricCard label="Pending" value={stats.orders.pendingOrders} accent="text-amber-600" />
        <MetricCard label="Confirmed / Active" value={stats.orders.confirmedOrders} accent="text-blue-600" />
        <MetricCard label="Completed" value={stats.orders.completedOrders} accent="text-green-700" />
        <MetricCard label="Rejected" value={stats.orders.rejectedOrders} accent="text-red-600" />
        <MetricCard label="Cancelled" value={stats.orders.cancelledOrders} accent="text-zinc-500" />
      </div>

      {dataset.orders.length === 0 ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-12 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto mb-3 text-zinc-400">
            <Package className="w-6 h-6" />
          </div>
          <h3 className="font-['Archivo'] font-bold text-lg text-zinc-900 mb-1">No Orders Available</h3>
          <p className="text-sm text-zinc-500 max-w-sm mx-auto">
            The database currently contains no order records in <code>public.orders</code>. As orders are placed, live analytics will populate here.
          </p>
        </div>
      ) : (
        <>
          {/* Sales Trend Chart with Timeframe Filter */}
          <SectionTitle
            action={
              <div className="flex items-center gap-1 bg-zinc-200/70 p-0.5 rounded-lg text-xs">
                {(["daily", "weekly", "monthly", "yearly"] as ReportTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    onClick={() => setTimeframe(tf)}
                    className={`px-2.5 py-1 rounded-md font-medium capitalize transition cursor-pointer ${
                      timeframe === tf
                        ? "bg-white text-zinc-900 shadow-xs"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            }
          >
            Sales Trend ({timeframe.charAt(0).toUpperCase() + timeframe.slice(1)})
          </SectionTitle>
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm mb-6">
            <div className="flex items-end gap-2 h-44">
              {stats.trendBuckets.map((d, idx) => (
                <div key={idx} className="flex-1 flex flex-col items-center gap-1">
                  <span className="text-[12px] text-zinc-500 font-medium text-center">
                    {d.revenue > 0 ? fmtETB(d.revenue) : ""}
                  </span>
                  <div
                    className="w-full rounded-t-md transition-all"
                    style={{
                      height: `${Math.max((d.revenue / maxTrendRev) * 100, 4)}%`,
                      backgroundColor: d.revenue > 0 ? "#FFC42E" : "#e4e4e7",
                    }}
                    title={`${d.label}: ${fmtETB(d.revenue)} (${d.count} orders)`}
                  />
                  <span className="text-[12px] text-zinc-600 font-medium">{d.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Order Pipeline & Payment Methods */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
            <div>
              <SectionTitle>Orders Grouped by Status</SectionTitle>
              <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-2.5">
                {displayedStatuses.map((s) => (
                  <div key={s} className="flex items-center justify-between text-sm">
                    <span className="capitalize text-zinc-600">{s}</span>
                    <span className="font-bold text-zinc-900">{stats.orders.byStatus[s] || 0}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <SectionTitle>Verified Payments by Method</SectionTitle>
              <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-3">
                {[
                  { label: "Cash", value: stats.paymentBreakdown.cash, icon: Coins },
                  { label: "Telebirr", value: stats.paymentBreakdown.telebirr, icon: Receipt },
                  { label: "CBE Birr", value: stats.paymentBreakdown.cbe_birr, icon: Flame },
                ].map((pm) => (
                  <div key={pm.label} className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm text-zinc-600">
                      <pm.icon className="w-4 h-4" /> {pm.label}
                    </div>
                    <span className="font-bold text-zinc-900 text-sm">{fmtETB(pm.value)}</span>
                  </div>
                ))}
                <div className="pt-2 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
                  <span>
                    Awaiting verification: {stats.paymentBreakdown.awaitingVerificationCount} | Rejected:{" "}
                    {stats.paymentBreakdown.rejectedCount}
                  </span>
                  <span className="font-bold text-zinc-900">
                    Total: {fmtETB(stats.paymentBreakdown.totalVerified)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Recent Orders from public.orders */}
          <SectionTitle>Recent Orders</SectionTitle>
          <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-x-auto mb-6">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50/70">
                  <th className="text-left py-2.5 px-4 font-semibold text-zinc-600">Order #</th>
                  <th className="text-left py-2.5 px-4 font-semibold text-zinc-600">Type</th>
                  <th className="text-left py-2.5 px-4 font-semibold text-zinc-600">Status</th>
                  <th className="text-left py-2.5 px-4 font-semibold text-zinc-600">Payment</th>
                  <th className="text-right py-2.5 px-4 font-semibold text-zinc-600">Total</th>
                  <th className="text-right py-2.5 px-4 font-semibold text-zinc-600 hidden sm:table-cell">Date</th>
                </tr>
              </thead>
              <tbody>
                {stats.orders.recentOrders.map((o) => (
                  <tr key={o.id} className="border-b border-zinc-100 last:border-b-0 hover:bg-zinc-50/80">
                    <td className="py-2.5 px-4 font-semibold text-zinc-900">
                      {o.order_number || `#${o.id}`}
                    </td>
                    <td className="py-2.5 px-4 capitalize text-zinc-600">
                      {(o.order_type || "dine_in").replace("_", " ")}
                    </td>
                    <td className="py-2.5 px-4 capitalize font-medium text-zinc-800">{o.order_status}</td>
                    <td className="py-2.5 px-4 capitalize text-zinc-600">{o.payment_status}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-zinc-900">
                      {fmtETB(Number(o.total_amount) || 0)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-xs text-zinc-500 hidden sm:table-cell">
                      {new Date(o.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Top Selling Items & Recent Status History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <SectionTitle>Top Selling Items</SectionTitle>
              <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
                <div className="space-y-3">
                  {stats.topItems.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <span className="w-6 h-6 rounded-full bg-zinc-100 flex items-center justify-center text-[13px] font-bold text-zinc-600">
                          {idx + 1}
                        </span>
                        <span className="font-medium text-zinc-900">{item.name}</span>
                      </div>
                      <div className="text-right">
                        <p className="text-[13px] text-zinc-500">{item.qty} sold</p>
                        <p className="font-bold text-zinc-900">{fmtETB(item.revenue)}</p>
                      </div>
                    </div>
                  ))}
                  {stats.topItems.length === 0 && (
                    <p className="text-zinc-400 text-sm text-center py-4">No item sales recorded</p>
                  )}
                </div>
              </div>
            </div>

            <div>
              <SectionTitle>Recent Order Activity & Menu Status</SectionTitle>
              <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between text-xs bg-zinc-50 rounded-lg p-2.5 border border-zinc-100">
                  <span className="text-zinc-600 font-medium">Menu Catalog</span>
                  <span className="text-zinc-900 font-bold">
                    {dataset.menuSummary.availableDishes} available / {dataset.menuSummary.totalDishes} total
                  </span>
                </div>
                {dataset.statusHistory.length === 0 ? (
                  <p className="text-zinc-400 text-sm text-center py-4">No status transitions recorded</p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {dataset.statusHistory.slice(0, 8).map((h) => (
                      <div key={h.id} className="flex items-center justify-between text-xs border-b border-zinc-100 pb-2 last:border-b-0">
                        <div className="flex items-center gap-2 text-zinc-700">
                          <ClockCounterClockwise className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          <span>
                            Order #{h.order_id}:{" "}
                            <span className="capitalize text-zinc-500">{h.previous_status || "new"}</span> &rarr;{" "}
                            <span className="capitalize font-semibold text-zinc-900">{h.new_status}</span>
                          </span>
                        </div>
                        <span className="text-zinc-400 shrink-0">
                          {new Date(h.changed_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
