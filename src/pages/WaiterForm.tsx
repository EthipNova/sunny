import { useState, useEffect, useCallback } from "react";
import { useStore } from "../store/store";
import { fmtETB } from "../types";
import type { OrderType, MenuCategoryDb, MenuItemDb } from "../types/database";
import { waiterService } from "../services/waiterService";
import {
  createInitialPinModalState,
  openPinModalState,
  closePinModalState,
  beginPinSubmitState,
  finishPinSubmitSuccess,
  finishPinSubmitFailure,
} from "../utils/waiterPinModal";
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
  Lock,
  WarningCircle,
  X,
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
  const [waiterName, setWaiterName] = useState<string>("");
  const [cart, setCart] = useState<CartLineItem[]>([]);
  const [overallNotes, setOverallNotes] = useState("");
  const [activeInstructionsId, setActiveInstructionsId] = useState<number | null>(null);

  // Database records & Managed Waiter Names
  const [activeWaiterNames, setActiveWaiterNames] = useState<string[]>([]);
  const [categories, setCategories] = useState<MenuCategoryDb[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemDb[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | "All">("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [taxRate, setTaxRate] = useState(0);
  const [serviceChargeRate, setServiceChargeRate] = useState(0);

  // Status & Async States
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [loadingActiveNames, setLoadingActiveNames] = useState(true);
  const [namesError, setNamesError] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [pinModal, setPinModal] = useState(createInitialPinModalState);
  const submitting = pinModal.submitting;
  const [submittedOrderNumber, setSubmittedOrderNumber] = useState<string | null>(null);

  const loadActiveNames = useCallback(async () => {
    setLoadingActiveNames(true);
    setNamesError(null);
    const res = await waiterService.fetchActiveWaiterNames();
    if (res.error) {
      setNamesError(res.error.message);
      setActiveWaiterNames([]);
    } else if (res.data) {
      setActiveWaiterNames(res.data);
    }
    setLoadingActiveNames(false);
  }, []);

  // Load menu, categories, active waiter names, and restaurant settings on mount
  useEffect(() => {
    let mounted = true;
    async function loadData() {
      setLoadingMenu(true);
      setLoadingActiveNames(true);
      setDbError(null);
      setNamesError(null);

      const [catsRes, itemsRes, namesRes, settingsRes] = await Promise.all([
        waiterService.fetchCategories(),
        waiterService.fetchMenuItems(),
        waiterService.fetchActiveWaiterNames(),
        waiterService.fetchRestaurantSettings(),
      ]);

      if (mounted) {
        if (catsRes.error || itemsRes.error) {
          const errMsg =
            catsRes.error?.message ||
            itemsRes.error?.message ||
            "Unable to connect to database tables.";
          setDbError(errMsg);
        }

        if (namesRes.error) {
          setNamesError(namesRes.error.message);
        } else if (namesRes.data) {
          setActiveWaiterNames(namesRes.data);
        }

        if (catsRes.data) setCategories(catsRes.data);
        if (itemsRes.data) setMenuItems(itemsRes.data);

        if (settingsRes.data) {
          setTaxRate(settingsRes.data.tax_rate || 0);
          setServiceChargeRate(settingsRes.data.service_charge_rate || 0);
        }

        setLoadingMenu(false);
        setLoadingActiveNames(false);
      }
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, []);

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

  // Open PIN verification modal before submitting order
  const handleSubmit = () => {
    if (submitting || pinModal.open) return;

    if (cart.length === 0) {
      toast.error("Cart is empty. Please select at least one menu item.");
      return;
    }

    const cleanName = waiterName.trim();
    if (!cleanName) {
      toast.error("Please enter your name to record this order.");
      return;
    }

    if (cleanName.toLowerCase() === "not recorded") {
      toast.error('The name "Not recorded" is reserved and cannot be used.');
      return;
    }

    setPinModal(openPinModalState());
  };

  const handleClosePinModal = () => {
    setPinModal((prev) => closePinModalState(prev));
  };

  const handleConfirmPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanName = waiterName.trim();
    const step = beginPinSubmitState(pinModal);

    if ("validationError" in step) {
      setPinModal((prev) => ({ ...prev, pin: "", error: step.validationError }));
      return;
    }

    setPinModal(step.nextState);

    try {
      // 1. Submit atomically via Supabase Waiter Service (RPC create_waiter_order)
      const res = await waiterService.submitOrder({
        waiterName: cleanName,
        credential: step.pinToSend,
        clientRequestId: step.requestId,
        orderType,
        tableId: null,
        tableNumber: undefined,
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
        setPinModal((prev) =>
          finishPinSubmitFailure(prev, res.error!.message, Boolean(res.isConflict))
        );
        toast.error(res.error.message);
        return;
      }

      const confirmedOrderNum =
        res.data?.order_number ||
        (res.data?.id ? `SB-${res.data.id}` : `SB-${1000 + state.nextOrderNum}`);

      // 2. LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
      dispatch({
        type: "ADD_ORDER",
        nextNum: state.nextOrderNum,
        order: {
          table: 0,
          tableId: null,
          tableNumber: undefined,
          orderType,
          waiterId: session?.staffId || "",
          waiterName: cleanName,
          items: cart.map((c) => ({
            menuItemId: String(c.menuItemId),
            name: c.name,
            price: c.price,
            qty: c.quantity,
            specialInstructions: c.specialInstructions,
          })),
          notes: overallNotes.trim(),
          total: res.data?.total_amount ? Number(res.data.total_amount) : totalAmount,
          status: "placed",
        },
      });

      setPinModal((prev) => finishPinSubmitSuccess(prev));
      setSubmittedOrderNumber(confirmedOrderNum);
      toast.success(`Order ${confirmedOrderNum} registered successfully!`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setPinModal((prev) => finishPinSubmitFailure(prev, `Order submission issue: ${msg}`, false));
      toast.error(`Order submission issue: ${msg}`);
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
          {orderType === "dine_in" ? "Dine-in order" : "Takeaway order"}
          {" · "}
          Server: <span className="font-semibold text-zinc-800">{waiterName.trim() || "Staff Waiter"}</span>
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
                onClick={() => setOrderType("dine_in")}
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
                onClick={() => setOrderType("takeaway")}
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

          {/* Waiter / Server Name Attribution (Supabase-Managed List) */}
          <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="waiter-name-select" className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <User className="w-4 h-4 text-zinc-600" />
                Select Your Name <span className="text-red-500">*</span>
              </label>
              <span className="text-xs text-zinc-500">Staff Selection</span>
            </div>
            <p className="text-xs text-zinc-500 mb-3">
              Select your name from the managed staff list for order attribution.
            </p>

            {loadingActiveNames ? (
              <div className="py-3 flex items-center gap-2 text-xs text-zinc-500">
                <SpinnerGap className="w-4 h-4 animate-spin text-amber-500" />
                <span>Loading staff names from database...</span>
              </div>
            ) : namesError ? (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
                <span>Failed to load staff list: {namesError}</span>
                <button
                  type="button"
                  onClick={loadActiveNames}
                  className="px-2.5 py-1 bg-red-600 text-white rounded font-medium hover:bg-red-700 text-xs cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : activeWaiterNames.length === 0 ? (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                <p className="font-semibold">No waiter names are set up yet.</p>
                <p className="mt-0.5">Please ask the manager to add waiter names in Supabase.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <select
                  id="waiter-name-select"
                  value={waiterName}
                  onChange={(e) => setWaiterName(e.target.value)}
                  className="w-full py-2.5 px-3 rounded-lg border border-zinc-200 text-sm font-medium text-zinc-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                >
                  <option value="">Select your name...</option>
                  {activeWaiterNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>

                {/* Quick Select Chips */}
                <div>
                  <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1.5">
                    Quick Select:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {activeWaiterNames.map((name) => {
                      const isSelected = waiterName === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setWaiterName(name)}
                          className={`py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                            isSelected
                              ? "bg-zinc-900 text-white shadow-xs"
                              : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 border border-zinc-200/60"
                          }`}
                        >
                          <User className="w-3.5 h-3.5" />
                          <span>{name}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-amber-400" />}
                        </button>
                      );
                    })}
                  </div>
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
                  Server: <span className="font-semibold text-zinc-700">{waiterName.trim() || "Not entered"}</span>
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 rounded-full bg-zinc-100 font-semibold text-zinc-700 capitalize">
                {orderType === "dine_in" ? "Dine-in" : "Takeaway"}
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
                  disabled={submitting || pinModal.open || cart.length === 0 || !waiterName.trim() || activeWaiterNames.length === 0}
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

                {activeWaiterNames.length === 0 ? (
                  <p className="text-[11px] text-amber-600 text-center mt-1">
                    No waiter names configured. Ask manager to add staff names in Supabase.
                  </p>
                ) : !waiterName.trim() ? (
                  <p className="text-[11px] text-amber-600 text-center mt-1">
                    Please select your name above before submitting.
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Waiter Credential Verification Modal */}
      {pinModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="waiter-pin-modal-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center">
                  <Lock className="w-4 h-4 text-amber-700" />
                </div>
                <h3 id="waiter-pin-modal-title" className="text-sm font-bold text-zinc-900">
                  Verify Waiter Identity
                </h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleClosePinModal}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
                aria-label="Close verification modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmPinSubmit} className="p-5 space-y-4">
              <div className="text-xs text-zinc-600 bg-zinc-50 rounded-lg p-3 border border-zinc-200 space-y-1">
                <div className="flex justify-between">
                  <span>Waiter Name:</span>
                  <span className="font-semibold text-zinc-900">{waiterName.trim()}</span>
                </div>
                <div className="flex justify-between">
                  <span>Order Total:</span>
                  <span className="font-semibold text-zinc-900">{fmtETB(totalAmount)}</span>
                </div>
              </div>

              {pinModal.error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                  <WarningCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{pinModal.error}</span>
                </div>
              )}

              <div>
                <label htmlFor="waiter-pin-input" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Enter Your Waiter PIN
                </label>
                <input
                  id="waiter-pin-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={submitting}
                  value={pinModal.pin}
                  onChange={(e) =>
                    setPinModal((prev) => ({
                      ...prev,
                      pin: e.target.value,
                      error: null,
                    }))
                  }
                  placeholder="6+ digit numeric PIN"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-amber-400 disabled:bg-zinc-100"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleClosePinModal}
                  className="flex-1 py-2.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !pinModal.pin.trim()}
                  className="flex-1 py-2.5 rounded-lg font-bold text-zinc-900 text-xs flex items-center justify-center gap-1.5 transition hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                  style={{ backgroundColor: "#FFC42E" }}
                >
                  {submitting ? (
                    <>
                      <SpinnerGap className="w-4 h-4 animate-spin" /> Verifying...
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" /> Verify &amp; Submit
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
