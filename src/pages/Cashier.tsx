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
  const pendingOrders = allOrders.filter((o) => o.status !== "completed");
  const pendingBillRequests = billRequests.filter((b) => b.status === "pending" || b.status === "requested");
  const unpaidServed = allOrders.filter((o) => o.status === "served" && o.payment.status === "pending");
  const inKitchen = allOrders.filter((o) => ["submitted", "received", "accepted", "preparing", "ready"].includes(o.status));
  const paid = allOrders.filter((o) => o.payment.status === "paid" || o.status === "completed");

  const todayRevenue = paid
    .filter((o) => o.payment.paidAt && o.payment.paidAt > Date.now() - 86400000)
    .reduce((s, o) => s + o.total, 0);

  const unpaidTotal = unpaidServed.reduce((s, o) => s + o.total, 0);

  // ─── Filter & Search Logic ───
  const filteredOrders = useMemo(() => {
    return allOrders.filter((order) => {
      // 1. Tab filter
      if (activeTab === "all_active" && order.status === "completed") return false;
      if (activeTab === "awaiting_payment" && (order.status !== "served" || order.payment.status !== "pending")) return false;
      if (activeTab === "bill_requests" && order.bill.status !== "requested") return false;
      if (activeTab === "in_kitchen" && !["submitted", "received", "accepted", "preparing", "ready"].includes(order.status)) return false;
      if (activeTab === "completed" && order.status !== "completed" && order.payment.status !== "paid") return false;

      // 2. Search query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesId = order.id.toLowerCase().includes(q);
        const matchesTable = order.tableLabel.toLowerCase().includes(q) || String(order.table).includes(q);
        const matchesWaiter = order.waiterName.toLowerCase().includes(q);
        const matchesItem = order.items.some((i) => i.name.toLowerCase().includes(q));
        if (!matchesId && !matchesTable && !matchesWaiter && !matchesItem) return false;
      }

      return true;
    });
  }, [allOrders, activeTab, searchQuery]);

  // ─── Bill Request Actions ───
  const handleApproveBill = async (billId: string | number, orderNum: string) => {
    try {
      await approveBillRequest(billId);
      toast.success(`Bill approved for order ${orderNum}`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to approve bill";
      toast.error(msg);
    }
  };

  const handleRejectBill = async (billId: string | number, orderNum: string) => {
    try {
      await rejectBillRequest(billId, "Rejected by cashier");
      toast.error(`Bill rejected for order ${orderNum}`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reject bill";
      toast.error(msg);
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Cashier Dashboard</h1>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              <Database className="w-3.5 h-3.5 text-emerald-600" /> Live Supabase
            </span>
          </div>
          <p className="text-xs text-zinc-500 mt-1">
            {authInfo.isAuthenticated ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                Connected as {authInfo.userEmail || "Cashier"}
              </span>
            ) : (
              <span className="text-amber-700 font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                Unauthenticated (anon role)
              </span>
            )}
          </p>
        </div>

        <button
          onClick={() => loadQueue(false)}
          disabled={loading || refreshing}
          className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-50 transition disabled:opacity-50 shadow-sm"
          title="Refresh live orders from Supabase"
        >
          <ArrowsClockwise className={`w-4 h-4 ${refreshing || loading ? "animate-spin text-amber-500" : ""}`} />
          <span>{refreshing ? "Syncing..." : "Sync Live Data"}</span>
        </button>
      </div>

      {/* Query Error Banner */}
      {error && (
        <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 shadow-sm">
          <WarningCircle className="w-5 h-5 text-red-600 mt-0.5 shrink-0" />
          <div className="flex-1">
            <h3 className="font-bold text-sm text-red-800">Supabase Connection Notice</h3>
            <p className="text-sm text-red-700 mt-0.5">{error}</p>
            <p className="text-xs text-red-600 mt-1">
              Ensure that your Supabase database permissions or authenticated staff sessions permit reading from the{" "}
              <code className="font-mono bg-red-100 px-1 py-0.5 rounded">orders</code>,{" "}
              <code className="font-mono bg-red-100 px-1 py-0.5 rounded">order_items</code>, and{" "}
              <code className="font-mono bg-red-100 px-1 py-0.5 rounded">bill_requests</code> tables.
            </p>
          </div>
          <button
            onClick={() => loadQueue(false)}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 transition shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Metrics (Derived from Real Supabase records) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <MetricCard label="Total Orders" value={loading ? <Spinner /> : allOrders.length} />
        <MetricCard label="Pending" value={loading ? <Spinner /> : pendingOrders.length} accent="text-blue-600" />
        <MetricCard label="Bill Requests" value={loading ? <Spinner /> : pendingBillRequests.length} accent="text-amber-600" />
        <MetricCard label="Unpaid Total" value={loading ? <Spinner /> : fmtETB(unpaidTotal)} accent="text-red-600" />
        <MetricCard label="Paid Orders" value={loading ? <Spinner /> : paid.length} accent="text-green-600" />
        <MetricCard label="Today Revenue" value={loading ? <Spinner /> : fmtETB(todayRevenue)} accent="text-green-700" />
      </div>

      {/* Bill Requests Inbox (Priority Attention) */}
      <SectionTitle>
        <span className="flex items-center gap-2">
          <span>Bill Requests</span>
          {pendingBillRequests.length > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
              {pendingBillRequests.length} action required
            </span>
          )}
        </span>
      </SectionTitle>

      {loading ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-8 flex items-center justify-center gap-3 text-zinc-500 mb-8 shadow-sm">
          <Spinner />
          <span className="text-sm">Loading bill requests from Supabase...</span>
        </div>
      ) : pendingBillRequests.length === 0 ? (
        <div className="mb-8">
          <EmptyState icon={<Receipt className="w-8 h-8" />} message="No pending bill requests from waiters." />
        </div>
      ) : (
        <div className="space-y-3 mb-8">
          <AnimatePresence>
            {pendingBillRequests.map((bill) => {
              const order = bill.order;
              const orderId = order ? order.id : `Order #${bill.order_id}`;
              const tableNum = order ? order.tableLabel : "N/A";
              const waiter = order ? order.waiterName : "Waiter";
              const totalAmt = bill.total_amount ?? (order ? order.total : 0);

              return (
                <motion.div
                  key={bill.id}
                  initial={reduce ? undefined : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? undefined : { opacity: 0 }}
                  className="bg-white rounded-xl border border-amber-200 p-4 shadow-sm bg-gradient-to-r from-amber-50/30 to-transparent"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-zinc-900 text-base">{orderId}</span>
                      <span className="text-sm font-medium text-zinc-600">{tableNum}</span>
                      <span className="text-sm text-zinc-500 flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-zinc-400" /> {waiter}
                      </span>
                      <BillBadge status="requested" />
                    </div>
                    <span className="font-bold text-zinc-900 text-lg">{fmtETB(totalAmt)}</span>
                  </div>

                  {order && order.itemDetails && order.itemDetails.length > 0 ? (
                    <div className="text-sm text-zinc-600 mb-3 bg-white/70 p-2.5 rounded-lg border border-zinc-100">
                      <p className="font-medium text-xs text-zinc-500 uppercase tracking-wide mb-1">Ordered Dishes:</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {order.itemDetails.map((i, idx) => (
                          <div key={idx} className="flex justify-between text-xs">
                            <span>
                              <strong className="text-zinc-900">{i.qty}x</strong> {i.name}
                            </span>
                            <span className="text-zinc-500">{fmtETB(i.lineTotal)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : bill.request_note ? (
                    <p className="text-sm text-zinc-500 italic mb-3">Note: {bill.request_note}</p>
                  ) : null}

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-zinc-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {bill.requested_at ? elapsed(new Date(bill.requested_at).getTime()) : "just now"}
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleApproveBill(bill.id, orderId)}
                        className="px-4 py-2 rounded-lg text-sm font-bold bg-green-600 text-white hover:bg-green-700 transition shadow-sm"
                      >
                        Approve Bill
                      </button>
                      <button
                        onClick={() => handleRejectBill(bill.id, orderId)}
                        className="px-4 py-2 rounded-lg text-sm font-medium bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 transition"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Order Queue Section with Filtering & Search */}
      <div className="mb-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SectionTitle>Restaurant Order Queue</SectionTitle>

        {/* Search Bar */}
        <div className="relative w-full md:w-72">
          <MagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order #, table, waiter..."
            className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-zinc-200 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 text-zinc-900"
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

      {/* Queue Filter Tabs */}
      <div className="flex gap-2 mb-4 overflow-x-auto pb-1 text-sm">
        {[
          { id: "all_active" as QueueTab, label: "All Active", count: pendingOrders.length, icon: Coins },
          { id: "awaiting_payment" as QueueTab, label: "Awaiting Payment", count: unpaidServed.length, icon: CreditCard },
          { id: "bill_requests" as QueueTab, label: "Bill Requested", count: pendingBillRequests.length, icon: Receipt },
          { id: "in_kitchen" as QueueTab, label: "In Kitchen", count: inKitchen.length, icon: CookingPot },
          { id: "completed" as QueueTab, label: "Completed", count: paid.length, icon: CheckCircle },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-medium whitespace-nowrap transition text-xs sm:text-sm ${
                isActive
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "bg-white text-zinc-600 border border-zinc-200 hover:bg-zinc-50"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              <span
                className={`ml-1 px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
                  isActive ? "bg-zinc-700 text-white" : "bg-zinc-100 text-zinc-600"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Live Order Queue List */}
      {loading ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-8 flex items-center justify-center gap-3 text-zinc-500 mb-6 shadow-sm">
          <Spinner />
          <span className="text-sm">Loading live orders from Supabase...</span>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="mb-6 bg-white rounded-xl border border-zinc-200 p-8 shadow-sm text-center">
          <EmptyState
            icon={<Coins className="w-8 h-8" />}
            message={
              searchQuery
                ? `No orders matching "${searchQuery}".`
                : allOrders.length === 0
                ? "No orders found in Supabase database."
                : "No orders found in this queue category."
            }
          />
          {searchQuery ? (
            <div className="flex justify-center mt-3">
              <button
                onClick={() => setSearchQuery("")}
                className="text-xs font-bold text-amber-600 hover:underline"
              >
                Clear search filter
              </button>
            </div>
          ) : allOrders.length === 0 && (
            <p className="text-xs text-zinc-400 mt-2">
              Orders created in Supabase will automatically sync here in real time.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3 mb-6">
          <AnimatePresence>
            {filteredOrders.map((order) => {
              const canPay = order.status === "served" || order.bill.status === "approved" || order.status !== "completed";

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
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold text-zinc-900 transition hover:opacity-90 shadow-sm"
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
