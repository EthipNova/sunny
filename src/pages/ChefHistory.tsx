import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  fetchChefOrderHistoryPage,
  subscribeChefHistory,
  type ChefHistoryPageResult,
  type ChefHistoryRange,
  type ChefRealtimeState,
} from "../services/chefService";
import {
  CHEF_HISTORY_PAGE_SIZE,
  CHEF_RPC_MISSING_MESSAGE,
  computeTotalPages,
  formatChefLocation,
  formatHistoryStatusLabel,
  formatLocalDateTime12h,
  formatLocalTime12h,
} from "../utils/chefDisplay";
import ChefTicketCard from "./ChefTicketCard";

const HISTORY_RANGES: { value: ChefHistoryRange; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "all", label: "All history" },
];

export default function ChefHistory() {
  const [range, setRange] = useState<ChefHistoryRange>("all");
  const [page, setPage] = useState(0);
  const [historyData, setHistoryData] = useState<ChefHistoryPageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] = useState<ChefRealtimeState>("connecting");
  const [realtimeMessage, setRealtimeMessage] = useState<string | null>(null);
  const [newOrdersAvailable, setNewOrdersAvailable] = useState(false);

  const reqIdRef = useRef(0);
  const pageRef = useRef(page);
  pageRef.current = page;
  const latestHistorySnapshotRef = useRef<string | null>(null);

  const loadHistory = useCallback(async (silent = false) => {
    const reqId = ++reqIdRef.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    try {
      const result = await fetchChefOrderHistoryPage({
        range,
        page,
        pageSize: CHEF_HISTORY_PAGE_SIZE,
      });
      if (reqId !== reqIdRef.current) return;
      setHistoryData(result);
      setError(null);
      setNewOrdersAvailable(false);
      if (page === 0) {
        latestHistorySnapshotRef.current = `${result.total_count}:${result.orders
          .map((order) => `${order.id}:${order.order_status}`)
          .join(",")}`;
      }
    } catch (err: unknown) {
      if (reqId !== reqIdRef.current) return;
      const message =
        err instanceof Error ? err.message : "Failed to fetch chef order history.";
      setError(message);
    } finally {
      if (!silent && reqId === reqIdRef.current) {
        setLoading(false);
      }
    }
  }, [range, page]);

  const loadHistoryRef = useRef(loadHistory);
  loadHistoryRef.current = loadHistory;

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const unsubscribe = subscribeChefHistory(
      () => {
        if (pageRef.current === 0) {
          void loadHistoryRef.current(true);
        } else {
          setNewOrdersAvailable(true);
        }
      },
      (state, message) => {
        setRealtimeState(state);
        setRealtimeMessage(message ?? null);
      }
    );

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (realtimeState === "subscribed") return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const pollHistory = async () => {
      if (document.visibilityState !== "visible") return;
      if (pageRef.current === 0) {
        await loadHistoryRef.current(true);
        return;
      }

      try {
        const latest = await fetchChefOrderHistoryPage({
          range,
          page: 0,
          pageSize: CHEF_HISTORY_PAGE_SIZE,
        });
        const snapshot = `${latest.total_count}:${latest.orders
          .map((order) => `${order.id}:${order.order_status}`)
          .join(",")}`;
        if (
          latestHistorySnapshotRef.current !== null &&
          snapshot !== latestHistorySnapshotRef.current
        ) {
          setNewOrdersAvailable(true);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to fetch chef order history.");
      }
    };
    const startPolling = () => {
      if (!timer) timer = setInterval(() => void pollHistory(), 15000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void pollHistory();
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === "visible") startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [range, realtimeState]);

  const handleRangeChange = (nextRange: ChefHistoryRange) => {
    setRange(nextRange);
    setPage(0);
    setNewOrdersAvailable(false);
  };

  const warnings: string[] = [];
  if (historyData?.itemsError) warnings.push(historyData.itemsError);
  if (historyData?.tablesError) warnings.push(historyData.tablesError);

  const totalCount = historyData?.total_count ?? 0;
  const totalPages = computeTotalPages(totalCount, CHEF_HISTORY_PAGE_SIZE);

  return (
    <div className="min-h-screen bg-zinc-950 -m-5 p-4 sm:-m-8 sm:p-5 text-zinc-100">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-['Archivo'] text-xl font-bold text-white">
              Order History
            </h1>
            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              READ-ONLY DISPLAY
            </span>
            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px] font-bold text-zinc-200">
              {totalCount} total
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                realtimeState === "subscribed"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : realtimeState === "connecting"
                    ? "border-zinc-700 bg-zinc-900 text-zinc-300"
                    : "border-amber-500/40 bg-amber-500/15 text-amber-300"
              }`}
              title={realtimeMessage ?? undefined}
            >
              {realtimeState === "subscribed"
                ? "Realtime Connected"
                : realtimeState === "connecting"
                  ? "Connecting..."
                  : "Auto-Refresh (15s)"}
            </span>
          </div>
          {historyData && !historyData.rpcMissing && (
            <p className="mt-0.5 text-xs text-zinc-400">
              Fetched {historyData.orders.length} orders - {totalCount} total - last update{" "}
              {formatLocalTime12h(historyData.fetchedAt)}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadHistory()}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50 cursor-pointer"
        >
          <ArrowsClockwise className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Range:
          </span>
          {HISTORY_RANGES.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => handleRangeChange(item.value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                range === item.value
                  ? "bg-amber-400 text-zinc-950"
                  : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="text-xs text-zinc-400">
          Page size: <strong className="text-white">{CHEF_HISTORY_PAGE_SIZE}</strong>
        </div>
      </div>

      {/* New orders banner when viewing page > 1 */}
      {newOrdersAvailable && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-semibold text-amber-200"
        >
          <span>New orders available - Refresh</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950 hover:bg-amber-300 cursor-pointer"
          >
            Refresh
          </button>
        </div>
      )}

      {/* Missing RPC Banner */}
      {historyData?.rpcMissing && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-700/60 bg-amber-950/50 p-4 text-sm text-amber-200"
        >
          <span className="flex items-center gap-2 font-semibold">
            <WarningCircle className="h-5 w-5 shrink-0 text-amber-400" />
            {historyData.rpcMissingMessage || CHEF_RPC_MISSING_MESSAGE}
          </span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="rounded-lg border border-amber-600/60 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-900/40 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Non-blocking partial lookup warnings */}
      {warnings.length > 0 && (
        <div
          role="status"
          className="mb-4 space-y-0.5 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
        >
          {warnings.map((warning) => (
            <p key={warning} className="flex items-center gap-1.5">
              <WarningCircle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200"
        >
          <span className="flex items-start gap-2">
            <WarningCircle className="mt-0.5 h-5 w-5 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="rounded-md border border-red-700 px-3 py-1.5 text-xs font-semibold hover:bg-red-900 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Body */}
      {loading && !historyData ? (
        <div className="py-12 text-center text-zinc-400">
          Loading order history...
        </div>
      ) : historyData?.rpcMissing || error ? null : !historyData ||
        historyData.orders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-zinc-400">
          No orders in this period
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {historyData.orders.map((order) => (
              <ChefTicketCard
                key={order.id}
                orderNumber={order.order_number || `Order #${order.id}`}
                badgeText={formatHistoryStatusLabel(order.order_status)}
                badgeVariant="neutral"
                locationText={formatChefLocation(
                  order.order_type,
                  order.table_id,
                  order.table_number,
                  historyData.tablesLoaded
                )}
                timeText={formatLocalDateTime12h(
                  order.completion_at ?? order.updated_at ?? order.created_at
                )}
                items={order.order_items}
                itemsLoaded={historyData.itemsLoaded}
                orderNote={order.notes}
                className="h-[192px]"
              />
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-300">
            <div>
              Showing <strong className="text-white">{historyData.orders.length}</strong>{" "}
              of <strong className="text-white">{totalCount}</strong> orders
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 0 || loading}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 font-semibold text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <CaretLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </button>
              <span className="px-2 font-mono text-zinc-400">
                Page <strong className="text-white">{page + 1}</strong> of{" "}
                <strong className="text-white">{totalPages}</strong>
              </span>
              <button
                type="button"
                disabled={page + 1 >= totalPages || loading}
                onClick={() => setPage((p) => (p + 1 < totalPages ? p + 1 : p))}
                className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 font-semibold text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <span>Next</span>
                <CaretRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
