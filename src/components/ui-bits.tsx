import { type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { OrderStatus, PaymentStatus, BillStatus } from "../types";
import { CircleNotch, Warning } from "@phosphor-icons/react";

// ─── Status Badge ───
const STATUS_COLORS: Record<OrderStatus, string> = {
  placed: "bg-blue-100 text-blue-800",
  submitted: "bg-blue-100 text-blue-800",
  received: "bg-sky-100 text-sky-800",
  accepted: "bg-indigo-100 text-indigo-800",
  preparing: "bg-amber-100 text-amber-800",
  ready: "bg-green-100 text-green-800",
  served: "bg-emerald-100 text-emerald-800",
  completed: "bg-zinc-200 text-zinc-800",
  cancelled: "bg-red-100 text-red-800",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[13px] font-semibold capitalize ${STATUS_COLORS[status]}`}>
      {status}
    </span>
  );
}

// ─── Payment Badge ───
const PAY_COLORS: Record<PaymentStatus, string> = {
  pending: "bg-zinc-200 text-zinc-700",
  awaiting_verification: "bg-amber-100 text-amber-800",
  verified: "bg-blue-100 text-blue-800",
  rejected: "bg-red-100 text-red-700",
  paid: "bg-green-100 text-green-800",
};

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[13px] font-semibold ${PAY_COLORS[status]}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

// ─── Bill Badge ───
const BILL_COLORS: Record<BillStatus, string> = {
  none: "bg-zinc-100 text-zinc-500",
  requested: "bg-amber-100 text-amber-800",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-700",
};

export function BillBadge({ status }: { status: BillStatus }) {
  if (status === "none") return null;
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[13px] font-semibold capitalize ${BILL_COLORS[status]}`}>
      Bill {status}
    </span>
  );
}

// ─── Metric Card ───
export function MetricCard({
  label,
  value,
  accent,
  sub,
  icon,
}: {
  label: string;
  value: ReactNode;
  accent?: string;
  sub?: ReactNode;
  icon?: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      whileHover={reduce ? undefined : { y: -4 }}
      className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm"
    >
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-zinc-500 uppercase tracking-wide">{label}</p>
        {icon}
      </div>
      <p className={`mt-1 text-2xl font-bold ${accent || "text-zinc-900"}`}>{value}</p>
      {sub && <p className="text-xs text-zinc-400 mt-0.5">{sub}</p>}
    </motion.div>
  );
}

// ─── Empty State ───
export function EmptyState({
  icon,
  message,
  title,
  description,
}: {
  icon?: ReactNode;
  message?: string;
  title?: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-zinc-400">
      {icon || <Warning className="w-8 h-8 mb-2" />}
      <p className="text-sm font-semibold text-zinc-700">{title || message}</p>
      {description && <p className="text-xs text-zinc-400 mt-1 max-w-sm text-center">{description}</p>}
    </div>
  );
}

// ─── Section Title ───
export function SectionTitle({
  children,
  action,
  title,
  badge,
}: {
  children?: ReactNode;
  action?: ReactNode;
  title?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between mb-4">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-bold text-zinc-900 font-['Archivo']">{title || children}</h2>
        {badge && (
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">
            {badge}
          </span>
        )}
      </div>
      {action}
    </div>
  );
}

// ─── Modal (native dialog) ───
export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <dialog
      open={open}
      onClose={onClose}
      className="fixed inset-0 z-50 m-auto w-full max-w-lg h-fit rounded-xl border border-zinc-200 bg-white p-0 shadow-xl backdrop:bg-black/40"
    >
      <div className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-zinc-900 font-['Archivo']">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-zinc-100 text-zinc-500">
            <CircleNotch className="w-4 h-4 hidden" />
            <span className="text-xl leading-none">&times;</span>
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

// ─── Loading Spinner ───
export function Spinner({ className }: { className?: string } = {}) {
  return <CircleNotch className={className || "w-5 h-5 animate-spin text-zinc-400"} />;
}
