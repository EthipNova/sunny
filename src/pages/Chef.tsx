import { useState, useEffect, useRef, useCallback } from "react";
import { useStore } from "../store/store";
import { elapsedMins, type Order } from "../types";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import { Check, Play, Flame, Bell, BellSlash } from "@phosphor-icons/react";
import { toast } from "sonner";

function elapsedColor(mins: number): string {
  if (mins < 10) return "text-green-400";
  if (mins < 20) return "text-amber-400";
  return "text-red-400";
}

function elapsedBg(mins: number): string {
  if (mins < 10) return "border-green-500/30";
  if (mins < 20) return "border-amber-500/30";
  return "border-red-500/40";
}

export default function Chef() {
  const { state, dispatch } = useStore();
  const reduce = useReducedMotion();
  const [muted, setMuted] = useState(false);
  const [, setTick] = useState(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevOrderCount = useRef(state.orders.filter((o) => o.status === "submitted").length);

  // Live elapsed timer
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(interval);
  }, []);

  // Auto-mark received on mount
  useEffect(() => {
    state.orders
      .filter((o) => o.status === "submitted")
      .forEach((o) => dispatch({ type: "MARK_RECEIVED", orderId: o.id }));
  }, []);

  // Beep on new arrival
  const beep = useCallback(() => {
    if (muted) return;
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
      const ctx = audioCtxRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 880;
      gain.gain.value = 0.1;
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.stop(ctx.currentTime + 0.3);
    } catch { /* ignore */ }
  }, [muted]);

  useEffect(() => {
    const newSubmitted = state.orders.filter((o) => o.status === "submitted").length;
    if (newSubmitted > prevOrderCount.current) {
      beep();
      toast.info("New order received!");
    }
    prevOrderCount.current = newSubmitted;
  }, [state.orders.filter((o) => o.status === "submitted").length]);

  const columns: { label: string; statuses: string[] }[] = [
    { label: "NEW", statuses: ["submitted", "received"] },
    { label: "ACCEPTED", statuses: ["accepted"] },
    { label: "PREPARING", statuses: ["preparing"] },
    { label: "READY", statuses: ["ready"] },
  ];

  const getOrdersForCol = (statuses: string[]) =>
    state.orders.filter((o) => statuses.includes(o.status)).sort((a, b) => a.createdAt - b.createdAt);

  const accept = (orderId: string) => dispatch({ type: "SET_STATUS", orderId, status: "accepted" });
  const prepare = (orderId: string) => dispatch({ type: "SET_STATUS", orderId, status: "preparing" });
  const ready = (orderId: string) => dispatch({ type: "SET_STATUS", orderId, status: "ready" });

  return (
    <div className="min-h-screen bg-zinc-950 -m-5 sm:-m-8 p-5 sm:p-8">
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-['Archivo'] text-2xl font-bold text-white">Kitchen Display</h1>
        <button
          onClick={() => setMuted(!muted)}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 transition text-sm"
        >
          {muted ? <BellSlash className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
          {muted ? "Muted" : "Sound On"}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {columns.map((col) => {
          const orders = getOrdersForCol(col.statuses);
          return (
            <div key={col.label} className="flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-[13px] font-bold uppercase tracking-wider text-zinc-400">{col.label}</h2>
                <span className="text-[13px] bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded-full font-bold">{orders.length}</span>
              </div>
              <div className="space-y-3 flex-1">
                <AnimatePresence>
                  {orders.map((order) => (
                    <OrderCard key={order.id} order={order} reduce={!!reduce} onAccept={accept} onPrepare={prepare} onReady={ready} colLabel={col.label} />
                  ))}
                </AnimatePresence>
                {orders.length === 0 && (
                  <div className="border border-dashed border-zinc-800 rounded-xl p-6 text-center text-zinc-600 text-sm">
                    No orders
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrderCard({ order, reduce, onAccept, onPrepare, onReady, colLabel }: {
  order: Order;
  reduce: boolean;
  onAccept: (id: string) => void;
  onPrepare: (id: string) => void;
  onReady: (id: string) => void;
  colLabel: string;
}) {
  const mins = elapsedMins(order.createdAt);
  const isReady = colLabel === "READY";

  return (
    <motion.div
      initial={reduce ? undefined : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? undefined : { opacity: 0, scale: 0.95 }}
      className={`rounded-xl border bg-zinc-900 p-4 ${isReady ? "border-green-500/50 shadow-lg shadow-green-500/10" : elapsedBg(mins)}`}
    >
      <div className="flex items-center justify-between mb-2">
        <span className="font-bold text-white text-lg">{order.id}</span>
        <span className={`text-sm font-mono ${elapsedColor(mins)}`}>{mins}m</span>
      </div>
      <p className="text-zinc-400 text-sm mb-1">Table {order.table} &middot; {order.waiterName}</p>
      <div className="space-y-1 mb-3">
        {order.items.map((item, idx) => (
          <p key={idx} className="text-white text-base font-medium">
            <span className="text-amber-400 font-bold">{item.qty}x</span> {item.name}
          </p>
        ))}
      </div>
      {order.notes && (
        <p className="text-amber-300 text-sm italic mb-3 bg-amber-900/20 px-2 py-1 rounded">
          {order.notes}
        </p>
      )}

      {/* Action Buttons */}
      {colLabel === "NEW" && (
        <button
          onClick={() => onAccept(order.id)}
          className="w-full py-4 rounded-lg font-bold text-zinc-900 flex items-center justify-center gap-2 transition hover:opacity-90"
          style={{ backgroundColor: "#FFC42E" }}
        >
          <Check className="w-5 h-5" /> ACCEPT
        </button>
      )}
      {colLabel === "ACCEPTED" && (
        <button
          onClick={() => onPrepare(order.id)}
          className="w-full py-4 rounded-lg font-bold text-white bg-orange-600 flex items-center justify-center gap-2 transition hover:bg-orange-500"
        >
          <Flame className="w-5 h-5" /> START PREPARING
        </button>
      )}
      {colLabel === "PREPARING" && (
        <button
          onClick={() => onReady(order.id)}
          className="w-full py-4 rounded-lg font-bold text-zinc-900 bg-green-400 flex items-center justify-center gap-2 transition hover:bg-green-300"
        >
          <Play className="w-5 h-5" /> MARK READY
        </button>
      )}
      {isReady && (
        <div className="w-full py-3 rounded-lg font-bold text-green-400 bg-green-900/30 text-center text-sm">
          Waiting for waiter pickup
        </div>
      )}
    </motion.div>
  );
}
