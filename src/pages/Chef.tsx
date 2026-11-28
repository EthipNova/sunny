import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowsClockwise, Bell, BellSlash, Check, Flame, Play, WarningCircle } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  fetchChefQueue,
  subscribeChefQueue,
  updateChefOrderStatus,
  type ChefOrder,
  type ChefOrderStatus,
} from "../services/chefService";

const columns: { label: string; statuses: ChefOrderStatus[] }[] = [
  { label: "NEW", statuses: ["placed"] },
  { label: "ACCEPTED", statuses: ["accepted"] },
  { label: "PREPARING", statuses: ["preparing"] },
  { label: "READY", statuses: ["ready"] },
];

function elapsedMinutes(createdAt: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
}

function elapsedColor(minutes: number): string {
  if (minutes < 10) return "text-green-400";
  if (minutes < 20) return "text-amber-400";
  return "text-red-400";
}

function elapsedBorder(minutes: number): string {
  if (minutes < 10) return "border-green-500/30";
  if (minutes < 20) return "border-amber-500/30";
  return "border-red-500/40";
}

function nextStatus(status: ChefOrderStatus): ChefOrderStatus | null {
  switch (status) {
    case "placed":
      return "accepted";
    case "accepted":
      return "preparing";
    case "preparing":
      return "ready";
    default:
      return null;
  }
}

function actionLabel(status: ChefOrderStatus): string {
  switch (status) {
    case "placed":
      return "ACCEPT";
    case "accepted":
      return "START PREPARING";
    case "preparing":
      return "MARK READY";
    default:
      return "";
  }
}

export default function Chef() {
  const reduce = useReducedMotion();
  const [orders, setOrders] = useState<ChefOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [, setTick] = useState(0);
  const audioContext = useRef<AudioContext | null>(null);
  const previousNewCount = useRef<number | null>(null);

  const loadQueue = useCallback(async () => {
    setError(null);
    try {
      const queue = await fetchChefQueue();
      const newCount = queue.filter((order) => order.order_status === "placed").length;
      if (previousNewCount.current !== null && newCount > previousNewCount.current) {
        toast.info("New order arrived!");
        if (!muted) {
          try {
            if (!audioContext.current) audioContext.current = new AudioContext();
            const context = audioContext.current;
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
            // Audio may be unavailable or blocked by the browser.
          }
        }
      }
      previousNewCount.current = newCount;
      setOrders(queue);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to fetch the Chef queue.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [muted]);

  useEffect(() => {
    void loadQueue();
    const unsubscribe = subscribeChefQueue(
      () => {
        void loadQueue();
      },
      (message) => setError(message)
    );
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 30000);

    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [loadQueue]);

  const handleStatusChange = async (order: ChefOrder) => {
    const targetStatus = nextStatus(order.order_status);
    if (!targetStatus) return;

    setUpdatingOrderId(order.id);
    setActionError(null);
    try {
      await updateChefOrderStatus(order.id, order.order_status, targetStatus);
      await loadQueue();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to update order status.";
      setActionError(message);
      toast.error(message);
    } finally {
      setUpdatingOrderId(null);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 -m-5 p-5 sm:-m-8 sm:p-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="font-['Archivo'] text-2xl font-bold text-white">Kitchen Display</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-50"
          >
            <ArrowsClockwise className="h-4 w-4" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => setMuted((value) => !value)}
            className="flex items-center gap-2 rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300 transition hover:bg-zinc-700"
          >
            {muted ? <BellSlash className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            {muted ? "Muted" : "Sound On"}
          </button>
        </div>
      </div>

      {actionError && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          <WarningCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          <span className="flex items-start gap-2">
            <WarningCircle className="mt-0.5 h-5 w-5 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void loadQueue()}
            className="rounded-md border border-red-700 px-3 py-1.5 font-semibold hover:bg-red-900"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-zinc-400">Loading kitchen orders...</div>
      ) : error && orders.length === 0 ? null : orders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-zinc-400">
          No active kitchen orders.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          {columns.map((column) => {
            const columnOrders = orders
              .filter((order) => column.statuses.includes(order.order_status))
              .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

            return (
              <section key={column.label} className="flex min-w-0 flex-col">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[13px] font-bold uppercase tracking-wider text-zinc-400">{column.label}</h2>
                  <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[13px] font-bold text-zinc-300">
                    {columnOrders.length}
                  </span>
                </div>
                <div className="flex-1 space-y-3">
                  <AnimatePresence>
                    {columnOrders.map((order) => (
                      <motion.article
                        key={order.id}
                        initial={reduce ? undefined : { opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduce ? undefined : { opacity: 0, scale: 0.95 }}
                        className={`rounded-xl border bg-zinc-900 p-4 ${
                          order.order_status === "ready" ? "border-green-500/50 shadow-lg shadow-green-500/10" : elapsedBorder(elapsedMinutes(order.created_at))
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="break-all text-lg font-bold text-white">{order.order_number || `Order ${order.id}`}</span>
                          <span className={`ml-2 shrink-0 font-mono text-sm ${elapsedColor(elapsedMinutes(order.created_at))}`}>
                            {elapsedMinutes(order.created_at)}m
                          </span>
                        </div>
                        <p className="mb-3 text-sm text-zinc-400">
                          {order.order_type === "takeaway"
                            ? "Takeaway"
                            : order.table_id === null
                              ? "Dine-in"
                              : `Table ref ${order.table_id}`}
                        </p>
                        <div className="mb-3 space-y-2">
                          {(order.order_items ?? []).length === 0 ? (
                            <p className="text-sm italic text-zinc-500">No items recorded for this order.</p>
                          ) : (order.order_items ?? []).map((item) => (
                            <div key={item.id} className="text-base font-medium text-white">
                              <span className="font-bold text-amber-400">{item.quantity}x</span> {item.item_name}
                              {item.special_instructions && (
                                <p className="mt-0.5 text-sm italic text-amber-300">{item.special_instructions}</p>
                              )}
                            </div>
                          ))}
                        </div>
                        {order.notes && (
                          <p className="mb-3 rounded bg-amber-900/20 px-2 py-1 text-sm italic text-amber-300">{order.notes}</p>
                        )}
                        {order.order_status === "ready" ? (
                          <div className="w-full rounded-lg bg-green-900/30 py-3 text-center text-sm font-bold text-green-400">
                            Waiting for waiter pickup
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(order)}
                            disabled={updatingOrderId === order.id}
                            className={`flex w-full items-center justify-center gap-2 rounded-lg py-3 font-bold transition disabled:cursor-wait disabled:opacity-60 ${
                              order.order_status === "placed"
                                ? "text-zinc-900 hover:opacity-90"
                                : order.order_status === "accepted"
                                  ? "bg-orange-600 text-white hover:bg-orange-500"
                                  : "bg-green-400 text-zinc-900 hover:bg-green-300"
                            }`}
                            style={order.order_status === "placed" ? { backgroundColor: "#FFC42E" } : undefined}
                          >
                            {order.order_status === "placed" ? <Check className="h-5 w-5" /> : null}
                            {order.order_status === "accepted" ? <Flame className="h-5 w-5" /> : null}
                            {order.order_status === "preparing" ? <Play className="h-5 w-5" /> : null}
                            {updatingOrderId === order.id ? "UPDATING..." : actionLabel(order.order_status)}
                          </button>
                        )}
                      </motion.article>
                    ))}
                  </AnimatePresence>
                  {columnOrders.length === 0 && (
                    <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-sm text-zinc-600">
                      No orders
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
