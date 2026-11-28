import { useStore } from "../store/store";
import { fmtETB, type Order } from "../types";
import { MetricCard, SectionTitle, StatusBadge, BillBadge, PaymentBadge, EmptyState } from "../components/ui-bits";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import { Receipt, CreditCard, Coins, Wallet } from "@phosphor-icons/react";
import { toast } from "sonner";

export default function Cashier({ onPay }: { onPay: (order: Order) => void }) {
  const { state, dispatch } = useStore();
  const reduce = useReducedMotion();

  const allOrders = state.orders;
  const pending = allOrders.filter((o) => o.payment.status !== "paid" && o.status !== "cancelled");
  const billRequests = allOrders.filter((o) => o.bill.status === "requested");
  const unpaid = allOrders.filter((o) => o.status === "served" && o.payment.status === "pending");
  const paid = allOrders.filter((o) => o.payment.status === "paid");

  const todayRevenue = paid
    .filter((o) => o.payment.paidAt && o.payment.paidAt > Date.now() - 86400000)
    .reduce((s, o) => s + o.total, 0);

  const unpaidTotal = unpaid.reduce((s, o) => s + o.total, 0);

  const approveBill = (orderId: string) => {
    dispatch({ type: "DECIDE_BILL", orderId, approve: true });
    toast.success(`Bill approved for ${orderId}`);
  };

  const rejectBill = (orderId: string) => {
    dispatch({ type: "DECIDE_BILL", orderId, approve: false });
    toast.error(`Bill rejected for ${orderId}`);
  };

  return (
    <div>
      <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900 mb-6">Cashier Dashboard</h1>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <MetricCard label="Total Orders" value={allOrders.length} />
        <MetricCard label="Pending" value={pending.length} accent="text-blue-600" />
        <MetricCard label="Bill Requests" value={billRequests.length} accent="text-amber-600" />
        <MetricCard label="Unpaid Total" value={fmtETB(unpaidTotal)} accent="text-red-600" />
        <MetricCard label="Paid Orders" value={paid.length} accent="text-green-600" />
        <MetricCard label="Today Revenue" value={fmtETB(todayRevenue)} accent="text-green-700" />
      </div>

      {/* Bill Request Inbox */}
      <SectionTitle>Bill Requests</SectionTitle>
      {billRequests.length === 0 ? (
        <EmptyState icon={<Receipt className="w-8 h-8" />} message="No pending bill requests." />
      ) : (
        <div className="space-y-3 mb-8">
          <AnimatePresence>
            {billRequests.map((order) => (
              <motion.div
                key={order.id}
                initial={reduce ? undefined : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0 }}
                className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-zinc-900">{order.id}</span>
                    <span className="text-sm text-zinc-500">Table {order.table}</span>
                    <span className="text-sm text-zinc-500">{order.waiterName}</span>
                  </div>
                  <span className="font-bold text-zinc-900">{fmtETB(order.total)}</span>
                </div>
                <p className="text-sm text-zinc-600 mb-3">
                  {order.items.map((i) => `${i.qty}x ${i.name}`).join(", ")}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => approveBill(order.id)}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-green-100 text-green-800 hover:bg-green-200 transition"
                  >
                    Approve Bill
                  </button>
                  <button
                    onClick={() => rejectBill(order.id)}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-red-100 text-red-700 hover:bg-red-200 transition"
                  >
                    Reject
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* Order Queue */}
      <SectionTitle>Order Queue</SectionTitle>
      {unpaid.length === 0 ? (
        <EmptyState icon={<Coins className="w-8 h-8" />} message="No orders awaiting payment." />
      ) : (
        <div className="space-y-3">
          <AnimatePresence>
            {unpaid.map((order) => (
              <motion.div
                key={order.id}
                initial={reduce ? undefined : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0 }}
                className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-bold text-zinc-900">{order.id}</span>
                    <span className="text-sm text-zinc-500">Table {order.table}</span>
                    <StatusBadge status={order.status} />
                    <BillBadge status={order.bill.status} />
                  </div>
                  <p className="text-sm text-zinc-600">{order.items.map((i) => `${i.qty}x ${i.name}`).join(", ")}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-bold text-zinc-900">{fmtETB(order.total)}</span>
                  <button
                    onClick={() => onPay(order)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold text-zinc-900 transition hover:opacity-90"
                    style={{ backgroundColor: "#FFC42E" }}
                  >
                    <CreditCard className="w-4 h-4" /> Collect Payment
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* Recently Paid */}
      {paid.length > 0 && (
        <>
          <SectionTitle>Recently Paid</SectionTitle>
          <div className="space-y-2">
            {paid.slice(-5).reverse().map((order) => (
              <div key={order.id} className="bg-white rounded-lg border border-zinc-200 px-4 py-3 flex items-center justify-between text-sm">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-zinc-900">{order.id}</span>
                  <span className="text-zinc-500">Table {order.table}</span>
                  <PaymentBadge status={order.payment.status} />
                  {order.payment.method && (
                    <span className="text-zinc-400 flex items-center gap-1">
                      <Wallet className="w-3 h-3" /> {order.payment.method.replace(/_/g, " ")}
                    </span>
                  )}
                </div>
                <span className="font-bold text-green-700">{fmtETB(order.total)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
