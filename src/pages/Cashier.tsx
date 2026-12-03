import { useState, useEffect, useCallback, useMemo } from "react";
import { fmtETB, elapsed, type Order, type PaymentMethod } from "../types";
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
import { calculateDailyPaymentRevenue } from "../utils/dailyPaymentRevenue";
import {
  fetchCashierLiveQueue,
  subscribeCashierLiveQueue,
  approveBillRequest,
  rejectBillRequest,
  recordPayment,
  verifyPayment,
  uploadPaymentProof,
  getSignedPaymentProofUrl,
  type EnrichedOrder,
} from "../services/cashierService";
import type { DbBillRequest } from "../types/database";
import { CHEF_LIVE_STATUSES } from "../utils/chefDisplay";

interface CashierProps {
  onPay: (order: Order) => void;
}

type QueueTab = "all_active" | "awaiting_payment" | "bill_requests" | "in_kitchen" | "completed";

function isCurrentKitchenStatus(status: string): boolean {
  return CHEF_LIVE_STATUSES.some((liveStatus) => liveStatus === status);
}

function isAwaitingPaymentOrder(order: EnrichedOrder): boolean {
  const billStatus = order.billRecord?.status;
  const paymentStatus = order.payment.status;
  return (
    order.status !== "cancelled" &&
    (billStatus === "issued" || billStatus === "partially_paid") &&
    (paymentStatus === "pending" || paymentStatus === "verified")
  );
}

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
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [cashReceived, setCashReceived] = useState("");
  const [transactionReference, setTransactionReference] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [signedProofUrls, setSignedProofUrls] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  void onPay;

  const paymentBalance = (order: EnrichedOrder) => Math.max(
    0,
    Number(order.billRecord?.total_amount ?? order.totalAmount) - order.payments
      .filter((payment) => payment.status === "verified")
      .reduce((sum, payment) => sum + Number(payment.amount), 0)
  );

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
      const msg = err instanceof Error ? err.message : "Failed to load live data from Supabase [UNKNOWN]";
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

  // ─── Metrics Calculations (Strictly from Real fetched Supabase data) ───
  const allOrders = orders;
  const pendingOrders = allOrders.filter(
    (o) => isCurrentKitchenStatus(o.status) && o.payment.status !== "paid"
  );
  const awaitingPaymentOrders = allOrders.filter(isAwaitingPaymentOrder);
  const allActiveOrders = allOrders.filter(
    (order) =>
      isAwaitingPaymentOrder(order) ||
      (isCurrentKitchenStatus(order.status) && order.payment.status !== "paid")
  );
  const pendingBillRequests = billRequests.filter((b) => b.status === "pending" || b.status === "requested");
  const unpaidServed = allOrders.filter((o) => o.status === "served" && o.payment.status !== "paid");
  const inKitchen = allOrders.filter(
    (o) => isCurrentKitchenStatus(o.status) && o.payment.status !== "paid"
  );
  const paid = allOrders.filter((o) => o.payment.status === "paid");

  const todayRevenue = calculateDailyPaymentRevenue(
    allOrders.flatMap((order) => order.payments)
  );

  const unpaidTotal = unpaidServed.reduce((s, o) => s + paymentBalance(o), 0);

  // ─── Filter & Search Logic ───
  const filteredOrders = useMemo(() => {
    const visibleOrders = allOrders.filter((order) => {
      // 1. Tab filter
      if (
        activeTab === "all_active" &&
        !isAwaitingPaymentOrder(order) &&
        (!isCurrentKitchenStatus(order.status) || order.payment.status === "paid")
      ) {
        return false;
      }
      if (activeTab === "awaiting_payment" && !isAwaitingPaymentOrder(order)) return false;
      if (activeTab === "bill_requests" && order.bill.status !== "requested") return false;
      if (
        activeTab === "in_kitchen" &&
        (!isCurrentKitchenStatus(order.status) || order.payment.status === "paid")
      ) {
        return false;
      }
      if (activeTab === "completed" && order.payment.status !== "paid") return false;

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

    if (activeTab !== "all_active") return visibleOrders;

    const approvedAtByOrder = new Map<string, number>();
    for (const request of billRequests) {
      if (request.status !== "approved" || !request.reviewed_at) continue;
      const reviewedAt = new Date(request.reviewed_at).getTime();
      if (!Number.isFinite(reviewedAt)) continue;

      const orderId = String(request.order_id);
      const currentReviewedAt = approvedAtByOrder.get(orderId);
      if (currentReviewedAt === undefined || reviewedAt > currentReviewedAt) {
        approvedAtByOrder.set(orderId, reviewedAt);
      }
    }

    const approvalTime = (order: EnrichedOrder): number => {
      const reviewedAt = approvedAtByOrder.get(order.rawId);
      if (reviewedAt !== undefined) return reviewedAt;
      const billCreatedAt = order.billRecord?.created_at;
      const createdAt = billCreatedAt ? new Date(billCreatedAt).getTime() : 0;
      return Number.isFinite(createdAt) ? createdAt : 0;
    };

    return visibleOrders.sort((a, b) => {
      const aIsAwaitingPayment = isAwaitingPaymentOrder(a);
      const bIsAwaitingPayment = isAwaitingPaymentOrder(b);
      if (aIsAwaitingPayment !== bIsAwaitingPayment) return aIsAwaitingPayment ? -1 : 1;
      if (!aIsAwaitingPayment) return 0;
      return approvalTime(b) - approvalTime(a);
    });
  }, [allOrders, billRequests, activeTab, searchQuery]);

  // ─── Bill Request Actions ───
  const handleApproveBill = async (billId: string | number, orderNum: string) => {
    setBusyAction(`bill-${billId}`);
    try {
      await approveBillRequest(billId);
      toast.success(`Bill approved for order ${orderNum}`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to approve bill [UNKNOWN]";
      toast.error(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectBill = async (billId: string | number, orderNum: string) => {
    setBusyAction(`bill-${billId}`);
    try {
      await rejectBillRequest(billId, "Rejected by cashier");
      toast.success(`Bill rejected for order ${orderNum}`);
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reject bill [UNKNOWN]";
      toast.error(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecordPayment = async (order: EnrichedOrder) => {
    if (paymentMethod !== "cash") {
      if (!receiptFile) {
        toast.error("Attach a Telebirr or CBE receipt before submitting [PROOF_REQUIRED]");
        return;
      }
      if (!receiptFile.type.startsWith("image/") && receiptFile.type !== "application/pdf") {
        toast.error("Receipt must be an image or PDF [INVALID_FILE_TYPE]");
        return;
      }
      if (receiptFile.size > 5 * 1024 * 1024) {
        toast.error("Receipt must be no larger than 5 MB [FILE_TOO_LARGE]");
        return;
      }
    }

    setBusyAction(`payment-${order.rawId}`);
    try {
      const paymentId = await recordPayment(
        order.rawId,
        paymentMethod,
        paymentMethod === "cash" ? Number(cashReceived) : undefined,
        paymentMethod === "cash" ? undefined : transactionReference
      );
      if (paymentMethod === "cash") {
        toast.success(`Cash payment recorded for ${order.id}`);
      } else {
        toast.success(`Payment record submitted for ${order.id}`);
        try {
          await uploadPaymentProof(paymentId, receiptFile!);
          toast.success(`Payment receipt attached for ${order.id}`);
        } catch (proofError: unknown) {
          toast.error(
            `Payment was recorded, but receipt upload failed: ${
              proofError instanceof Error ? proofError.message : "Unknown proof error [UNKNOWN]"
            }`
          );
        }
      }
      setPaymentOrderId(null);
      setCashReceived("");
      setTransactionReference("");
      setReceiptFile(null);
      await loadQueue(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to record payment [UNKNOWN]");
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyPayment = async (
    paymentId: string | number,
    orderNum: string,
    approved: boolean
  ) => {
    setBusyAction(`verify-${paymentId}`);
    try {
      await verifyPayment(paymentId, approved);
      toast.success(approved ? `Payment verified for ${orderNum}` : `Payment rejected for ${orderNum}`);
      await loadQueue(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update payment [UNKNOWN]");
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPaymentProof = async (proofId: string | number, storagePath: string) => {
    setBusyAction(`proof-${proofId}`);
    try {
      const signedUrl = await getSignedPaymentProofUrl(storagePath);
      setSignedProofUrls((current) => ({ ...current, [String(proofId)]: signedUrl }));
      toast.success("Secure receipt link created; it expires in 60 seconds.");
    } catch (proofError: unknown) {
      toast.error(proofError instanceof Error ? proofError.message : "Failed to open receipt [UNKNOWN]");
    } finally {
      setBusyAction(null);
    }
  };

  const handleReceiptSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    if (!file) {
      setReceiptFile(null);
      return;
    }
    if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
      event.target.value = "";
      setReceiptFile(null);
      toast.error("Receipt must be an image or PDF [INVALID_FILE_TYPE]");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      event.target.value = "";
      setReceiptFile(null);
      toast.error("Receipt must be no larger than 5 MB [FILE_TOO_LARGE]");
      return;
    }
    setReceiptFile(file);
  };

  const detailsOrder = orders.find((order) => order.rawId === selectedOrderId);
  const paymentOrder = orders.find((order) => order.rawId === paymentOrderId);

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
                        disabled={busyAction === `bill-${bill.id}`}
                        className="px-4 py-2 rounded-lg text-sm font-bold bg-green-600 text-white hover:bg-green-700 transition shadow-sm disabled:opacity-50"
                      >
                        {busyAction === `bill-${bill.id}` ? "Approving..." : "Approve Bill"}
                      </button>
                      <button
                        onClick={() => handleRejectBill(bill.id, orderId)}
                        disabled={busyAction === `bill-${bill.id}`}
                        className="px-4 py-2 rounded-lg text-sm font-medium bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 transition disabled:opacity-50"
                      >
                        {busyAction === `bill-${bill.id}` ? "Saving..." : "Reject"}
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
          { id: "all_active" as QueueTab, label: "All Active", count: allActiveOrders.length, icon: Coins },
          { id: "awaiting_payment" as QueueTab, label: "Awaiting Payment", count: awaitingPaymentOrders.length, icon: CreditCard },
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
              const isAwaitingVerification = order.payments.some(
                (payment) => payment.status === "awaiting_verification"
              );
              const canPay =
                order.status !== "cancelled" &&
                order.payment.status !== "paid" &&
                order.billRecord?.status !== "cancelled" &&
                !isAwaitingVerification;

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
                      <span className="font-bold text-zinc-900 text-lg">
                        {fmtETB(order.billRecord ? paymentBalance(order) : order.totalAmount)}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      {order.bill.status === "requested" && order.activeBillRequestId && (
                        <button
                          onClick={() => handleApproveBill(order.activeBillRequestId!, order.id)}
                          disabled={busyAction === `bill-${order.activeBillRequestId}`}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-green-100 text-green-800 hover:bg-green-200 transition disabled:opacity-50"
                        >
                          {busyAction === `bill-${order.activeBillRequestId}` ? "Approving..." : "Approve Bill"}
                        </button>
                      )}

                      {order.billRecord && canPay && order.payment.status !== "paid" && (
                        <button
                          onClick={() => {
                            setPaymentOrderId(order.rawId);
                            setPaymentMethod("cash");
                            setCashReceived("");
                            setTransactionReference("");
                            setReceiptFile(null);
                          }}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold text-zinc-900 transition hover:opacity-90 shadow-sm"
                          style={{ backgroundColor: "#FFC42E" }}
                        >
                          <CreditCard className="w-4 h-4" /> Collect Payment
                        </button>
                      )}
                      {isAwaitingVerification && (
                        <span className="self-center text-xs font-medium text-amber-700">
                          Payment awaiting verification
                        </span>
                      )}
                      {order.billRecord && (
                        <button
                          onClick={() => setSelectedOrderId(order.rawId)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 text-zinc-700 hover:bg-zinc-200 transition"
                        >
                          View Bill
                        </button>
                      )}
                      <button
                        onClick={() => setSelectedOrderId(order.rawId)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-200 text-zinc-700 hover:bg-zinc-50 transition"
                      >
                        Order Details
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
      {detailsOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-zinc-900">Order Details · {detailsOrder.id}</h2>
                <p className="mt-1 text-sm text-zinc-500">
                  {detailsOrder.tableLabel} · Waiter: {detailsOrder.waiterName}
                </p>
              </div>
              <button onClick={() => setSelectedOrderId(null)} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100" aria-label="Close order details">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-zinc-50 p-3">
                <p className="text-xs text-zinc-500">Subtotal</p>
                <p className="font-semibold">{fmtETB(detailsOrder.subtotal)}</p>
              </div>
              <div className="rounded-lg bg-zinc-50 p-3">
                <p className="text-xs text-zinc-500">Discount</p>
                <p className="font-semibold">{fmtETB(detailsOrder.discountAmount)}</p>
              </div>
              <div className="rounded-lg bg-zinc-50 p-3">
                <p className="text-xs text-zinc-500">Tax</p>
                <p className="font-semibold">{fmtETB(detailsOrder.taxAmount)}</p>
              </div>
              <div className="rounded-lg bg-zinc-50 p-3">
                <p className="text-xs text-zinc-500">Service charge</p>
                <p className="font-semibold">{fmtETB(detailsOrder.serviceCharge)}</p>
              </div>
              <div className="rounded-lg bg-zinc-50 p-3">
                <p className="text-xs text-zinc-500">Order total</p>
                <p className="font-semibold">{fmtETB(detailsOrder.totalAmount)}</p>
              </div>
            </div>

            <section className="mb-5">
              <h3 className="mb-2 font-semibold text-zinc-800">Order items</h3>
              {detailsOrder.itemDetails.length === 0 ? (
                <p className="rounded-lg bg-zinc-50 p-3 text-sm text-zinc-500">No order items are recorded.</p>
              ) : (
                <div className="divide-y rounded-lg border border-zinc-200">
                  {detailsOrder.itemDetails.map((item, index) => (
                    <div key={item.id || `${item.name}-${index}`} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <span>{item.name} · Qty {item.qty}</span>
                      <span className="text-right">
                        <span className="block text-zinc-500">Unit {fmtETB(item.price)}</span>
                        <span className="font-medium">Line {fmtETB(item.lineTotal)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {detailsOrder.billRecord && (
              <section className="mb-5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-semibold text-zinc-800">Bill</h3>
                  <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold capitalize">
                    {detailsOrder.billRecord.status.replace("_", " ")}
                  </span>
                </div>
                <p className="mb-2 text-sm text-zinc-600">
                  Due {fmtETB(paymentBalance(detailsOrder))}
                </p>
                <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[
                    ["Subtotal", detailsOrder.billRecord.subtotal],
                    ["Discount", detailsOrder.billRecord.discount_amount],
                    ["Tax", detailsOrder.billRecord.tax_amount],
                    ["Service charge", detailsOrder.billRecord.service_charge],
                    ["Total", detailsOrder.billRecord.total_amount],
                  ].map(([label, amount]) => (
                    <div key={String(label)} className="rounded-lg bg-zinc-50 p-2.5">
                      <p className="text-xs text-zinc-500">{label}</p>
                      <p className="font-semibold">{fmtETB(Number(amount))}</p>
                    </div>
                  ))}
                </div>
                {detailsOrder.billItems.length === 0 ? (
                  <p className="rounded-lg bg-zinc-50 p-3 text-sm text-zinc-500">This bill has no line items.</p>
                ) : (
                  <div className="divide-y rounded-lg border border-zinc-200">
                    {detailsOrder.billItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                        <span>{item.item_name} · Qty {item.quantity}</span>
                        <span className="text-right">
                          <span className="block text-zinc-500">Unit {fmtETB(item.unit_price)}</span>
                          <span className="font-medium">Line {fmtETB(item.line_total)}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section>
              <h3 className="mb-2 font-semibold text-zinc-800">Payments</h3>
              {detailsOrder.payments.length === 0 ? (
                <p className="rounded-lg bg-zinc-50 p-3 text-sm text-zinc-500">No payments have been recorded.</p>
              ) : (
                <div className="space-y-2">
                  {detailsOrder.payments.map((payment) => (
                    <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 p-3">
                      <div className="text-sm">
                        <p className="font-medium capitalize">
                          {payment.payment_method.replace("_", " ")} · {fmtETB(payment.amount)} · {payment.status.replace("_", " ")}
                        </p>
                        {payment.transaction_reference && (
                          <p className="mt-0.5 text-xs text-zinc-500">Reference: {payment.transaction_reference}</p>
                        )}
                        {payment.proofs.map((proof) => (
                          <div key={proof.id} className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-zinc-500">{proof.file_name} ({proof.file_type})</span>
                            <button
                              onClick={() => handleOpenPaymentProof(proof.id, proof.file_url)}
                              disabled={busyAction === `proof-${proof.id}`}
                              className="font-semibold text-blue-700 underline disabled:opacity-50"
                            >
                              {busyAction === `proof-${proof.id}` ? "Loading secure link..." : "Create secure link"}
                            </button>
                            {signedProofUrls[String(proof.id)] && (
                              <a
                                href={signedProofUrls[String(proof.id)]}
                                target="_blank"
                                rel="noreferrer"
                                className="font-semibold text-green-700 underline"
                              >
                                Open receipt (60 sec)
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                      {payment.status === "awaiting_verification" && (
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleVerifyPayment(payment.id, detailsOrder.id, true)}
                            disabled={busyAction === `verify-${payment.id}`}
                            className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                          >
                            {busyAction === `verify-${payment.id}` ? "Saving..." : "Verify"}
                          </button>
                          <button
                            onClick={() => handleVerifyPayment(payment.id, detailsOrder.id, false)}
                            disabled={busyAction === `verify-${payment.id}`}
                            className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
            <div className="mt-5 flex justify-end">
              <button onClick={() => setSelectedOrderId(null)} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {paymentOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-zinc-900">Collect Payment</h2>
                <p className="mt-1 text-sm text-zinc-500">{paymentOrder.id} · Due {fmtETB(paymentBalance(paymentOrder))}</p>
              </div>
              <button onClick={() => setPaymentOrderId(null)} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100" aria-label="Close payment form">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-3 gap-2">
              {(["cash", "telebirr", "cbe_birr"] as PaymentMethod[]).map((method) => (
                <button
                  key={method}
                  onClick={() => setPaymentMethod(method)}
                  className={`rounded-lg border px-2 py-3 text-sm font-semibold capitalize ${
                    paymentMethod === method ? "border-amber-400 bg-amber-50 text-zinc-900" : "border-zinc-200 text-zinc-600"
                  }`}
                >
                  {method.replace("_", " ")}
                </button>
              ))}
            </div>

            {paymentMethod === "cash" ? (
              <div>
                <label htmlFor="cash-amount" className="mb-1 block text-sm font-medium text-zinc-700">Payment amount (ETB)</label>
                <input
                  id="cash-amount"
                  type="number"
                  value={paymentBalance(paymentOrder)}
                  readOnly
                  className="mb-3 w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-zinc-700"
                />
                <label htmlFor="cash-received" className="mb-1 block text-sm font-medium text-zinc-700">Amount received</label>
                <input
                  id="cash-received"
                  type="number"
                  min={paymentBalance(paymentOrder)}
                  step="0.01"
                  value={cashReceived}
                  onChange={(event) => setCashReceived(event.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900"
                />
                {Number(cashReceived) >= paymentBalance(paymentOrder) && (
                  <p className="mt-2 text-sm text-green-700">
                    Change: {fmtETB(Number(cashReceived) - paymentBalance(paymentOrder))}
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="transaction-reference" className="mb-1 block text-sm font-medium text-zinc-700">Transaction reference</label>
                <input
                  id="transaction-reference"
                  type="text"
                  value={transactionReference}
                  onChange={(event) => setTransactionReference(event.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900"
                  required
                />
                <label htmlFor="payment-receipt" className="mb-1 mt-4 block text-sm font-medium text-zinc-700">
                  Receipt screenshot or PDF (max 5 MB)
                </label>
                <input
                  key={receiptFile ? receiptFile.name : "empty-receipt"}
                  id="payment-receipt"
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleReceiptSelection}
                  className="w-full text-sm text-zinc-500 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-100 file:px-4 file:py-2 file:font-medium file:text-zinc-700"
                  required
                />
                {receiptFile && (
                  <p className="mt-2 text-xs text-zinc-600">
                    Selected: {receiptFile.name} · {(receiptFile.size / (1024 * 1024)).toFixed(2)} MB
                  </p>
                )}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setPaymentOrderId(null)} className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700">
                Cancel
              </button>
              <button
                onClick={() => handleRecordPayment(paymentOrder)}
                disabled={busyAction === `payment-${paymentOrder.rawId}` || paymentBalance(paymentOrder) <= 0}
                className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-zinc-900 disabled:opacity-50"
              >
                {busyAction === `payment-${paymentOrder.rawId}` ? "Saving..." : paymentMethod === "cash" ? "Record Cash Payment" : "Submit for Verification"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
