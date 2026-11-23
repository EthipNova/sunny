import { useState } from "react";
import { useStore } from "../store/store";
import { fmtETB, computeTotal, type OrderItem, type MenuCategory } from "../types";
import { motion, useReducedMotion } from "framer-motion";
import { Plus, Minus, Trash, ArrowLeft, Check } from "@phosphor-icons/react";
import { toast } from "sonner";

const CATEGORIES: MenuCategory[] = ["Burgers", "Sides", "Drinks"];

export default function WaiterForm({ onBack }: { onBack: () => void }) {
  const { state, dispatch, session } = useStore();
  const reduce = useReducedMotion();
  const [table, setTable] = useState<number | null>(null);
  const [category, setCategory] = useState<MenuCategory | "All">("All");
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [notes, setNotes] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const availableMenu = state.menu.filter((m) => m.available);
  const filteredMenu = category === "All" ? availableMenu : availableMenu.filter((m) => m.category === category);

  const addToCart = (menuItemId: string) => {
    const item = availableMenu.find((m) => m.id === menuItemId);
    if (!item) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.menuItemId === menuItemId);
      if (existing) {
        return prev.map((c) => (c.menuItemId === menuItemId ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { menuItemId: item.id, name: item.name, price: item.price, qty: 1 }];
    });
  };

  const changeQty = (menuItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.menuItemId === menuItemId ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const removeItem = (menuItemId: string) => {
    setCart((prev) => prev.filter((c) => c.menuItemId !== menuItemId));
  };

  const total = computeTotal(cart);

  const handleSubmit = () => {
    if (!table) { toast.error("Please select a table"); return; }
    if (cart.length === 0) { toast.error("Cart is empty"); return; }
    dispatch({
      type: "ADD_ORDER",
      nextNum: state.nextOrderNum,
      order: {
        table,
        waiterId: session!.staffId,
        waiterName: session!.staffName,
        items: cart,
        notes,
        total,
        status: "submitted",
      },
    });
    setSubmitted(true);
    toast.success(`Order SB-${1000 + state.nextOrderNum} submitted for table ${table}`);
  };

  if (submitted) {
    return (
      <motion.div initial={reduce ? undefined : { scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex flex-col items-center justify-center py-20">
        <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mb-4">
          <Check className="w-8 h-8 text-green-600" />
        </div>
        <h2 className="font-['Archivo'] text-xl font-bold text-zinc-900 mb-2">Order Submitted!</h2>
        <p className="text-zinc-500 mb-6">The kitchen has been notified.</p>
        <button onClick={onBack} className="px-5 py-2.5 rounded-lg font-bold text-zinc-900" style={{ backgroundColor: "#FFC42E" }}>
          Back to Dashboard
        </button>
      </motion.div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <button onClick={onBack} className="p-2 rounded-lg hover:bg-zinc-200 transition">
          <ArrowLeft className="w-5 h-5 text-zinc-700" />
        </button>
        <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">New Order</h1>
      </div>

      {/* Table Picker */}
      <div className="mb-6">
        <p className="text-sm font-medium text-zinc-700 mb-2">Select Table</p>
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((t) => (
            <button
              key={t}
              onClick={() => setTable(t)}
              className={`w-12 h-12 rounded-lg font-bold text-sm transition ${
                table === t
                  ? "bg-zinc-900 text-white"
                  : "bg-white border border-zinc-200 text-zinc-700 hover:border-amber-400"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex gap-2 mb-4 flex-wrap">
        {(["All", ...CATEGORIES] as const).map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-4 py-2 rounded-full text-sm font-medium transition ${
              category === cat
                ? "bg-zinc-900 text-white"
                : "bg-white border border-zinc-200 text-zinc-600 hover:border-zinc-400"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Menu Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 mb-6">
        {filteredMenu.map((item) => (
          <motion.button
            key={item.id}
            whileHover={reduce ? undefined : { y: -3 }}
            onClick={() => addToCart(item.id)}
            className="bg-white rounded-xl border border-zinc-200 p-3 text-left shadow-sm hover:border-amber-400 transition"
          >
            {item.imageUrl ? (
              <img src={item.imageUrl} alt={item.name} className="w-full aspect-square object-cover rounded-lg mb-2" loading="lazy" />
            ) : (
              <div className="w-full aspect-square rounded-lg mb-2 bg-zinc-100 flex items-center justify-center">
                <span className="text-2xl text-zinc-400">☕</span>
              </div>
            )}
            <p className="font-bold text-sm text-zinc-900 leading-tight">{item.name}</p>
            <p className="text-[13px] text-zinc-500 mt-0.5">{fmtETB(item.price)}</p>
          </motion.button>
        ))}
      </div>

      {/* Cart */}
      {cart.length > 0 && (
        <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm mb-4">
          <h3 className="font-bold text-zinc-900 mb-3">Order Items</h3>
          <div className="space-y-2">
            {cart.map((item) => (
              <div key={item.menuItemId} className="flex items-center justify-between py-2 border-b border-zinc-100 last:border-0">
                <div className="flex-1">
                  <p className="text-sm font-medium text-zinc-900">{item.name}</p>
                  <p className="text-[13px] text-zinc-500">{fmtETB(item.price)} each</p>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => changeQty(item.menuItemId, -1)} className="w-8 h-8 rounded-lg bg-zinc-100 flex items-center justify-center hover:bg-zinc-200">
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center font-bold text-sm">{item.qty}</span>
                  <button onClick={() => changeQty(item.menuItemId, 1)} className="w-8 h-8 rounded-lg bg-zinc-100 flex items-center justify-center hover:bg-zinc-200">
                    <Plus className="w-3 h-3" />
                  </button>
                  <button onClick={() => removeItem(item.menuItemId)} className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center hover:bg-red-100 ml-1">
                    <Trash className="w-3 h-3 text-red-500" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Notes */}
          <div className="mt-3">
            <label htmlFor="order-notes" className="text-[13px] font-medium text-zinc-600">Special Instructions</label>
            <textarea
              id="order-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none resize-none"
              rows={2}
              placeholder="e.g. No onions, extra sauce..."
            />
          </div>

          {/* Total + Submit */}
          <div className="mt-4 flex items-center justify-between">
            <div>
              <p className="text-[13px] text-zinc-500">Total</p>
              <p className="text-xl font-bold text-zinc-900">{fmtETB(total)}</p>
            </div>
            <button
              onClick={handleSubmit}
              className="px-6 py-3 rounded-lg font-bold text-zinc-900 flex items-center gap-2 transition hover:opacity-90"
              style={{ backgroundColor: "#FFC42E" }}
            >
              <Check className="w-4 h-4" /> Submit Order
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
