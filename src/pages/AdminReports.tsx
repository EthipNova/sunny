import { useMemo } from "react";
import { useStore } from "../store/store";
import { fmtETB, type OrderStatus } from "../types";
import { MetricCard, SectionTitle } from "../components/ui-bits";
import { Coins, Receipt, Flame } from "@phosphor-icons/react";

export default function AdminReports() {
  const { state } = useStore();

  const completed = state.orders.filter((o) => o.status === "completed");
  const totalRevenue = completed.reduce((s, o) => s + o.total, 0);
  const avgOrder = completed.length > 0 ? totalRevenue / completed.length : 0;

  // Revenue by day (last 7 days)
  const revenueByDay = useMemo(() => {
    const days: { label: string; revenue: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      dayStart.setDate(dayStart.getDate() - i);
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);
      const rev = completed
        .filter((o) => o.payment.paidAt && o.payment.paidAt >= dayStart.getTime() && o.payment.paidAt < dayEnd.getTime())
        .reduce((s, o) => s + o.total, 0);
      const label = dayStart.toLocaleDateString("en-US", { weekday: "short" });
      days.push({ label, revenue: rev });
    }
    return days;
  }, [completed]);

  const maxRev = Math.max(...revenueByDay.map((d) => d.revenue), 1);

  // Status distribution
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    state.orders.forEach((o) => {
      counts[o.status] = (counts[o.status] || 0) + 1;
    });
    return counts;
  }, [state.orders]);

  // Top items
  const topItems = useMemo(() => {
    const map: Record<string, { name: string; qty: number; revenue: number }> = {};
    state.orders.forEach((o) => {
      o.items.forEach((item) => {
        if (!map[item.menuItemId]) map[item.menuItemId] = { name: item.name, qty: 0, revenue: 0 };
        map[item.menuItemId].qty += item.qty;
        map[item.menuItemId].revenue += item.price * item.qty;
      });
    });
    return Object.values(map).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
  }, [state.orders]);

  // Payment method breakdown
  const paymentBreakdown = useMemo(() => {
    const cash = completed.filter((o) => o.payment.method === "cash").reduce((s, o) => s + o.total, 0);
    const telebirr = completed.filter((o) => o.payment.method === "telebirr").reduce((s, o) => s + o.total, 0);
    const cbe = completed.filter((o) => o.payment.method === "cbe_birr").reduce((s, o) => s + o.total, 0);
    return { cash, telebirr, cbe };
  }, [completed]);

  const statuses: OrderStatus[] = ["submitted", "received", "accepted", "preparing", "ready", "served", "completed"];

  return (
    <div>
      {/* Top Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <MetricCard label="Total Revenue" value={fmtETB(totalRevenue)} accent="text-green-700" />
        <MetricCard label="Completed Orders" value={completed.length} accent="text-zinc-900" />
        <MetricCard label="Avg Order Value" value={fmtETB(avgOrder)} accent="text-blue-600" />
        <MetricCard label="Total Orders" value={state.orders.length} accent="text-zinc-600" />
      </div>

      {/* Revenue Chart */}
      <SectionTitle>Revenue — Last 7 Days</SectionTitle>
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm mb-6">
        <div className="flex items-end gap-2 h-40">
          {revenueByDay.map((d, idx) => (
            <div key={idx} className="flex-1 flex flex-col items-center gap-1">
              <span className="text-[13px] text-zinc-500 font-medium">
                {d.revenue > 0 ? fmtETB(d.revenue) : ""}
              </span>
              <div
                className="w-full rounded-t-md transition-all"
                style={{
                  height: `${Math.max((d.revenue / maxRev) * 100, 4)}%`,
                  backgroundColor: d.revenue > 0 ? "#FFC42E" : "#e4e4e7",
                }}
              />
              <span className="text-[13px] text-zinc-500">{d.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Status Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <div>
          <SectionTitle>Order Pipeline</SectionTitle>
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-2">
            {statuses.map((s) => (
              <div key={s} className="flex items-center justify-between text-sm">
                <span className="capitalize text-zinc-600">{s}</span>
                <span className="font-bold text-zinc-900">{statusCounts[s] || 0}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Payment Methods */}
        <div>
          <SectionTitle>Payment Methods</SectionTitle>
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-3">
            {[
              { label: "Cash", value: paymentBreakdown.cash, icon: Coins },
              { label: "Telebirr", value: paymentBreakdown.telebirr, icon: Receipt },
              { label: "CBE Birr", value: paymentBreakdown.cbe, icon: Flame },
            ].map((pm) => (
              <div key={pm.label} className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm text-zinc-600">
                  <pm.icon className="w-4 h-4" /> {pm.label}
                </div>
                <span className="font-bold text-zinc-900 text-sm">{fmtETB(pm.value)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top Items */}
      <SectionTitle>Top Selling Items</SectionTitle>
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
        <div className="space-y-3">
          {topItems.map((item, idx) => (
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
          {topItems.length === 0 && (
            <p className="text-zinc-400 text-sm text-center py-4">No data yet</p>
          )}
        </div>
      </div>
    </div>
  );
}
