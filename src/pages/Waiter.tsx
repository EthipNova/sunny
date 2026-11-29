import { useState, useEffect, useCallback, useRef } from "react";
import { useStore } from "../store/store";
import { fmtETB, elapsed } from "../types";
import type {
  NotificationDb,
  OrderHistorySummary,
  OrderDetailResult,
} from "../types/database";
import { waiterService } from "../services/waiterService";
import { StatusBadge, MetricCard, EmptyState, SectionTitle, Modal, Spinner } from "../components/ui-bits";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import {
  Eye,
  ShoppingCart,
  Clock,
  ForkKnife,
  Bag,
  Bell,
  Receipt,
  WarningCircle,
  ArrowClockwise,
  SpinnerGap,
  User,
  CaretLeft,
  CaretRight,
} from "@phosphor-icons/react";
import { toast } from "sonner";

// ─── Status Filter: exactly All Orders, Preparing, Ready (Per Fix 1 requirements) ───
type StatusFilter = "all" | "preparing" | "ready";

function DbPaymentBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    unpaid: "bg-zinc-100 text-zinc-700 border border-zinc-200",
    partially_paid: "bg-amber-100 text-amber-800 border border-amber-200",
    paid: "bg-green-100 text-green-800 border border-green-200",
    refunded: "bg-purple-100 text-purple-800 border border-purple-200",
  };
  const colorClass = colors[status] || "bg-zinc-100 text-zinc-700 border border-zinc-200";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${colorClass}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export default function Waiter({
  onNewOrder,
  onOpenHistory,
}: {
  onNewOrder: () => void;
  onOpenHistory?: () => void;
}) {
  const { session } = useStore();
  const reduce = useReducedMotion();

  // Active status filter: exactly All Orders, Preparing, Ready
  const [filter, setFilter] = useState<StatusFilter>("all");

  // Server-side pagination state
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [totalCount, setTotalCount] = useState(0);

  // Orders loaded exclusively from SECURITY DEFINER RPC get_waiter_order_history_page
  const [orderSummaries, setOrderSummaries] = useState<OrderHistorySummary[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // High-level metric counts loaded from database
  const [metrics, setMetrics] = useState({
    total: 0,
    preparing: 0,
    ready: 0,
  });

  // Order Details Modal state (loaded exclusively from get_waiter_order_detail RPC)
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<OrderDetailResult | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [requestingBill, setRequestingBill] = useState(false);
  const selectedOrderIdRef = useRef(selectedOrderId);
  selectedOrderIdRef.current = selectedOrderId;

  // Notifications
  const [notifications, setNotifications] = useState<NotificationDb[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  // ─── Read Path: Load orders with server-side filter and pagination ───
  const loadOrders = useCallback(async (targetPage = page, targetFilter = filter) => {
    setLoadingOrders(true);
    setDbError(null);

    const rpcStatus = targetFilter === "all" ? undefined : targetFilter;
    const offset = (targetPage - 1) * pageSize;

    try {
      const selectedDetailPromise =
        selectedOrderId === null
          ? Promise.resolve(null)
          : waiterService.fetchOrderDetail(selectedOrderId);
      const [pageRes, totalRes, prepRes, readyRes, detailRes] = await Promise.all([
        waiterService.fetchOrderHistoryPage({
          orderStatus: rpcStatus,
          limit: pageSize,
          offset,
        }),
        waiterService.fetchOrderHistoryPage({ limit: 1, offset: 0 }),
        waiterService.fetchOrderHistoryPage({ orderStatus: "preparing", limit: 1, offset: 0 }),
        waiterService.fetchOrderHistoryPage({ orderStatus: "ready", limit: 1, offset: 0 }),
        selectedDetailPromise,
      ]);

      if (selectedOrderId !== null && selectedOrderIdRef.current === selectedOrderId) {
        if (detailRes?.error) {
          setDetailError(detailRes.error.message);
        } else if (detailRes?.data) {
          setSelectedOrderDetail(detailRes.data);
          setDetailError(null);
        }
      }

      if (pageRes.error) {
        setDbError(pageRes.error.message);
        setOrderSummaries([]);
        setTotalCount(0);
      } else if (pageRes.data) {
        setOrderSummaries(pageRes.data.orders);
        setTotalCount(pageRes.data.total_count);
        setLastUpdated(new Date());
      }

      if (totalRes.data && prepRes.data && readyRes.data) {
        setMetrics({
          total: totalRes.data.total_count,
          preparing: prepRes.data.total_count,
          ready: readyRes.data.total_count,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setDbError(msg);
    } finally {
      setLoadingOrders(false);
    }

    // Also fetch notifications if waiterId is available
    const waiterId = session?.staffId;
    if (waiterId) {
      waiterService.fetchNotifications(waiterId).then((notifRes) => {
        if (notifRes.data) setNotifications(notifRes.data);
      });
    }
  }, [page, filter, session?.staffId, selectedOrderId]);

  // Handle changing status filter tab
  const handleFilterChange = (newFilter: StatusFilter) => {
    setFilter(newFilter);
    setPage(1);
    loadOrders(1, newFilter);
  };

  // Handle changing page
  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    loadOrders(newPage, filter);
  };

  // ─── 15-second Polling with Visibility Pause & Cleanup on Unmount ───
  useEffect(() => {
    loadOrders();

    let timer: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (!timer) {
        timer = setInterval(() => {
          loadOrders();
        }, 15000);
      }
    };

    const stopPolling = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        loadOrders();
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === "visible") {
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [loadOrders]);

  // Total pages computation
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // ─── Open Order Details Modal (calls get_waiter_order_detail RPC) ───
  const openOrderDetails = async (orderId: number) => {
    setSelectedOrderId(orderId);
    setSelectedOrderDetail(null);
    setLoadingDetail(true);
    setDetailError(null);
    const res = await waiterService.fetchOrderDetail(orderId);
    if (res.error) {
      setDetailError(res.error.message);
    } else {
      setSelectedOrderDetail(res.data);
    }
    setLoadingDetail(false);
  };

  // ─── Live Bill Request Action (calls live request_order_bill RPC) ───
  const handleRequestBillFromDetail = async (orderId: number) => {
    if (!selectedOrderDetail) return;
    setRequestingBill(true);
    try {
      const res = await waiterService.requestBill(
        orderId,
        session?.staffId || "",
        "Customer requested bill"
      );

      if (res.error) {
        toast.error(res.error.message || "Could not request bill.");
      } else {
        toast.success(`Bill requested for order ${selectedOrderDetail.order.order_number}. Cashier has been notified.`);
        await loadOrders();
        await openOrderDetails(orderId);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Could not request bill: ${msg}`);
    } finally {
      setRequestingBill(false);
    }
  };

  // ────────────────────────────────────────────────────────────────────────────
  // PRESERVED SERVICE CODE FOR NON-LIVE FUNCTIONS (DO NOT DELETE)
  // These functions connect to non-live RPCs/tables. Their UI triggers are hidden.
  // ────────────────────────────────────────────────────────────────────────────
  /* eslint-disable @typescript-eslint/no-unused-vars */
  const _nonLiveServiceHandlers = {
    // 1. Mark Served (serve_waiter_order - not in live DB)
    markServed: async (numericId: number) => {
      const res = await waiterService.markOrderServed(numericId, session?.staffId || "");
      if (res.error) toast.error(`Failed: ${res.error.message}`);
    },
    // 2. Release Table (release_dining_table - not in live DB)
    handleReleaseTable: async (tableId: number) => {
      const res = await waiterService.releaseTable(tableId, session?.staffId || "", "Table released");
      if (res.error) toast.error(`Failed: ${res.error.message}`);
    },
    // 3. Modify Order (modify_waiter_order - not in live DB)
    handleSaveModifications: async (numericId: number, items: Array<{ menuItemId: number; name: string; quantity: number; unitPrice: number }>) => {
      const res = await waiterService.modifyOrder({
        orderId: numericId,
        orderNumber: `SB-${numericId}`,
        waiterId: session?.staffId || "",
        items,
        subtotal: 0,
        totalAmount: 0,
        notes: "",
        isCurrentlyPreparing: false,
      });
      if (res.error) toast.error(`Failed: ${res.error.message}`);
    },
    // 4. Cancel Order (cancel_waiter_order - not in live DB)
    handleConfirmCancel: async (numericId: number, reason: string) => {
      const res = await waiterService.cancelOrder(numericId, session?.staffId || "", reason, null);
      if (res.error) toast.error(`Failed: ${res.error.message}`);
    },
    // 5. Fetch Bill Details (direct bills SELECT - ungranted for authenticated)
    openOfficialBillModal: async (numericId: number) => {
      const res = await waiterService.fetchBillDetails(numericId);
      return res.data;
    },
  };
  /* eslint-enable @typescript-eslint/no-unused-vars */

  const unreadNotifsCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="space-y-6">
      {/* Top Banner & Header Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Waiter Dashboard</h1>
          <p className="text-[13px] text-zinc-500">
            Welcome back, <span className="font-semibold text-zinc-800">{session?.staffName || "Staff Waiter"}</span>. Manage your tables and customer orders.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* Manual Refresh Button with Last Updated Timestamp */}
          <div className="flex items-center gap-2">
            {lastUpdated && (
              <span className="text-[11px] text-zinc-400 hidden md:inline">
                Updated {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
            )}
            <button
              type="button"
              onClick={() => loadOrders(page, filter)}
              disabled={loadingOrders}
              className="p-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition relative shadow-xs disabled:opacity-50 cursor-pointer"
              title="Refresh orders from database (polls every 15s)"
            >
              <ArrowClockwise className={`w-5 h-5 ${loadingOrders ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Notifications Button */}
          <button
            type="button"
            onClick={() => setShowNotifications(!showNotifications)}
            className="p-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition relative shadow-xs cursor-pointer"
            title="Notifications"
          >
            <Bell className="w-5 h-5" />
            {unreadNotifsCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadNotifsCount}
              </span>
            )}
          </button>

          {/* Order History Button */}
          {onOpenHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg font-bold text-zinc-700 bg-white border border-zinc-200 text-sm transition hover:bg-zinc-50 shadow-xs cursor-pointer"
            >
              <Clock className="w-4 h-4 text-zinc-500" /> Order History
            </button>
          )}

          {/* New Order Button */}
          <button
            type="button"
            onClick={onNewOrder}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90 shadow-sm cursor-pointer"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <ShoppingCart className="w-4 h-4" /> New Customer Order
          </button>
        </div>
      </div>

      {/* Database Error Banner with Retry */}
      {dbError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm shadow-xs flex items-center justify-between">
          <div>
            <p className="font-bold flex items-center gap-1.5">
              <WarningCircle className="w-5 h-5 text-red-600" /> Database Notice
            </p>
            <p className="text-xs text-red-600 mt-0.5">{dbError}</p>
          </div>
          <button
            type="button"
            onClick={() => loadOrders(page, filter)}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Notifications Drawer */}
      <AnimatePresence>
        {showNotifications && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100 mb-3">
              <h3 className="font-bold text-sm text-zinc-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-500" /> Notifications & Alerts
              </h3>
              <button
                type="button"
                onClick={() => setShowNotifications(false)}
                className="text-xs text-zinc-500 hover:text-zinc-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">No new notifications.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-2.5 rounded-lg text-xs border ${
                      n.is_read ? "bg-zinc-50 border-zinc-200/60" : "bg-amber-50/60 border-amber-200"
                    }`}
                  >
                    <p className="font-semibold text-zinc-900">{n.title}</p>
                    <p className="text-zinc-600 mt-0.5">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <MetricCard label="Total Orders" value={metrics.total} />
        <MetricCard label="Preparing" value={metrics.preparing} accent="text-amber-600" />
        <MetricCard label="Ready to Serve" value={metrics.ready} accent="text-green-600" />
        <MetricCard label="In Current Filter" value={totalCount} accent="text-blue-600" />
      </div>

      {/* Section Title & Filter Tabs (Exactly All Orders, Preparing, Ready) */}
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <SectionTitle>My Orders</SectionTitle>
          {/* Status Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {(
              [
                { label: "All Orders", value: "all" },
                { label: "Preparing", value: "preparing" },
                { label: "Ready", value: "ready" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => handleFilterChange(tab.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                  filter === tab.value
                    ? "bg-zinc-900 text-white shadow-xs"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Order List */}
        {loadingOrders && orderSummaries.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-zinc-400">
            <SpinnerGap className="w-8 h-8 animate-spin mb-2" />
            <p className="text-sm">Loading orders from database...</p>
          </div>
        ) : orderSummaries.length === 0 ? (
          <EmptyState
            icon={<Clock className="w-8 h-8" />}
            message={
              filter === "all"
                ? "No orders registered yet. Click 'New Customer Order' to create one."
                : `No orders currently in '${filter}' status.`
            }
          />
        ) : (
          <div className="space-y-3">
            <AnimatePresence>
              {orderSummaries.map((order) => {
                const isDineIn = order.order_type !== "takeaway";

                return (
                  <motion.div
                    key={order.id}
                    initial={reduce ? undefined : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduce ? undefined : { opacity: 0, y: -8 }}
                    className="bg-white rounded-xl border border-zinc-200 p-4 shadow-xs hover:border-zinc-300 transition"
                  >
                    {/* Top Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2.5">
                        <span className="font-bold text-zinc-900">{order.order_number}</span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium bg-zinc-100 text-zinc-700">
                          {isDineIn ? (
                            <>
                              <ForkKnife className="w-3.5 h-3.5" /> Dine-in
                            </>
                          ) : (
                            <>
                              <Bag className="w-3.5 h-3.5" /> Takeaway
                            </>
                          )}
                        </span>
                        <StatusBadge status={order.order_status} />
                        <DbPaymentBadge status={order.payment_status} />
                      </div>
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span>
                          {new Date(order.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span>·</span>
                        <span>{elapsed(new Date(order.created_at).getTime())}</span>
                      </div>
                    </div>

                    {/* Summary row */}
                    <div className="flex items-center justify-between text-xs text-zinc-500 mb-2">
                      <div className="flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Server: <strong className="text-zinc-700">{order.waiter_name || "Staff Waiter"}</strong></span>
                      </div>
                      <span className="bg-zinc-50 px-2 py-0.5 rounded border border-zinc-200 text-zinc-600 font-medium">
                        {order.item_count} {order.item_count === 1 ? "item" : "items"}
                      </span>
                    </div>

                    {/* Bottom action bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-100">
                      <div>
                        <p className="text-[11px] text-zinc-400 uppercase tracking-wider">Total Amount</p>
                        <p className="font-bold text-base text-zinc-900">{fmtETB(order.total_amount)}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Order Details Button */}
                        <button
                          type="button"
                          onClick={() => openOrderDetails(order.id)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 transition cursor-pointer"
                          title="View full order details and bill options"
                        >
                          <Eye className="w-3.5 h-3.5" /> Details
                        </button>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>

            {/* Server-Side Pagination Controls */}
            {totalPages > 1 && (
              <div className="pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
                <span>
                  Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, totalCount)} of {totalCount} orders
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePageChange(page - 1)}
                    disabled={page <= 1 || loadingOrders}
                    className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 transition cursor-pointer"
                    title="Previous Page"
                  >
                    <CaretLeft className="w-4 h-4" />
                  </button>
                  <span className="font-semibold text-zinc-800">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => handlePageChange(page + 1)}
                    disabled={page >= totalPages || loadingOrders}
                    className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 transition cursor-pointer"
                    title="Next Page"
                  >
                    <CaretRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* ORDER DETAILS MODAL (Powered by get_waiter_order_detail RPC) */}
      {/* ───────────────────────────────────────────────────────────── */}
      <Modal
        open={selectedOrderId !== null}
        onClose={() => {
          setSelectedOrderId(null);
          setSelectedOrderDetail(null);
          setDetailError(null);
        }}
        title={`Order Details — #${selectedOrderId}`}
      >
        {loadingDetail ? (
          <div className="py-12 flex flex-col items-center justify-center text-zinc-400 gap-2">
            <Spinner />
            <p className="text-xs">Fetching order details...</p>
          </div>
        ) : detailError ? (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            <p className="font-bold mb-1">Failed to load order details</p>
            <p>{detailError}</p>
          </div>
        ) : selectedOrderDetail ? (
          <div className="space-y-4">
            {/* Meta info */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 bg-zinc-50 rounded-xl border border-zinc-100 text-xs">
              <div>
                <span className="text-zinc-400 block">Type</span>
                <span className="font-semibold text-zinc-800 capitalize">
                  {selectedOrderDetail.order.order_type === "takeaway" ? "Takeaway" : "Dine-in"}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Waiter</span>
                <span className="font-semibold text-zinc-800">
                  {selectedOrderDetail.order.waiter_name || "Staff Waiter"}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Order Status</span>
                <div className="mt-0.5">
                  <StatusBadge status={selectedOrderDetail.order.order_status} />
                </div>
              </div>
              <div>
                <span className="text-zinc-400 block">Payment Status</span>
                <div className="mt-0.5">
                  <DbPaymentBadge status={selectedOrderDetail.order.payment_status} />
                </div>
              </div>
            </div>

            {/* Warning if preparing */}
            {selectedOrderDetail.order.order_status === "preparing" && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-800 flex items-center gap-2">
                <WarningCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Kitchen is actively preparing this order.</span>
              </div>
            )}

            {/* Ordered Items Table */}
            <div>
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                Ordered Items
              </p>
              <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                {selectedOrderDetail.items.map((item, idx) => (
                  <div key={idx} className="p-3 flex items-start justify-between bg-white text-xs">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-zinc-900">{item.quantity}x</span>
                        <span className="font-semibold text-zinc-800 text-sm">{item.item_name}</span>
                        <span className="text-zinc-400">@{fmtETB(item.unit_price)}</span>
                      </div>
                      {item.special_instructions && (
                        <p className="text-amber-800 italic mt-0.5 ml-6">
                          ↳ Instructions: {item.special_instructions}
                        </p>
                      )}
                    </div>
                    <span className="font-bold text-zinc-900 text-sm">
                      {fmtETB(item.line_total)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Notes if present */}
            {selectedOrderDetail.order.notes && (
              <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-lg text-xs">
                <span className="font-bold text-amber-900">Notes: </span>
                <span className="text-amber-800">{selectedOrderDetail.order.notes}</span>
              </div>
            )}

            {/* Financial Totals */}
            <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-100 space-y-1.5 text-xs text-zinc-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-medium text-zinc-900">{fmtETB(selectedOrderDetail.order.subtotal)}</span>
              </div>
              {selectedOrderDetail.order.tax_amount > 0 && (
                <div className="flex justify-between">
                  <span>VAT</span>
                  <span className="font-medium text-zinc-900">{fmtETB(selectedOrderDetail.order.tax_amount)}</span>
                </div>
              )}
              {selectedOrderDetail.order.service_charge > 0 && (
                <div className="flex justify-between">
                  <span>Service Charge</span>
                  <span className="font-medium text-zinc-900">{fmtETB(selectedOrderDetail.order.service_charge)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm text-zinc-900 pt-1 border-t border-zinc-200">
                <span>Calculated Total</span>
                <span className="text-amber-600">{fmtETB(selectedOrderDetail.order.total_amount)}</span>
              </div>
            </div>

            {/* Status History Timeline */}
            {selectedOrderDetail.status_history.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                  Status History Audit Trail
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {selectedOrderDetail.status_history.map((h, idx) => (
                    <div
                      key={idx}
                      className="p-2 rounded-lg bg-zinc-50 border border-zinc-200/70 text-xs flex justify-between items-center"
                    >
                      <div>
                        <span className="font-bold text-zinc-900 capitalize">{h.new_status}</span>
                        {h.notes && <p className="text-zinc-500 text-[11px] mt-0.5">{h.notes}</p>}
                      </div>
                      <span className="text-[11px] text-zinc-400">
                        {new Date(h.changed_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Bill State & Live Actions */}
            <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {/* Live Bill Request Status & Action: Matches live public.request_order_bill rules */}
                {selectedOrderDetail.bill_state.has_pending_bill_request ? (
                  <span className="text-xs text-purple-700 bg-purple-50 px-2.5 py-1 rounded-md font-medium border border-purple-200">
                    Bill Requested (Pending Cashier)
                  </span>
                ) : selectedOrderDetail.order.order_status !== "cancelled" &&
                    ["unpaid", "partially_paid"].includes(selectedOrderDetail.order.payment_status) ? (
                  <div className="flex items-center gap-2">
                    {(selectedOrderDetail.bill_state.bill_exists || selectedOrderDetail.bill_state.has_approved_bill_request) && (
                      <span className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md font-medium border border-emerald-200">
                        Bill Previously Issued
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={requestingBill}
                      onClick={() => handleRequestBillFromDetail(selectedOrderDetail.order.id)}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-100 text-purple-800 hover:bg-purple-200 transition flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <Receipt className="w-4 h-4" />
                      {requestingBill ? "Requesting Bill..." : "Request Bill"}
                    </button>
                  </div>
                ) : (selectedOrderDetail.bill_state.bill_exists || selectedOrderDetail.bill_state.has_approved_bill_request) ? (
                  <span className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md font-medium border border-emerald-200">
                    Official Bill Issued
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedOrderId(null);
                  setSelectedOrderDetail(null);
                }}
                className="px-4 py-2 rounded-lg font-bold text-zinc-700 text-xs bg-zinc-100 hover:bg-zinc-200 transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
