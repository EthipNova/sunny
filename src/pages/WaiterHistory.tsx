import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { waiterService } from "../services/waiterService";
import type {
  OrderHistorySummary,
} from "../types/database";
import { StatusBadge, EmptyState, Spinner } from "../components/ui-bits";
import { fmtETB } from "../types";
import { useStore } from "../store/store";
import WaiterOrderDetail from "./WaiterOrderDetail";
import {
  getAddisPresetDates,
  getAddisDayBoundsUTC,
  resolveCustomDateBounds,
  calculateTotalPages,
  statusSelectToFilter,
  statusFilterToSelect,
  typeSelectToFilter,
  typeFilterToSelect,
  waiterSelectToFilter,
  waiterFilterToSelect,
  type HistoryFilterState,
} from "../utils/waiterHistoryFilters";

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
import {
  MagnifyingGlass,
  ArrowClockwise,
  Funnel,
  CaretLeft,
  CaretRight,
  User,
  Calendar,
  ForkKnife,
  Bag,
  Eye,
  Hash,
} from "@phosphor-icons/react";
import { toast } from "sonner";

export default function WaiterHistory() {
  const { session } = useStore();
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

  // Single Unified Filter State (null represents "All" / unselected)
  const [filters, setFilters] = useState<HistoryFilterState>({
    waiterName: null,
    orderType: null,
    orderStatus: null,
    datePreset: "all",
    customStartDate: "",
    customEndDate: "",
    search: "",
  });

  // Local state for debounced search input
  const [searchInput, setSearchInput] = useState("");

  // Pagination & Results
  const [page, setPage] = useState(1);
  const limit = 20;
  const [orders, setOrders] = useState<OrderHistorySummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [markingOrderIds, setMarkingOrderIds] = useState<Set<number>>(() => new Set());

  // Distinct Waiter Names for Dropdown (from past orders via get_distinct_waiter_names)
  const [waiterNames, setWaiterNames] = useState<string[]>([]);

  // Request counter to safely ignore out-of-order responses from rapid filter changes
  const requestIdRef = useRef(0);
  const markingOrderIdsRef = useRef(new Set<number>());

  // Load distinct recorded waiter names on mount
  useEffect(() => {
    async function loadNames() {
      const res = await waiterService.fetchDistinctWaiterNames();
      if (res.data) {
        setWaiterNames(res.data);
      }
    }
    loadNames();
  }, []);

  // Debounce search input by 300ms, updating filters.search and resetting page to 1
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) => {
        if (prev.search === searchInput) return prev;
        return { ...prev, search: searchInput };
      });
      setPage(1);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchInput]);

  // Compute UTC start and end bounds based on current date selection in Africa/Addis_Ababa
  const dateBounds = useMemo(() => {
    if (filters.datePreset === "all") {
      return { isValid: true, errorMessage: null, startUTC: null, endUTC: null };
    }
    const presets = getAddisPresetDates();
    if (filters.datePreset === "today") {
      const bounds = getAddisDayBoundsUTC(presets.today);
      return { isValid: true, errorMessage: null, startUTC: bounds.startUTC, endUTC: bounds.endUTC };
    }
    if (filters.datePreset === "yesterday") {
      const bounds = getAddisDayBoundsUTC(presets.yesterday);
      return { isValid: true, errorMessage: null, startUTC: bounds.startUTC, endUTC: bounds.endUTC };
    }
    if (filters.datePreset === "last7") {
      const startBounds = getAddisDayBoundsUTC(presets.last7Start);
      const endBounds = getAddisDayBoundsUTC(presets.today);
      return { isValid: true, errorMessage: null, startUTC: startBounds.startUTC, endUTC: endBounds.endUTC };
    }
    if (filters.datePreset === "custom") {
      return resolveCustomDateBounds(filters.customStartDate, filters.customEndDate);
    }
    return { isValid: true, errorMessage: null, startUTC: null, endUTC: null };
  }, [filters.datePreset, filters.customStartDate, filters.customEndDate]);

  // Fetch paginated history from RPC with server-side filters
  const fetchOrders = useCallback(async (silent = false) => {
    // If custom date range is invalid (from > to), do NOT call RPC and bump request counter to invalidate any pending in-flight response
    if (!dateBounds.isValid) {
      requestIdRef.current++;
      setOrders([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }

    const currentReqId = ++requestIdRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
    }

    const offset = (page - 1) * limit;

    const res = await waiterService.fetchOrderHistoryPage({
      waiterName: filters.waiterName,
      orderType: filters.orderType,
      orderStatus: filters.orderStatus,
      startTime: dateBounds.startUTC,
      endTime: dateBounds.endUTC,
      search: filters.search.trim() || null,
      limit,
      offset,
    });

    // Ignore response if a newer fetch request was dispatched
    if (currentReqId !== requestIdRef.current) {
      return;
    }

    if (!silent) setLoading(false);

    if (res.error) {
      setErrorMsg(res.error.message);
      if (!silent) toast.error(`History query failed: ${res.error.message}`);
    } else if (res.data) {
      setErrorMsg(null);
      setOrders(res.data.orders);
      setTotalCount(res.data.total_count);
    }
  }, [
    page,
    limit,
    filters.waiterName,
    filters.orderType,
    filters.orderStatus,
    filters.search,
    dateBounds,
  ]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    const waiterId = session?.role === "waiter" ? session.staffId : undefined;
    if (!waiterId) return;

    const refreshSilently = () => {
      if (document.visibilityState === "visible") void fetchOrders(true);
    };
    const unsubscribe = waiterService.subscribeToWaiterUpdates(
      waiterId,
      refreshSilently,
      () => undefined
    );

    let timer: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const startPolling = () => {
      if (!timer) timer = setInterval(refreshSilently, 15000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshSilently();
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === "visible") startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      unsubscribe();
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fetchOrders, session?.role, session?.staffId]);

  const handleMarkOrderReady = async (order: OrderHistorySummary) => {
    if (markingOrderIdsRef.current.has(order.id)) return;
    markingOrderIdsRef.current.add(order.id);
    setMarkingOrderIds((current) => new Set(current).add(order.id));

    try {
      const result = await waiterService.markOrderReady(order.id);
      if (result.error) {
        const code = result.error.code ? ` [${result.error.code}]` : "";
        toast.error(`Could not mark ${order.order_number} as ready${code}: ${result.error.message}`);
        if (result.refreshRequired) await fetchOrders(true);
        return;
      }
      if (!result.data) return;

      const nextStatus = result.data.order.order_status;
      const leavesCurrentFilter =
        filters.orderStatus !== null && filters.orderStatus !== nextStatus;
      if (leavesCurrentFilter) {
        setOrders((current) => current.filter((item) => item.id !== order.id));
        setTotalCount((current) => Math.max(0, current - 1));
      } else {
        setOrders((current) =>
          current.map((item) =>
            item.id === order.id ? { ...item, order_status: nextStatus } : item
          )
        );
      }

      if (!result.data.alreadyReady) {
        toast.success(`${order.order_number} marked ready.`);
      }
      if (result.historyWarning) {
        const code = result.historyWarning.code ? ` [${result.historyWarning.code}]` : "";
        toast.warning(`Status history was not recorded${code}: ${result.historyWarning.message}`);
      }
      void fetchOrders(true);
    } finally {
      markingOrderIdsRef.current.delete(order.id);
      setMarkingOrderIds((current) => {
        const next = new Set(current);
        next.delete(order.id);
        return next;
      });
    }
  };

  const totalPages = calculateTotalPages(totalCount, limit);

  // Clamp current page if total_count drops below current page offset
  useEffect(() => {
    if (totalCount > 0 && page > totalPages) {
      setPage(totalPages);
    }
  }, [totalCount, totalPages, page]);

  const handleClearFilters = () => {
    setFilters({
      waiterName: null,
      orderType: null,
      orderStatus: null,
      datePreset: "all",
      customStartDate: "",
      customEndDate: "",
      search: "",
    });
    setSearchInput("");
    setPage(1);
  };

  const hasActiveFilters =
    filters.waiterName !== null ||
    filters.orderType !== null ||
    filters.orderStatus !== null ||
    filters.datePreset !== "all" ||
    filters.customStartDate !== "" ||
    filters.customEndDate !== "" ||
    searchInput.trim() !== "";

  // If viewing details of a single order, render detail view
  if (selectedOrderId !== null) {
    return (
      <WaiterOrderDetail
        orderId={selectedOrderId}
        onBack={() => setSelectedOrderId(null)}
        onOrderUpdated={fetchOrders}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Title & Metrics */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-200">
        <div>
          <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">
            Order History
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Real-time database records and server attribution for waiter orders
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchOrders()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 transition cursor-pointer shadow-xs"
            title="Refresh order history"
          >
            <ArrowClockwise className={`w-3.5 h-3.5 text-zinc-500 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-xs space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-800">
            <Funnel className="w-4 h-4 text-amber-500" />
            <span>Filter Orders</span>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-xs font-semibold text-amber-600 hover:text-amber-700 cursor-pointer"
            >
              Clear Filters
            </button>
          )}
        </div>

        {/* Filter Inputs Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* 1. Waiter Name Filter */}
          <div>
            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1">
              Waiter Attribution
            </label>
            <select
              value={waiterFilterToSelect(filters.waiterName)}
              onChange={(e) => {
                setFilters((prev) => ({
                  ...prev,
                  waiterName: waiterSelectToFilter(e.target.value),
                }));
                setPage(1);
              }}
              className="w-full py-2 px-2.5 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-800 bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
            >
              <option value="all">All Waiters</option>
              {waiterNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              <option value="Not recorded">Not recorded (older orders)</option>
            </select>
          </div>

          {/* 2. Order Status Filter (All Orders / Preparing / Ready) */}
          <div>
            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1">
              Order Status
            </label>
            <select
              value={statusFilterToSelect(filters.orderStatus)}
              onChange={(e) => {
                setFilters((prev) => ({
                  ...prev,
                  orderStatus: statusSelectToFilter(e.target.value),
                }));
                setPage(1);
              }}
              className="w-full py-2 px-2.5 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-800 bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
            >
              <option value="all">All Orders</option>
              <option value="preparing">Preparing</option>
              <option value="ready">Ready</option>
            </select>
          </div>

          {/* 3. Order Type Filter (All Types / Dine-in / Takeaway) */}
          <div>
            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1">
              Order Type
            </label>
            <select
              value={typeFilterToSelect(filters.orderType)}
              onChange={(e) => {
                setFilters((prev) => ({
                  ...prev,
                  orderType: typeSelectToFilter(e.target.value),
                }));
                setPage(1);
              }}
              className="w-full py-2 px-2.5 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-800 bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
            >
              <option value="all">All Types</option>
              <option value="dine_in">Dine-in</option>
              <option value="takeaway">Takeaway</option>
            </select>
          </div>

          {/* 4. Order Number Search */}
          <div>
            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1">
              Order Search
            </label>
            <div className="relative">
              <MagnifyingGlass className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-zinc-400" />
              <input
                type="text"
                placeholder="Search SB-XXXX..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
              />
            </div>
          </div>
        </div>

        {/* Date Presets Row */}
        <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-zinc-400" /> Date (EAT):
          </span>
          {(["all", "today", "yesterday", "last7", "custom"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setFilters((prev) => ({ ...prev, datePreset: preset }));
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer capitalize ${
                filters.datePreset === preset
                  ? "bg-zinc-900 text-white"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
              }`}
            >
              {preset === "all"
                ? "All time"
                : preset === "today"
                ? "Today"
                : preset === "yesterday"
                ? "Yesterday"
                : preset === "last7"
                ? "Last 7 Days"
                : "Custom Range"}
            </button>
          ))}

          {filters.datePreset === "custom" && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 ml-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={filters.customStartDate}
                  onChange={(e) => {
                    setFilters((prev) => ({ ...prev, customStartDate: e.target.value }));
                    setPage(1);
                  }}
                  className="py-1 px-2 rounded border border-zinc-200 text-xs bg-white text-zinc-800"
                  aria-label="Custom Start Date"
                />
                <span className="text-zinc-400 text-xs">to</span>
                <input
                  type="date"
                  value={filters.customEndDate}
                  onChange={(e) => {
                    setFilters((prev) => ({ ...prev, customEndDate: e.target.value }));
                    setPage(1);
                  }}
                  className="py-1 px-2 rounded border border-zinc-200 text-xs bg-white text-zinc-800"
                  aria-label="Custom End Date"
                />
              </div>
              {!dateBounds.isValid && (
                <span className="text-red-600 font-semibold text-xs ml-1">
                  {dateBounds.errorMessage}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Orders List / Table */}
      {errorMsg ? (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex flex-col sm:flex-row items-center justify-between gap-3">
          <EmptyState message={`Failed to load orders: ${errorMsg}`} />
          <button
            type="button"
            onClick={() => fetchOrders()}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold transition cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="py-20 flex flex-col items-center justify-center text-zinc-400 gap-3 bg-white rounded-xl border border-zinc-200">
          <Spinner />
          <p className="text-xs">Fetching order history...</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-12 text-center space-y-3">
          <EmptyState message="No matching orders found for the selected filters." />
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer shadow-xs"
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-zinc-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Order #</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4">Waiter Name</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4">Total</th>
                  <th className="py-3 px-4">Date / Time (EAT)</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {orders.map((o) => {
                  const oDate = new Date(o.created_at);
                  const formattedDateTime = oDate.toLocaleString("en-US", {
                    timeZone: "Africa/Addis_Ababa",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  });

                  return (
                    <tr
                      key={o.id}
                      className="hover:bg-zinc-50/80 transition cursor-pointer"
                      onClick={() => setSelectedOrderId(o.id)}
                    >
                      <td className="py-3 px-4 font-bold text-zinc-900 flex items-center gap-1.5">
                        <Hash className="w-3 h-3 text-zinc-400" />
                        <span>{o.order_number}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 font-medium text-zinc-700 capitalize">
                          {o.order_type === "dine_in" ? (
                            <>
                              <ForkKnife className="w-3 h-3 text-zinc-400" /> Dine-in
                            </>
                          ) : (
                            <>
                              <Bag className="w-3 h-3 text-zinc-400" /> Takeaway
                            </>
                          )}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={o.order_status} />
                      </td>
                      <td className="py-3 px-4">
                        <DbPaymentBadge status={o.payment_status} />
                      </td>
                      <td className="py-3 px-4 font-medium text-zinc-800">
                        {o.waiter_name ? (
                          <span className="flex items-center gap-1">
                            <User className="w-3 h-3 text-zinc-400" />
                            <span>{o.waiter_name}</span>
                          </span>
                        ) : (
                          <span className="text-zinc-400 italic font-normal">Not recorded</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-semibold text-zinc-700">
                        {o.item_count} item{o.item_count !== 1 ? "s" : ""}
                      </td>
                      <td className="py-3 px-4 font-bold text-amber-600">
                        {fmtETB(o.total_amount)}
                      </td>
                      <td className="py-3 px-4 text-zinc-500 font-mono text-[11px]">
                        {formattedDateTime}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {session?.role === "waiter" &&
                            ["placed", "accepted", "preparing"].includes(o.order_status) && (
                              <button
                                type="button"
                                disabled={markingOrderIds.has(o.id)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleMarkOrderReady(o);
                                }}
                                className="px-2 py-1 rounded-md bg-emerald-100 text-emerald-800 hover:bg-emerald-200 disabled:opacity-50 disabled:cursor-not-allowed font-semibold transition cursor-pointer"
                                aria-label={`Mark ${o.order_number} as Ready`}
                              >
                                {markingOrderIds.has(o.id) ? "Marking..." : "Mark as Ready"}
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedOrderId(o.id);
                            }}
                            className="p-1.5 rounded-md hover:bg-zinc-200 text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
                            title="View order details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <div className="p-3 bg-zinc-50 border-t border-zinc-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-600">
            <div>
              Showing <span className="font-semibold text-zinc-900">{orders.length}</span> of{" "}
              <span className="font-semibold text-zinc-900">{totalCount}</span> total orders
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium text-zinc-700 flex items-center gap-1 cursor-pointer"
              >
                <CaretLeft className="w-3.5 h-3.5" /> Previous
              </button>
              <span className="px-2 font-semibold text-zinc-800">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium text-zinc-700 flex items-center gap-1 cursor-pointer"
              >
                Next <CaretRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
