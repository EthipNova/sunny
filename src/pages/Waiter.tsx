import { useState, useEffect } from "react";
import { useStore } from "../store/store";
import { fmtETB, elapsed, type Order } from "../types";
import { StatusBadge, BillBadge, MetricCard, EmptyState, SectionTitle, Modal } from "../components/ui-bits";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import { Eye, ShoppingCart, Clock } from "@phosphor-icons/react";
import { toast } from "sonner";

export default function Waiter({ onNewOrder }: { onNewOrder: () => void }) {
  const { state, dispatch, session } = useStore();
  const reduce = useReducedMotion();
  const [viewBill, setViewBill] = useState<Order | null>(null);

  const myOrders = state.orders.filter((o) => o.waiterId === session?.staffId);
  const active = myOrders.filter((o) => !["completed"].includes(o.status));
  const preparing = myOrders.filter((o) => o.status === "preparing");
  const ready = myOrders.filter((o) => o.status === "ready");
  const pendingBill = myOrders.filter((o) => o.bill.status === "requested" || o.bill.status === "approved");
  const completed = myOrders.filter((o) => o.status === "completed");

  // Toast when orders become ready
  const prevReady = useState<Set<string>>(new Set());
  useEffect(() => {
    const readyIds = new Set(ready.map((o) => o.id));
    const newOnes = [...readyIds].filter((id) => !prevReady[0].has(id));
    if (newOnes.length > 0) {
      newOnes.forEach((id) => {
        const order = myOrders.find((o) => o.id === id);
        if (order) toast.success(`Order ${id} is READY for table ${order.table}`);
      });
    }
    prevReady[1](readyIds);
  }, [ready.length]);

  // Toast when bill approved
  const prevApproved = useState<Set<string>>(new Set());
  useEffect(() => {
    const approvedIds = new Set(myOrders.filter((o) => o.bill.status === "approved").map((o) => o.id));
    const newOnes = [...approvedIds].filter((id) => !prevApproved[0].has(id));
    if (newOnes.length > 0) {
      newOnes.forEach((id) => toast.success(`Bill for ${id} approved by cashier`));
    }
    prevApproved[1](approvedIds);
  }, [myOrders.filter((o) => o.bill.status === "approved").length]);

  const markServed = (orderId: string) => {
    dispatch({ type: "SET_STATUS", orderId, status: "served" });
    toast.success(`Order ${orderId} marked as served`);
  };

  const requestBill = (orderId: string) => {
    dispatch({ type: "REQUEST_BILL", orderId });
    toast.success(`Bill requested for ${orderId}`);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">My Orders</h1>
        <button
          onClick={onNewOrder}
          className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90"
          style={{ backgroundColor: "#FFC42E" }}
        >
          <ShoppingCart className="w-4 h-4" /> New Order
        </button>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <MetricCard label="Total" value={myOrders.length} />
        <MetricCard label="Active" value={active.length} accent="text-blue-600" />
        <MetricCard label="Preparing" value={preparing.length} accent="text-amber-600" />
        <MetricCard label="Ready" value={ready.length} accent="text-green-600" />
        <MetricCard label="Pending Bill" value={pendingBill.length} accent="text-purple-600" />
        <MetricCard label="Completed" value={completed.length} accent="text-zinc-500" />
      </div>

      {/* Order List */}
      <SectionTitle>Live Tracker</SectionTitle>
      {myOrders.length === 0 ? (
        <EmptyState icon={<Clock className="w-8 h-8" />} message="No orders yet. Create a new order to get started." />
      ) : (
        <div className="space-y-3">
          <AnimatePresence>
            {myOrders
              .sort((a, b) => b.createdAt - a.createdAt)
              .map((order) => (
                <motion.div
                  key={order.id}
                  initial={reduce ? undefined : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? undefined : { opacity: 0, y: -10 }}
                  className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-zinc-900">{order.id}</span>
                      <span className="text-sm text-zinc-500">Table {order.table}</span>
                      <StatusBadge status={order.status} />
                      <BillBadge status={order.bill.status} />
                    </div>
                    <span className="text-[13px] text-zinc-400">{elapsed(order.createdAt)}</span>
                  </div>
                  <p className="text-sm text-zinc-600 mb-2">
                    {order.items.map((i) => `${i.qty}x ${i.name}`).join(", ")}
                  </p>
                  {order.notes && <p className="text-[13px] text-amber-700 italic mb-2">Note: {order.notes}</p>}
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-900">{fmtETB(order.total)}</span>
                    <div className="flex gap-2">
                      {order.status === "ready" && (
                        <button
                          onClick={() => markServed(order.id)}
                          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-green-100 text-green-800 hover:bg-green-200 transition"
                        >
                          Mark Served
                        </button>
                      )}
                      {order.status === "served" && order.bill.status === "none" && (
                        <button
                          onClick={() => requestBill(order.id)}
                          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-purple-100 text-purple-800 hover:bg-purple-200 transition"
                        >
                          Request Bill
                        </button>
                      )}
                      {(order.bill.status === "approved" || order.bill.status === "requested") && (
                        <button
                          onClick={() => setViewBill(order)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-zinc-100 text-zinc-700 hover:bg-zinc-200 transition"
                        >
                          <Eye className="w-4 h-4" /> View Bill
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
          </AnimatePresence>
        </div>
      )}

      {/* Bill View Modal */}
      <Modal open={!!viewBill} onClose={() => setViewBill(null)} title={`Bill — ${viewBill?.id}`}>
        {viewBill && (
          <div>
            <p className="text-sm text-zinc-500 mb-3">Table {viewBill.table} &middot; Waiter: {viewBill.waiterName}</p>
            <div className="space-y-2 mb-4">
              {viewBill.items.map((item, idx) => (
                <div key={idx} className="flex justify-between text-sm">
                  <span>{item.qty}x {item.name}</span>
                  <span className="font-medium">{fmtETB(item.price * item.qty)}</span>
                </div>
              ))}
            </div>
            <div className="border-t pt-3 flex justify-between font-bold text-lg">
              <span>Total</span>
              <span>{fmtETB(viewBill.total)}</span>
            </div>
            <div className="mt-3">
              <BillBadge status={viewBill.bill.status} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
