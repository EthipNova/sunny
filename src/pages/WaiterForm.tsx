import { useState, useEffect } from "react";
import { useStore } from "../store/store";
import { fmtETB } from "../types";
import type { OrderType, MenuCategoryDb, MenuItemDb, RestaurantTableDb } from "../types/database";
import { waiterService, type ActiveWaiterSummary } from "../services/waiterService";
import { motion, useReducedMotion } from "framer-motion";
import {
  Plus,
  Minus,
  Trash,
  ArrowLeft,
  Check,
  MagnifyingGlass,
  ForkKnife,
  Bag,
  ChatText,
  SpinnerGap,
  User,
  Users,
} from "@phosphor-icons/react";
import { toast } from "sonner";

interface CartLineItem {
  menuItemId: number;
  name: string;
  price: number;
  quantity: number;
  specialInstructions?: string;
}

export default function WaiterForm({ onBack }: { onBack: () => void }) {
  const { state, dispatch, session } = useStore();
  const reduce = useReducedMotion();

  // Order configuration
  const [orderType, setOrderType] = useState<OrderType>("dine_in");
  const [selectedTable, setSelectedTable] = useState<RestaurantTableDb | null>(null);
  const [selectedWaiterId, setSelectedWaiterId] = useState<string>("");
  const [cart, setCart] = useState<CartLineItem[]>([]);
  const [overallNotes, setOverallNotes] = useState("");
  const [activeInstructionsId, setActiveInstructionsId] = useState<number | null>(null);

  // Database records
  const [tables, setTables] = useState<RestaurantTableDb[]>([]);
  const [waiters, setWaiters] = useState<ActiveWaiterSummary[]>([]);
  const [categories, setCategories] = useState<MenuCategoryDb[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemDb[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | "All">("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [taxRate, setTaxRate] = useState(0);
  const [serviceChargeRate, setServiceChargeRate] = useState(0);

  // Status & Async States
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [loadingWaiters, setLoadingWaiters] = useState(true);
  const [loadingTables, setLoadingTables] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedOrderNumber, setSubmittedOrderNumber] = useState<string | null>(null);

  // Load menu, categories, active waiters, tables, and restaurant settings on mount
  useEffect(() => {
    let mounted = true;
    async function loadData() {
      setLoadingMenu(true);
      setLoadingWaiters(true);
      setLoadingTables(true);
      setDbError(null);

      const [catsRes, itemsRes, waitersRes, tablesRes, settingsRes] = await Promise.all([
        waiterService.fetchCategories(),
        waiterService.fetchMenuItems(),
        waiterService.fetchActiveWaiters(),
        waiterService.fetchTables(),
        waiterService.fetchRestaurantSettings(),
      ]);

      if (mounted) {
        if (catsRes.error || itemsRes.error || waitersRes.error || tablesRes.error) {
          const errMsg =
            catsRes.error?.message ||
            itemsRes.error?.message ||
            waitersRes.error?.message ||
            tablesRes.error?.message ||
            "Unable to connect to database tables.";
          setDbError(errMsg);
        }

        if (catsRes.data) setCategories(catsRes.data);
        if (itemsRes.data) setMenuItems(itemsRes.data);

        if (tablesRes.data) {
          setTables(tablesRes.data);
          // Auto-select first available active table for convenience if dine-in
          const firstAvail = tablesRes.data.find((t) => t.status === "available" && t.is_active);
          if (firstAvail) setSelectedTable(firstAvail);
        }

        if (waitersRes.data) {
          setWaiters(waitersRes.data);
          // Auto-select session staff if they match an active waiter in the database
          const sessionWaiter = waitersRes.data.find((w) => w.id === session?.staffId);
          if (sessionWaiter) {
            setSelectedWaiterId(sessionWaiter.id);
          } else if (waitersRes.data.length > 0) {
            setSelectedWaiterId(waitersRes.data[0].id);
          }
        }

        if (settingsRes.data) {
          setTaxRate(settingsRes.data.tax_rate || 0);
          setServiceChargeRate(settingsRes.data.service_charge_rate || 0);
        }

        setLoadingMenu(false);
        setLoadingWaiters(false);
        setLoadingTables(false);
      }
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, [session?.staffId]);

  // Selected waiter profile details
  const selectedWaiter = waiters.find((w) => w.id === selectedWaiterId);

  // Filtered menu items by category and search term
  const filteredMenuItems = menuItems.filter((item) => {
    const matchesCategory =
      selectedCategory === "All" ? true : item.category_id === selectedCategory;
    const matchesSearch =
      searchQuery.trim() === ""
        ? true
        : item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (item.description &&
            item.description.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesCategory && matchesSearch && item.is_available;
  });

  // Cart operations
  const addToCart = (item: MenuItemDb) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.menuItemId === item.id);
      if (existing) {
        return prev.map((c) =>
          c.menuItemId === item.id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          price: Number(item.price),
          quantity: 1,
        },
      ];
    });
    toast.success(`Added ${item.name} to order`);
  };

  const changeQty = (menuItemId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.menuItemId === menuItemId ? { ...c, quantity: c.quantity + delta } : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const removeItem = (menuItemId: number) => {
    setCart((prev) => prev.filter((c) => c.menuItemId !== menuItemId));
  };

  const updateItemInstruction = (menuItemId: number, text: string) => {
    setCart((prev) =>
      prev.map((c) =>
        c.menuItemId === menuItemId ? { ...c, specialInstructions: text } : c
      )
    );
  };

  // Pricing calculations
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const taxAmount = Math.round(subtotal * taxRate * 100) / 100;
  const serviceCharge = Math.round(subtotal * serviceChargeRate * 100) / 100;
  const totalAmount = subtotal + taxAmount + serviceCharge;

  // Order submission
  const handleSubmit = async () => {
    if (submitting) return;

    if (cart.length === 0) {
      toast.error("Cart is empty. Please select at least one menu item.");
      return;
    }

    if (!selectedWaiterId) {
      toast.error("Please select a waiter to record this order.");
      return;
    }

    if (orderType === "dine_in" && (!selectedTable || !selectedTable.id)) {
      toast.error("Please select an available dining table for this dine-in order.");
      return;
    }

    setSubmitting(true);

    try {
      const waiterName = selectedWaiter?.full_name || session?.staffName || "Staff Waiter";
      const resolvedTableId = orderType === "dine_in" && selectedTable ? selectedTable.id : null;
      const resolvedTableNumber = orderType === "dine_in" && selectedTable ? selectedTable.table_number : undefined;

      // 1. Submit atomically via Supabase Waiter Service (RPC create_waiter_order)
      const res = await waiterService.submitOrder({
        waiterId: selectedWaiterId,
        waiterName,
        orderType,
        tableId: resolvedTableId,
        tableNumber: resolvedTableNumber,
        notes: overallNotes.trim(),
        items: cart.map((c) => ({
          menuItemId: c.menuItemId,
          name: c.name,
          quantity: c.quantity,
          unitPrice: c.price,
          specialInstructions: c.specialInstructions,
        })),
        subtotal,
        taxAmount,
        serviceCharge,
        totalAmount,
      });

      if (res.error) {
        toast.error(`Database order submission failed: ${res.error.message}`);
        setSubmitting(false);
        return;
      }

      // Mark assigned table as occupied in local state
      if (orderType === "dine_in" && selectedTable) {
        setTables((prev) =>
          prev.map((t) => (t.id === selectedTable.id ? { ...t, status: "occupied" } : t))
        );
      }

      const confirmedOrderNum =
        res.data?.order_number ||
        (res.data?.id ? `SB-${res.data.id}` : `SB-${1000 + state.nextOrderNum}`);

      // 2. LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
      dispatch({
        type: "ADD_ORDER",
        nextNum: state.nextOrderNum,
        order: {
          table: orderType === "dine_in" && selectedTable ? parseInt(selectedTable.table_number, 10) || 1 : 0,
          tableId: resolvedTableId,
          tableNumber: resolvedTableNumber,
          orderType,
          waiterId: selectedWaiterId,
          waiterName,
          items: cart.map((c) => ({
            menuItemId: String(c.menuItemId),
            name: c.name,
            price: c.price,
            qty: c.quantity,
            specialInstructions: c.specialInstructions,
          })),
          notes: overallNotes.trim(),
          total: res.data?.total_amount ? Number(res.data.total_amount) : totalAmount,
          status: "submitted",
        },
      });

      setSubmittedOrderNumber(confirmedOrderNum);
      toast.success(`Order ${confirmedOrderNum} registered successfully!`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Order submission issue: ${msg}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Success view
  if (submittedOrderNumber) {
    return (
      <motion.div
        initial={reduce ? undefined : { scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="flex flex-col items-center justify-center py-16 max-w-lg mx-auto text-center bg-white p-8 rounded-2xl border border-zinc-200 shadow-sm"
      >
        <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mb-4">
          <Check className="w-8 h-8 text-green-600" />
        </div>
        <h2 className="font-['Archivo'] text-2xl font-bold text-zinc-900 mb-2">Order Registered!</h2>
        <p className="text-zinc-600 mb-1">
          Order Reference: <span className="font-bold text-zinc-900">{submittedOrderNumber}</span>
        </p>
        <p className="text-sm text-zinc-500 mb-6">
          {orderType === "dine_in" && selectedTable
            ? `Dine-in at Table ${selectedTable.table_number}`
            : "Takeaway order"}
          {" · "}
          Server: <span className="font-semibold text-zinc-800">{selectedWaiter?.full_name || session?.staffName || "Staff Waiter"}</span>
          {" · Sent to kitchen"}
        </p>

        <div className="w-full bg-zinc-50 rounded-xl p-4 mb-6 text-left border border-zinc-100">
          <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">Summary</p>
          <div className="space-y-1.5 text-sm">
            {cart.map((item, idx) => (
              <div key={idx} className="flex justify-between text-zinc-700">
                <span>{item.quantity}x {item.name}</span>
                <span className="font-medium text-zinc-900">{fmtETB(item.price * item.quantity)}</span>
              </div>
            ))}
            <div className="border-t border-zinc-200 pt-2 mt-2 flex justify-between font-bold text-zinc-900">
              <span>Total Amount</span>
              <span className="text-amber-600">{fmtETB(totalAmount)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 w-full">
          <button
            type="button"
            onClick={() => {
              setSubmittedOrderNumber(null);
              setCart([]);
              setOverallNotes("");
              const firstAvail = tables.find((t) => t.status === "available" && t.is_active);
              if (firstAvail) setSelectedTable(firstAvail);
            }}
            className="flex-1 py-3 rounded-lg font-bold border border-zinc-200 text-zinc-700 hover:bg-zinc-100 transition text-sm"
          >
            Take Another Order
          </button>
          <button
            type="button"
            onClick={onBack}
            className="flex-1 py-3 rounded-lg font-bold text-zinc-900 transition hover:opacity-90 shadow-sm text-sm"
            style={{ backgroundColor: "#FFC42E" }}
          >
            Return to My Orders
          </button>
        </div>
      </motion.div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto pb-12">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-lg hover:bg-zinc-200 transition bg-white border border-zinc-200 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5 text-zinc-700" />
          </button>
          <div>
            <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">New Customer Order</h1>
            <p className="text-[13px] text-zinc-500">Register dine-in and takeaway orders for the kitchen</p>
          </div>
        </div>
      </div>

      {dbError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm shadow-xs mb-6">
          <p className="font-bold">⚠️ Database Notice</p>
          <p className="text-xs text-red-600 mt-0.5">{dbError}</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Order Type, Table Selection, Server Selection & Menu Selection */}
        <div className="lg:col-span-2 space-y-6">
          {/* Order Type Selector */}
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
            <label className="block text-sm font-semibold text-zinc-800 mb-3">Order Type</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setOrderType("dine_in");
                  if (!selectedTable) {
                    const firstAvail = tables.find((t) => t.status === "available" && t.is_active);
                    if (firstAvail) setSelectedTable(firstAvail);
                  }
                }}
                className={`py-3 px-4 rounded-xl border font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer ${
                  orderType === "dine_in"
                    ? "border-zinc-900 bg-zinc-900 text-white shadow"
                    : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100"
                }`}
              >
                <ForkKnife className="w-5 h-5" /> Dine-in
              </button>
              <button
                type="button"
                onClick={() => {
                  setOrderType("takeaway");
                  setSelectedTable(null);
                }}
                className={`py-3 px-4 rounded-xl border font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer ${
                  orderType === "takeaway"
                    ? "border-zinc-900 bg-zinc-900 text-white shadow"
                    : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100"
                }`}
              >
                <Bag className="w-5 h-5" /> Takeaway
              </button>
            </div>
          </div>

          {/* Dining Table Selection (Required for Dine-in to satisfy ck_dine_in_requires_table) */}
          {orderType === "dine_in" && (
            <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-zinc-600" />
                  Select Dining Table <span className="text-red-500">*</span>
                </label>
                <span className="text-xs text-zinc-500">
                  {selectedTable ? `Table ${selectedTable.table_number} selected` : "Required for Dine-in"}
                </span>
              </div>
              <p className="text-xs text-zinc-500 mb-3">
                Select an available dining table for this customer.
              </p>

              {loadingTables ? (
                <div className="py-3 flex items-center gap-2 text-xs text-zinc-500">
                  <SpinnerGap className="w-4 h-4 animate-spin text-amber-500" />
                  <span>Loading tables from database...</span>
                </div>
              ) : tables.length === 0 ? (
                <div className="py-3 text-xs text-amber-600 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                  No dining tables found in database.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 pt-1">
                  {tables.map((tbl) => {
                    const isAvail = tbl.status === "available" && tbl.is_active;
                    const isSelected = selectedTable?.id === tbl.id;
                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        disabled={!isAvail}
                        onClick={() => setSelectedTable(tbl)}
                        className={`p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center cursor-pointer ${
                          isSelected
                            ? "border-zinc-900 bg-zinc-900 text-white shadow"
                            : isAvail
                            ? "border-zinc-200 bg-white text-zinc-800 hover:border-amber-400 hover:bg-amber-50"
                            : "border-zinc-200 bg-zinc-100 text-zinc-400 opacity-60 cursor-not-allowed"
                        }`}
                      >
                        <span className="font-bold text-sm">Table {tbl.table_number}</span>
                        <span className="text-[11px] opacity-80 mt-0.5">Seats {tbl.capacity}</span>
                        {!isAvail && (
                          <span className="text-[9px] uppercase tracking-wider font-semibold mt-1 px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-600">
                            {tbl.status}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Waiter / Server Selection (Shared Tablet Workflow) */}
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="waiter-select" className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <User className="w-4 h-4 text-zinc-600" />
                Select Waiter <span className="text-red-500">*</span>
              </label>
              <span className="text-xs text-zinc-500">Shared Tablet</span>
            </div>
            <p className="text-xs text-zinc-500 mb-3">
              Select your name to record this order under your waiter profile.
            </p>

            {loadingWaiters ? (
              <div className="py-3 flex items-center gap-2 text-xs text-zinc-500">
                <SpinnerGap className="w-4 h-4 animate-spin text-amber-500" />
                <span>Loading active waiters from database...</span>
              </div>
            ) : waiters.length === 0 ? (
              <div className="py-3 text-xs text-amber-600 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                No active waiter profiles found. Ensure waiter accounts exist in Supabase.
              </div>
            ) : (
              <div className="space-y-3">
                {/* Dropdown Selector */}
                <select
                  id="waiter-select"
                  value={selectedWaiterId}
                  onChange={(e) => setSelectedWaiterId(e.target.value)}
                  className="w-full py-2.5 px-3 rounded-lg border border-zinc-200 text-sm font-medium text-zinc-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  <option value="" disabled>-- Select your name --</option>
                  {waiters.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.full_name}
                    </option>
                  ))}
                </select>

                {/* Quick-tap Waiter Chips for Tablet Ease-of-Use */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {waiters.map((w) => {
                    const isSelected = selectedWaiterId === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setSelectedWaiterId(w.id)}
                        className={`py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                          isSelected
                            ? "bg-zinc-900 text-white shadow-xs"
                            : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 border border-zinc-200/60"
                        }`}
                      >
                        <User className="w-3.5 h-3.5" />
                        <span>{w.full_name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Menu Browsing & Search */}
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <h2 className="font-['Archivo'] text-lg font-bold text-zinc-900">Menu Selection</h2>
              {/* Search Bar */}
              <div className="relative w-full sm:w-64">
                <MagnifyingGlass className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search menu items..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-zinc-200 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex gap-2 overflow-x-auto pb-2 mb-4 scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedCategory("All")}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                  selectedCategory === "All"
                    ? "bg-zinc-900 text-white"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                All Categories
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === cat.id
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Menu Items Grid */}
            {loadingMenu ? (
              <div className="py-12 flex flex-col items-center justify-center text-zinc-400">
                <SpinnerGap className="w-8 h-8 animate-spin mb-2 text-amber-500" />
                <p className="text-sm">Loading menu items from database...</p>
              </div>
            ) : filteredMenuItems.length === 0 ? (
              <div className="py-10 text-center text-zinc-500 text-sm">
                No matching menu items found.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredMenuItems.map((item) => (
                  <motion.div
                    key={item.id}
                    whileHover={reduce ? undefined : { y: -2 }}
                    className="bg-zinc-50 rounded-xl border border-zinc-200 p-3 flex flex-col justify-between hover:border-amber-400 hover:bg-white transition shadow-xs"
                  >
                    <div>
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt={item.name}
                          className="w-full aspect-square object-cover rounded-lg mb-2"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full aspect-square rounded-lg mb-2 bg-amber-50 flex items-center justify-center text-2xl text-amber-500">
                          🍔
                        </div>
                      )}
                      <h4 className="font-bold text-sm text-zinc-900 leading-tight line-clamp-1">
                        {item.name}
                      </h4>
                      {item.description && (
                        <p className="text-[12px] text-zinc-500 line-clamp-2 mt-0.5 mb-2 leading-tight">
                          {item.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-zinc-200/60 mt-1">
                      <span className="font-bold text-sm text-amber-600">
                        {fmtETB(Number(item.price))}
                      </span>
                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className="p-1.5 rounded-lg bg-zinc-900 text-white hover:bg-amber-400 hover:text-zinc-900 transition flex items-center justify-center shadow-xs cursor-pointer"
                        title={`Add ${item.name}`}
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Order Summary & Cart */}
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm sticky top-6">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 mb-4">
              <div>
                <h3 className="font-['Archivo'] font-bold text-base text-zinc-900">Order Summary</h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Server: <span className="font-semibold text-zinc-700">{selectedWaiter?.full_name || "None selected"}</span>
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 rounded-full bg-zinc-100 font-semibold text-zinc-700 capitalize">
                {orderType === "dine_in"
                  ? selectedTable
                    ? `Table ${selectedTable.table_number}`
                    : "No Table Selected"
                  : "Takeaway"}
              </span>
            </div>

            {cart.length === 0 ? (
              <div className="py-12 text-center text-zinc-400 text-sm">
                <p>Your order is empty.</p>
                <p className="text-xs text-zinc-400 mt-1">Select items from the menu to add them.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Cart Items List */}
                <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
                  {cart.map((item) => (
                    <div key={item.menuItemId} className="p-2.5 rounded-lg bg-zinc-50 border border-zinc-200/80">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1">
                          <p className="text-sm font-semibold text-zinc-900 leading-tight">{item.name}</p>
                          <p className="text-xs text-zinc-500 mt-0.5">
                            {fmtETB(item.price)} × {item.quantity} ={" "}
                            <span className="font-medium text-zinc-800">
                              {fmtETB(item.price * item.quantity)}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => changeQty(item.menuItemId, -1)}
                            className="w-7 h-7 rounded bg-white border border-zinc-200 flex items-center justify-center hover:bg-zinc-100 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-5 text-center font-bold text-xs">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => changeQty(item.menuItemId, 1)}
                            className="w-7 h-7 rounded bg-white border border-zinc-200 flex items-center justify-center hover:bg-zinc-100 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItem(item.menuItemId)}
                            className="w-7 h-7 rounded bg-red-50 text-red-500 flex items-center justify-center hover:bg-red-100 ml-1 cursor-pointer"
                          >
                            <Trash className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {/* Item-specific special instructions toggle */}
                      <div className="mt-2 pt-2 border-t border-zinc-200/50">
                        {activeInstructionsId === item.menuItemId || item.specialInstructions ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              placeholder="Special instruction (e.g. no pickles)"
                              value={item.specialInstructions || ""}
                              onChange={(e) => updateItemInstruction(item.menuItemId, e.target.value)}
                              className="w-full text-xs px-2.5 py-1.5 rounded border border-zinc-200 focus:outline-none focus:ring-1 focus:ring-amber-400 bg-white"
                            />
                            {activeInstructionsId === item.menuItemId && (
                              <button
                                type="button"
                                onClick={() => setActiveInstructionsId(null)}
                                className="text-xs text-zinc-500 hover:text-zinc-800 cursor-pointer"
                              >
                                Done
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveInstructionsId(item.menuItemId)}
                            className="text-xs text-amber-700 hover:text-amber-800 flex items-center gap-1 font-medium cursor-pointer"
                          >
                            <ChatText className="w-3.5 h-3.5" /> + Special Instructions
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Overall Order Notes */}
                <div className="pt-2">
                  <label htmlFor="order-overall-notes" className="text-xs font-semibold text-zinc-700 mb-1 block">
                    Overall Order Notes
                  </label>
                  <textarea
                    id="order-overall-notes"
                    value={overallNotes}
                    onChange={(e) => setOverallNotes(e.target.value)}
                    placeholder="e.g. Rush order, allergies, customer preferences..."
                    className="w-full text-xs p-2 rounded-lg border border-zinc-200 focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                    rows={2}
                  />
                </div>

                {/* Bill Breakdown */}
                <div className="pt-3 border-t border-zinc-100 space-y-1.5 text-xs text-zinc-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="font-medium text-zinc-900">{fmtETB(subtotal)}</span>
                  </div>
                  {taxAmount > 0 && (
                    <div className="flex justify-between">
                      <span>VAT ({Math.round(taxRate * 100)}%)</span>
                      <span className="font-medium text-zinc-900">{fmtETB(taxAmount)}</span>
                    </div>
                  )}
                  {serviceCharge > 0 && (
                    <div className="flex justify-between">
                      <span>Service Charge ({Math.round(serviceChargeRate * 100)}%)</span>
                      <span className="font-medium text-zinc-900">{fmtETB(serviceCharge)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-bold text-zinc-900 pt-2 border-t border-zinc-200">
                    <span>Total Amount</span>
                    <span className="text-amber-600">{fmtETB(totalAmount)}</span>
                  </div>
                </div>

                {/* Submit Order Button */}
                <button
                  type="button"
                  disabled={submitting || cart.length === 0 || !selectedWaiterId || (orderType === "dine_in" && !selectedTable)}
                  onClick={handleSubmit}
                  className="w-full py-3 rounded-xl font-bold text-zinc-900 text-sm flex items-center justify-center gap-2 transition hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed shadow cursor-pointer mt-4"
                  style={{ backgroundColor: "#FFC42E" }}
                >
                  {submitting ? (
                    <>
                      <SpinnerGap className="w-5 h-5 animate-spin" /> Submitting to Kitchen...
                    </>
                  ) : (
                    <>
                      <Check className="w-5 h-5" /> Submit Order to Kitchen
                    </>
                  )}
                </button>

                {!selectedWaiterId && (
                  <p className="text-[11px] text-amber-600 text-center mt-1">
                    Please select a waiter above before submitting.
                  </p>
                )}
                {orderType === "dine_in" && !selectedTable && (
                  <p className="text-[11px] text-amber-600 text-center mt-1">
                    Please select a dining table for dine-in orders.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
