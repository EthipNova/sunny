import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsClockwise,
  Bell,
  BellSlash,
  CaretLeft,
  CaretRight,
  WarningCircle,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  fetchChefQueue,
  subscribeChefQueue,
  type ChefLiveOrder,
  type ChefRealtimeState,
} from "../services/chefService";
import {
  CHEF_LIVE_PAGE_SIZE,
  elapsedMinutes,
  findNewlyPlacedOrderIds,
  formatChefLocation,
  formatElapsedTime,
  formatLiveStatusBadge,
  formatLocalTime12h,
  paginateLiveOrders,
} from "../utils/chefDisplay";
import ChefTicketCard from "./ChefTicketCard";

export default function Chef() {
  const [orders, setOrders] = useState<ChefLiveOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [itemsLoaded, setItemsLoaded] = useState(true);
  const [tablesLoaded, setTablesLoaded] = useState(true);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const [realtimeState, setRealtimeState] = useState<ChefRealtimeState>("connecting");
  const [realtimeMessage, setRealtimeMessage] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [page, setPage] = useState(0);
  const [, setTick] = useState(0);

  const audioContextRef = useRef<AudioContext | null>(null);
  const previousPlacedIdsRef = useRef<Set<number> | null>(null);
  const reqIdRef = useRef(0);

  const playNewOrderSound = useCallback(() => {
    if (muted) return;
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContext();
      }
      const context = audioContextRef.current;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.frequency.value = 880;
      gain.gain.value = 0.1;
      oscillator.start();
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.3);
      oscillator.stop(context.currentTime + 0.3);
    } catch {
      // Audio playback may be unavailable before user interaction.
    }
  }, [muted]);

  const loadQueue = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setError(null);

    try {
      const result = await fetchChefQueue();
      if (reqId !== reqIdRef.current) return;

      const newlyPlacedIds = findNewlyPlacedOrderIds(
        previousPlacedIdsRef.current,
        result.orders
      );
      if (newlyPlacedIds.length > 0) {
        toast.info(
          newlyPlacedIds.length === 1
            ? "New order arrived!"
            : `${newlyPlacedIds.length} new orders arrived!`
        );
        playNewOrderSound();
      }

      const nextPlacedSet = new Set<number>();
      for (const order of result.orders) {
        if (order.order_status === "placed") {
          nextPlacedSet.add(order.id);
        }
      }
      previousPlacedIdsRef.current = nextPlacedSet;

      const nextWarnings: string[] = [];
      if (result.itemsError) nextWarnings.push(result.itemsError);
      if (result.tablesError) nextWarnings.push(result.tablesError);

      setOrders(result.orders);
      setItemsLoaded(result.itemsLoaded);
      setTablesLoaded(result.tablesLoaded);
      setWarnings(nextWarnings);
      setLastFetchedAt(result.fetchedAt);
    } catch (err: unknown) {
      if (reqId !== reqIdRef.current) return;
      const message =
        err instanceof Error ? err.message : "Failed to fetch live kitchen orders.";
      setError(message);
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false);
      }
    }
  }, [playNewOrderSound]);

  useEffect(() => {
    void loadQueue();

    const unsubscribe = subscribeChefQueue(
      () => {
        void loadQueue();
      },
      (state, message) => {
        setRealtimeState(state);
        setRealtimeMessage(message ?? null);
      }
    );

    const elapsedTimer = window.setInterval(() => setTick((t) => t + 1), 30000);

    return () => {
      unsubscribe();
      window.clearInterval(elapsedTimer);
    };
  }, [loadQueue]);

  useEffect(() => {
    if (realtimeState === "subscribed") return;
    const pollTimer = window.setInterval(() => {
      void loadQueue();
    }, 15000);
    return () => window.clearInterval(pollTimer);
  }, [realtimeState, loadQueue]);

  const {
    items: visibleOrders,
    page: currentPage,
    totalPages,
    otherPagesCount,
  } = paginateLiveOrders(orders, page, CHEF_LIVE_PAGE_SIZE);

  return (
    <div className="min-h-screen bg-zinc-950 -m-5 p-4 sm:-m-8 sm:p-4 text-zinc-100 xl:h-screen xl:overflow-hidden xl:flex xl:flex-col">
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-['Archivo'] text-xl font-bold text-white">
              Current Orders
            </h1>
            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              READ-ONLY DISPLAY
            </span>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
              {orders.length} active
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
          {lastFetchedAt !== null && (
            <p className="mt-0.5 text-xs text-zinc-400">
              Fetched {orders.length} orders - {orders.length} active - last update{" "}
              {formatLocalTime12h(lastFetchedAt)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadQueue();
            }}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50 cursor-pointer"
          >
            <ArrowsClockwise className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setMuted((value) => !value)}
            className="flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
          >
            {muted ? <BellSlash className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            <span>{muted ? "Muted" : "Sound On"}</span>
          </button>
        </div>
      </div>

      {/* Partial Lookup Warnings (non-blocking) */}
      {warnings.length > 0 && (
        <div
          role="status"
          className="mb-2.5 shrink-0 space-y-0.5 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
        >
          {warnings.map((warning) => (
            <p key={warning} className="flex items-center gap-1.5">
              <WarningCircle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      )}

      {/* Primary Error State */}
      {error && (
        <div
          role="alert"
          className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200"
        >
          <span className="flex items-start gap-2">
            <WarningCircle className="mt-0.5 h-5 w-5 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadQueue();
            }}
            className="rounded-md border border-red-700 px-3 py-1.5 text-xs font-semibold hover:bg-red-900 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Content */}
      {loading && orders.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12 text-zinc-400">
          Loading current orders...
        </div>
      ) : error && orders.length === 0 ? null : orders.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-zinc-800 p-10 text-center text-zinc-400">
          No active orders right now.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 xl:grid-rows-5 xl:flex-1 xl:min-h-0">
            {visibleOrders.map((order) => {
              const minutes = elapsedMinutes(order.created_at);
              const isLate = minutes > 20;

              return (
                <ChefTicketCard
                  key={order.id}
                  orderNumber={order.order_number || `Order #${order.id}`}
                  badgeText={formatLiveStatusBadge(order.order_status)}
                  badgeVariant="live"
                  locationText={formatChefLocation(
                    order.order_type,
                    order.table_id,
                    order.table_number,
                    tablesLoaded
                  )}
                  timeText={formatLocalTime12h(order.created_at)}
                  elapsedText={formatElapsedTime(minutes)}
                  isLate={isLate}
                  items={order.order_items}
                  itemsLoaded={itemsLoaded}
                  orderNote={order.notes}
                  className="h-[192px] xl:h-full xl:min-h-0"
                />
              );
            })}
          </div>

          {orders.length > CHEF_LIVE_PAGE_SIZE && (
            <div className="mt-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs text-zinc-300">
              <span>
                Showing <strong className="text-white">{visibleOrders.length}</strong> of{" "}
                <strong className="text-white">{orders.length}</strong> active orders (
                <strong className="text-amber-300">{otherPagesCount}</strong> on other pages)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 font-semibold text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <CaretLeft className="h-3.5 w-3.5" />
                  <span>Previous</span>
                </button>
                <span className="font-mono text-zinc-400">
                  Page <strong className="text-white">{currentPage + 1}</strong> of{" "}
                  <strong className="text-white">{totalPages}</strong>
                </span>
                <button
                  type="button"
                  disabled={currentPage + 1 >= totalPages}
                  onClick={() =>
                    setPage((p) => (p + 1 < totalPages ? p + 1 : p))
                  }
                  className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 font-semibold text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <span>Next</span>
                  <CaretRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
