import { useState, useEffect, useCallback, useMemo } from "react";
import { fmtETB, elapsed, type Order } from "../types";
import {
  MetricCard,
  SectionTitle,
  StatusBadge,
  BillBadge,
  PaymentBadge,
  EmptyState,
  Spinner,
} from "../components/ui-bits";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import {
  Receipt,
  CreditCard,
  Coins,
  ArrowsClockwise,
  WarningCircle,
  MagnifyingGlass,
  X,
  CookingPot,
  CheckCircle,
  Clock,
  User,
  Database,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  fetchCashierLiveQueue,
  subscribeCashierLiveQueue,
  approveBillRequest,
  rejectBillRequest,
  type EnrichedOrder,
} from "../services/cashierService";
import type { DbBillRequest } from "../types/database";

interface CashierProps {
  onPay: (order: Order) => void;
}

type QueueTab = "all_active" | "awaiting_payment" | "bill_requests" | "in_kitchen" | "completed";

export default function Cashier({ onPay }: CashierProps) {
  const reduce = useReducedMotion();

  // ─── Live Supabase State ───
  const [orders, setOrders] = useState<EnrichedOrder[]>([]);
  const [billRequests, setBillRequests] = useState<(DbBillRequest & { order?: EnrichedOrder })[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<{ isAuthenticated: boolean; userEmail?: string }>({
    isAuthenticated: false,
  });

  // Search and filter tab state
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<QueueTab>("all_active");

  // ─── Fetch live queue from real Supabase ───
  const loadQueue = useCallback(async (isSilent = false) => {
    if (!isSilent) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      const data = await fetchCashierLiveQueue();
      setOrders(data.orders);
      setBillRequests(data.billRequests);
      setAuthInfo(data.authStatus);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load live data from Supabase.";
      setError(msg);
      if (!isSilent) {
        toast.error("Database connection issue: " + msg);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // ─── Initial mount fetch + Realtime subscription ───
  useEffect(() => {
    loadQueue();

    // Subscribe to real-time changes on orders, bill_requests, order_items
    const unsubscribe = subscribeCashierLiveQueue(() => {
      loadQueue(true);
    });

    return () => {
      unsubscribe();
    };
  }, [loadQueue]);

  // ─── Metrics Calculations (Strictly from real fetched Supabase data) ───
  const allOrders = orders;
  const pendingOrders = allOrders.filter((o) => o.payment.status !== "paid" && o.status !== "cancelled");
  const pendingBillRequests = billRequests.filter((b) => b.status === "pending" || b.status === "requested");
  const unpaidServed = allOrders.filter((o) => o.status === "served" && o.payment.status === "pending");
  const inKitchen = allOrders.filter((o) => ["placed", "accepted", "preparing", "ready"].includes(o.status));
  const paid = allOrders.filter((o) => o.payment.status === "paid");

  const todayRevenue = paid
    .filter((o) => o.payment.paidAt && o.payment.paidAt > Date.now() - 86400000)
    .reduce((s, o) => s + o.total, 0);

  const unpaidTotal = unpaidServed.reduce((s, o) => s + o.total, 0);

  // ─── Filter & Search Logic ───
  const filteredOrders = useMemo(() => {
    return allOrders.filter((order) => {
      // 1. Tab filter
      if (activeTab === "all_active" && (order.payment.status === "paid" || order.status === "cancelled")) return false;
      if (activeTab === "awaiting_payment" && (order.status !== "served" || order.payment.status !== "pending")) return false;
      if (activeTab === "bill_requests" && order.bill.status !== "requested") return false;
      if (activeTab === "in_kitchen" && !["placed", "accepted", "preparing", "ready"].includes(order.status)) return false;
      if (activeTab === "completed" && order.payment.status !== "paid") return false;

      // 2. Search query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesId = order.id.toLowerCase().includes(q);
        const matchesTable = order.tableLabel.toLowerCase().includes(q) || String(order.table).includes(q);
        const matchesWaiter = order.waiterName.toLowerCase().includes(q);
        const matchesItems = order.items.some((i) => i.name.toLowerCase().includes(q));
        if (!matchesId && !matchesTable && !matchesWaiter && !matchesItems) return false;
      }

      return true;
    });
  }, [allOrders, activeTab, searchQuery]);

  // ─── Handlers ───
  const handleApproveBill = async (billId: string | number, orderIdStr: string) => {
    try {
      await approveBillRequest(billId);
      toast.success(`Bill request for Order ${orderIdStr} approved.`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to approve bill request.";
      toast.error(msg);
    }
  };

  const handleRejectBill = async (billId: string | number, orderIdStr: string) => {
    const reason = window.prompt("Reason for rejecting bill request:");
    if (reason === null) return;

    try {
      await rejectBillRequest(billId, reason || "Rejected by cashier");
      toast.info(`Bill request for Order ${orderIdStr} rejected.`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reject bill request.";
      toast.error(msg);
    }
  };

  return (
    <div>
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Cashier Counter</h1>
            <span className="flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Database className="w-3 h-3" /> Live Supabase
            </span>
          </div>
          <p className="text-zinc-500 text-sm mt-0.5">
            Real-time cashier queue connected to database orders, items, and billing requests.
          </p>
        </div>

        {/* Refresh and Realtime status */}
        <div className="flex items-center gap-3">
          {authInfo.isAuthenticated && (
            <span className="text-xs text-zinc-400 hidden md:inline">
              User: <span className="text-zinc-600 font-mono">{authInfo.userEmail || "Cashier"}</span>
            </span>
          )}
          <button
            onClick={() => loadQueue(false)}
            disabled={loading || refreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300 transition shadow-sm disabled:opacity-50"
          >
            <ArrowsClockwise className={`w-3.5 h-3.5 ${refreshing || loading ? "animate-spin" : ""}`} />
            {refreshing ? "Updating..." : "Refresh Queue"}
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start justify-between gap-3 shadow-sm">
          <div className="flex items-start gap-2.5">
            <WarningCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Error loading live data from Supabase</p>
              <p className="text-xs text-red-700 mt-0.5">{error}</p>
            </div>
          </div>
          <button
            onClick={() => loadQueue(false)}
            className="text-xs font-bold underline hover:no-underline text-red-800 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <MetricCard
          label="Pending Queue"
          value={pendingOrders.length}
          sub="Unpaid active orders"
          icon={<Receipt className="w-5 h-5 text-zinc-400" />}
        />
        <MetricCard
          label="Awaiting Payment"
          value={unpaidServed.length}
          sub={`Served (${fmtETB(unpaidTotal)})`}
          icon={<CreditCard className="w-5 h-5 text-amber-500" />}
        />
        <MetricCard
          label="Bill Requests"
          value={pendingBillRequests.length}
          sub="Action required"
          icon={<Coins className="w-5 h-5 text-orange-500" />}
        />
        <MetricCard
          label="Today's Revenue"
          value={fmtETB(todayRevenue)}
          sub={`${paid.length} orders settled`}
          icon={<Receipt className="w-5 h-5 text-green-500" />}
        />
      </div>

      {/* Pending Bill Requests Action Section */}
      {pendingBillRequests.length > 0 && (
        <div className="mb-8 p-4 rounded-xl bg-orange-50/60 border border-orange-200">
          <SectionTitle
            title="Pending Bill Review Requests"
            badge={`${pendingBillRequests.length} action required`}
          />
          <p className="text-xs text-orange-800 mb-4">
            Waiters have requested bill issuance for these active orders. Verify and approve to allow payment collection.
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pendingBillRequests.map((req) => {
              const matched = req.order;
              const orderIdDisplay = matched ? matched.id : `Order #${req.order_id}`;
              const tableText = matched ? matched.tableLabel : "Dine-in";
              const waiter = matched ? matched.waiterName : "Staff";
              const totalAmt = req.total_amount || matched?.total || 0;

              return (
                <div
                  key={req.id}
                  className="bg-white rounded-lg border border-orange-200 p-3.5 shadow-sm flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-bold text-zinc-900 text-sm">{orderIdDisplay}</span>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-orange-100 text-orange-800">
                        {tableText}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-zinc-500 mb-3">
                      <span className="flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-zinc-400" /> {waiter}
                      </span>
                      <BillBadge status="requested" />
                    </div>
                    <span className="font-bold text-zinc-900 text-lg">{fmtETB(totalAmt)}</span>
                    {req.request_note && (
                      <p className="text-xs text-zinc-500 italic mt-1 line-clamp-1">"{req.request_note}"</p>
                    )}
                  </div>

                  <div className="flex gap-2 mt-4 pt-3 border-t border-zinc-100">
                    <button
                      onClick={() => handleRejectBill(req.id, orderIdDisplay)}
                      className="flex-1 py-1.5 text-xs font-semibold rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50 transition"
                    >
                      Reject
                    </button>
                    <button
                      onClick={() => handleApproveBill(req.id, orderIdDisplay)}
                      className="flex-1 py-1.5 text-xs font-bold rounded-lg bg-green-600 text-white hover:bg-green-700 transition"
                    >
                      Approve Bill
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Section Header with Tabs and Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-zinc-200 pb-2 md:border-b-0 md:pb-0">
          <button
            onClick={() => setActiveTab("all_active")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "all_active"
                ? "bg-zinc-900 text-white shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            }`}
          >
            All Active Queue
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-zinc-800 text-zinc-200">
              {pendingOrders.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("awaiting_payment")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "awaiting_payment"
                ? "bg-amber-500 text-zinc-950 shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            }`}
          >
            <Clock className="w-3.5 h-3.5" /> Awaiting Payment
            {unpaidServed.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-amber-600 text-white">
                {unpaidServed.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("bill_requests")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "bill_requests"
                ? "bg-orange-500 text-white shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            }`}
          >
            <Receipt className="w-3.5 h-3.5" /> Bill Requests
            {pendingBillRequests.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-orange-700 text-white font-mono">
                {pendingBillRequests.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("in_kitchen")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "in_kitchen"
                ? "bg-zinc-900 text-white shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            }`}
          >
            <CookingPot className="w-3.5 h-3.5" /> In Kitchen
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-zinc-800 text-zinc-200">
              {inKitchen.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("completed")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "completed"
                ? "bg-green-700 text-white shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            }`}
          >
            <CheckCircle className="w-3.5 h-3.5" /> Settled / Paid
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-green-800 text-green-100">
              {paid.length}
            </span>
          </button>
        </div>

        {/* Live Search Input */}
        <div className="relative w-full md:w-64">
          <MagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order, table, waiter..."
            className="w-full pl-9 pr-8 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-amber-400"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Order Queue Content */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center bg-white rounded-xl border border-zinc-200">
          <Spinner className="w-8 h-8 text-amber-500 mb-3" />
          <p className="text-zinc-600 font-medium text-sm">Querying live orders from Supabase...</p>
          <p className="text-zinc-400 text-xs mt-1">Connecting to authoritative PostgreSQL database tables</p>
        </div>
      ) : filteredOrders.length === 0 ? (
        <EmptyState
          title={searchQuery ? "No matching orders found" : "No orders in this view"}
          description={
            searchQuery
              ? `No live orders match your search term "${searchQuery}".`
              : "When waiters submit orders or bill requests to Supabase, they will appear in this real-time queue."
          }
        />
      ) : (
        <div className="space-y-3 mb-6">
          <AnimatePresence>
            {filteredOrders.map((order) => {
              const canPay = order.status === "served" || order.bill.status === "approved" || order.payment.status !== "paid";

              return (
                <motion.div
                  key={order.rawId || order.id}
                  initial={reduce ? undefined : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? undefined : { opacity: 0 }}
                  className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm hover:border-zinc-300 transition"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-bold text-zinc-900 text-base">{order.id}</span>
                      <span className="text-xs font-medium px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
                        {order.tableLabel}
                      </span>
                      <span className="text-xs text-zinc-500 flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-zinc-400" /> {order.waiterName}
                      </span>
                      <StatusBadge status={order.status} />
                      <BillBadge status={order.bill.status} />
                      <PaymentBadge status={order.payment.status} />
                    </div>
                    <span className="text-xs text-zinc-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {elapsed(order.createdAt)}
                    </span>
                  </div>

                  {/* Order Items Breakdown */}
                  <div className="mb-3 text-sm text-zinc-600">
                    {order.itemDetails && order.itemDetails.length > 0 ? (
                      <div className="space-y-1 bg-zinc-50 p-2.5 rounded-lg border border-zinc-100">
                        {order.itemDetails.map((item, idx) => (
                          <div key={idx} className="flex justify-between items-center text-xs">
                            <span className="text-zinc-800">
                              <span className="font-bold text-amber-600">{item.qty}x</span> {item.name}
                            </span>
                            <span className="text-zinc-500 font-mono">
                              {fmtETB(item.lineTotal || item.price * item.qty)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-400">No line items listed in database.</p>
                    )}
                  </div>

                  {/* Special Instructions / Notes */}
                  {order.notes && (
                    <div className="mb-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs px-2.5 py-1.5 rounded-lg italic">
                      Special Instructions: {order.notes}
                    </div>
                  )}

                  {/* Footer with Total and Collect Payment */}
                  <div className="flex items-center justify-between pt-2 border-t border-zinc-100">
                    <div>
                      <span className="text-xs text-zinc-400 uppercase tracking-wide block">Total Due</span>
                      <span className="font-bold text-zinc-900 text-lg">{fmtETB(order.total)}</span>
                    </div>

                    <div className="flex gap-2">
                      {order.bill.status === "requested" && order.activeBillRequestId && (
                        <button
                          onClick={() => handleApproveBill(order.activeBillRequestId!, order.id)}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-green-100 text-green-800 hover:bg-green-200 transition"
                        >
                          Approve Bill
                        </button>
                      )}

                      {canPay && order.payment.status !== "paid" && (
                        <button
                          onClick={() => onPay(order)}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold text-zinc-900 transition hover:opacity-90 shadow-sm cursor-pointer"
                          style={{ backgroundColor: "#FFC42E" }}
                        >
                          <CreditCard className="w-4 h-4" /> Collect Payment
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
