import { useState } from "react";
import { useStore } from "../store/store";
import { fmtETB, type Order, type PaymentMethod } from "../types";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Bank, Coins, CreditCard, Check, X } from "@phosphor-icons/react";
import { toast } from "sonner";

interface Props {
  order: Order;
  onBack: () => void;
}

export default function CashierPayment({ order, onBack }: Props) {
  const { state, dispatch } = useStore();
  const reduce = useReducedMotion();
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [received, setReceived] = useState("");
  const [reference, setReference] = useState("");
  const [receiptFile, setReceiptFile] = useState<string | null>(null);

  const currentOrder = state.orders.find((o) => o.id === order.id) || order;

  const handleCashSubmit = () => {
    const amt = parseFloat(received);
    if (isNaN(amt) || amt < currentOrder.total) {
      toast.error(`Received amount must be at least ${fmtETB(currentOrder.total)}`);
      return;
    }
    dispatch({ type: "START_PAYMENT", orderId: currentOrder.id, method: "cash", received: amt });
    toast.success(`Payment collected. Change: ${fmtETB(amt - currentOrder.total)}`);
    onBack();
  };

  const handleDigitalSubmit = () => {
    if (!reference.trim()) {
      toast.error("Please enter a transaction reference");
      return;
    }
    dispatch({
      type: "START_PAYMENT",
      orderId: currentOrder.id,
      method: method!,
      reference: reference.trim(),
      receiptDataUrl: receiptFile || undefined,
    });
    toast.success(`Payment submitted for verification`);
    onBack();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setReceiptFile(reader.result as string);
    reader.readAsDataURL(file);
  };

  return (
    <motion.div
      initial={reduce ? undefined : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="max-w-lg mx-auto"
    >
      <div className="flex items-center gap-3 mb-6">
        <button onClick={onBack} className="p-2 rounded-lg hover:bg-zinc-200 transition">
          <ArrowLeft className="w-5 h-5 text-zinc-700" />
        </button>
        <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Collect Payment</h1>
      </div>

      {/* Order Summary */}
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm mb-6">
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-zinc-900">{currentOrder.id}</span>
          <span className="text-sm text-zinc-500">Table {currentOrder.table}</span>
        </div>
        <div className="space-y-1 mb-3">
          {currentOrder.items.map((item, idx) => (
            <div key={idx} className="flex justify-between text-sm">
              <span className="text-zinc-600">{item.qty}x {item.name}</span>
              <span className="text-zinc-900">{fmtETB(item.price * item.qty)}</span>
            </div>
          ))}
        </div>
        <div className="border-t pt-2 flex justify-between font-bold text-lg">
          <span>Total Due</span>
          <span className="text-zinc-900">{fmtETB(currentOrder.total)}</span>
        </div>
      </div>

      {/* Payment Method Selection */}
      <div className="mb-6">
        <p className="text-sm font-medium text-zinc-700 mb-3">Payment Method</p>
        <div className="grid grid-cols-3 gap-3">
          {[
            { id: "cash" as PaymentMethod, label: "Cash", icon: Coins },
            { id: "telebirr" as PaymentMethod, label: "Telebirr", icon: CreditCard },
            { id: "cbe_birr" as PaymentMethod, label: "CBE Birr", icon: Bank },
          ].map((pm) => (
            <button
              key={pm.id}
              onClick={() => setMethod(pm.id)}
              className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition ${
                method === pm.id
                  ? "border-amber-400 bg-amber-50"
                  : "border-zinc-200 bg-white hover:border-zinc-300"
              }`}
            >
              <pm.icon className="w-6 h-6 text-zinc-700" />
              <span className="text-sm font-medium text-zinc-900">{pm.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Cash Form */}
      {method === "cash" && (
        <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
          <label htmlFor="cash-received" className="block text-sm font-medium text-zinc-700 mb-2">
            Amount Received (ETB)
          </label>
          <input
            id="cash-received"
            type="number"
            value={received}
            onChange={(e) => setReceived(e.target.value)}
            placeholder={String(currentOrder.total)}
            className="w-full px-4 py-3 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none text-zinc-900 text-lg font-mono"
          />
          {parseFloat(received) >= currentOrder.total && (
            <p className="mt-2 text-sm text-green-700">
              Change: <strong>{fmtETB(parseFloat(received) - currentOrder.total)}</strong>
            </p>
          )}
          <button
            onClick={handleCashSubmit}
            className="mt-4 w-full py-3 rounded-lg font-bold text-zinc-900 flex items-center justify-center gap-2 transition hover:opacity-90"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <Check className="w-4 h-4" /> Confirm Cash Payment
          </button>
        </div>
      )}

      {/* Digital Form */}
      {method && method !== "cash" && (
        <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm space-y-4">
          <div>
            <label htmlFor="tx-ref" className="block text-sm font-medium text-zinc-700 mb-1">
              Transaction Reference
            </label>
            <input
              id="tx-ref"
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. TB-123456"
              className="w-full px-4 py-3 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none text-zinc-900"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-1">Receipt Screenshot (optional)</label>
            <input
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              className="w-full text-sm text-zinc-500 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-zinc-100 file:text-zinc-700 file:text-sm file:font-medium hover:file:bg-zinc-200"
            />
            {receiptFile && (
              <div className="mt-2 flex items-center gap-2">
                <img src={receiptFile} alt="Receipt" className="h-16 w-16 object-cover rounded-lg border" />
                <button onClick={() => setReceiptFile(null)} className="text-red-500 text-sm hover:underline">
                  <X className="w-4 h-4 inline" /> Remove
                </button>
              </div>
            )}
          </div>
          <button
            onClick={handleDigitalSubmit}
            className="w-full py-3 rounded-lg font-bold text-zinc-900 flex items-center justify-center gap-2 transition hover:opacity-90"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <Check className="w-4 h-4" /> Submit for Verification
          </button>
        </div>
      )}
    </motion.div>
  );
}
