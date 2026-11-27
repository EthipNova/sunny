import { useState, useEffect, useMemo, useCallback } from "react";
import { useStore } from "../store/store";
import { fmtETB, elapsed, computeTotal, type Order } from "../types";
import type {
  OrderStatusDb,
  OrderStatusHistoryDb,
  NotificationDb,
  MenuItemDb,
  BillDb,
  OrderDb,
} from "../types/database";
import { waiterService } from "../services/waiterService";
import { StatusBadge, BillBadge, MetricCard, EmptyState, SectionTitle, Modal } from "../components/ui-bits";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import {
  Eye,
  ShoppingCart,
  Clock,
  ForkKnife,
  Bag,
  Bell,
  CheckCircle,
  Receipt,
  ListNumbers,
  WarningCircle,
  ArrowClockwise,
  PencilSimple,
  Trash,
  Plus,
  Minus,
  XCircle,
  DoorOpen,
  ChatText,
  SpinnerGap,
} from "@phosphor-icons/react";
import { toast } from "sonner";

type StatusFilter = "all" | "preparing" | "ready" | "served" | "completed" | "cancelled";

function mapDbOrderToOrder(o: OrderDb, waiterName: string): Order {
  const billReq = o.bill_requests?.[0];
  const bill = o.bills?.[0];

  let billStatus: "none" | "requested" | "approved" | "rejected" = "none";
  if (billReq?.status === "pending") billStatus = "requested";
  else if (billReq?.status === "approved" || bill) billStatus = "approved";
  else if (billReq?.status === "rejected") billStatus = "rejected";

  let paymentStatus: "pending" | "awaiting_verification" | "verified" | "rejected" | "paid" = "pending";
  if (o.payment_status === "paid") paymentStatus = "paid";
  else if (o.payment_status === "awaiting_verification") paymentStatus = "awaiting_verification";
  else if (o.payment_status === "verified") paymentStatus = "verified";
  else if (o.payment_status === "rejected") paymentStatus = "rejected";

  const dbTableId = o.table_id || o.table?.id || null;
  const humanTableNumber = o.table?.table_number || (o.table_id ? String(o.table_id) : "");
  const legacyTableNum = humanTableNumber ? parseInt(humanTableNumber, 10) || 0 : (dbTableId || 0);

  return {
    id: o.order_number || `SB-${o.id}`,
    dbId: o.id,
    table: legacyTableNum,
    tableId: dbTableId,
    tableNumber: humanTableNumber,
    orderType: o.order_type,
    waiterId: o.waiter_id,
    waiterName: waiterName || "Staff Waiter",
    items: (o.order_items || []).map((i) => ({
      menuItemId: String(i.menu_item_id),
      name: i.item_name,
      price: Number(i.unit_price),
      qty: i.quantity,
      specialInstructions: i.special_instructions || undefined,
    })),
    notes: o.notes || "",
    total: Number(o.total_amount),
    status: (o.order_status as any) || "submitted",
    createdAt: new Date(o.created_at).getTime(),
    statusTimes: {
      [o.order_status]: new Date(o.updated_at || o.created_at).getTime(),
    },
    bill: {
      status: billStatus,
      requestedAt: billReq?.requested_at ? new Date(billReq.requested_at).getTime() : undefined,
      note: billReq?.request_note || undefined,
    },
    payment: {
      status: paymentStatus,
    },
  };
}

export default function Waiter({ onNewOrder }: { onNewOrder: () => void }) {
  const { state, dispatch, session } = useStore();
  const reduce = useReducedMotion();

  // Active filters and view states
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [selectedOrderDetails, setSelectedOrderDetails] = useState<Order | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editItems, setEditItems] = useState<Order["items"]>([]);
  const [editNotes, setEditNotes] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [activeInstructionIdx, setActiveInstructionIdx] = useState<number | null>(null);

  // Bill and History state
  const [viewBill, setViewBill] = useState<Order | null>(null);
  const [officialBill, setOfficialBill] = useState<BillDb | null>(null);
  const [loadingBill, setLoadingBill] = useState(false);
  const [orderHistory, setOrderHistory] = useState<OrderStatusHistoryDb[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Cancellation prompt
  const [cancellingOrder, setCancellingOrder] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [isCancelling, setIsCancelling] = useState(false);

  // Table release state
  const [releasingTableNum, setReleasingTableNum] = useState<number | null>(null);

  // Menu items for editing
  const [availableMenuItems, setAvailableMenuItems] = useState<MenuItemDb[]>([]);
  const [selectedAddMenuItemId, setSelectedAddMenuItemId] = useState<string>("");

  // Notifications
  const [notifications, setNotifications] = useState<NotificationDb[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [requestingBillId, setRequestingBillId] = useState<string | null>(null);

  // Load menu items for order modifications
  useEffect(() => {
    waiterService.fetchMenuItems().then((res) => {
      if (res.data) setAvailableMenuItems(res.data);
    });
  }, []);

  // Waiter orders from real Supabase database
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    const waiterId = session?.staffId;
    if (!waiterId) {
      setLoadingOrders(false);
      return;
    }
    setLoadingOrders(true);
    setDbError(null);
    const res = await waiterService.fetchWaiterOrders(waiterId);
    if (res.error) {
      setDbError(res.error.message);
      setOrders([]);
    } else if (res.data) {
      const mapped = res.data.map((o) => mapDbOrderToOrder(o, session?.staffName || "Staff Waiter"));
      setOrders(mapped);
    }
    setLoadingOrders(false);
  }, [session?.staffId, session?.staffName]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Waiter-specific orders directly from database
  const myOrders = useMemo(() => {
    return orders;
  }, [orders]);

  // Derived metrics
  const activeOrders = useMemo(
    () => myOrders.filter((o) => !["completed", "cancelled"].includes(o.status)),
    [myOrders]
  );
  const preparingOrders = useMemo(
    () => myOrders.filter((o) => o.status === "preparing"),
    [myOrders]
  );
  const readyOrders = useMemo(
    () => myOrders.filter((o) => o.status === "ready"),
    [myOrders]
  );
  const pendingBillOrders = useMemo(
    () => myOrders.filter((o) => o.bill.status === "requested" || o.bill.status === "approved"),
    [myOrders]
  );
  const completedOrders = useMemo(
    () => myOrders.filter((o) => o.status === "completed"),
    [myOrders]
  );
  const cancelledOrders = useMemo(
    () => myOrders.filter((o) => o.status === "cancelled"),
    [myOrders]
  );

  // Filtered order list based on status filter
  const displayedOrders = useMemo(() => {
    if (filter === "all") return myOrders;
    return myOrders.filter((o) => o.status === filter);
  }, [myOrders, filter]);

  // Supabase Realtime setup and notification fetch
  useEffect(() => {
    const waiterId = session?.staffId;
    if (!waiterId) return;

    // 1. Initial notification fetch
    waiterService.fetchNotifications(waiterId).then((res) => {
      if (res.data) setNotifications(res.data);
    });

    // 2. Realtime listener
    const unsubscribe = waiterService.subscribeToWaiterUpdates(
      waiterId,
      () => {
        loadOrders();
      },
      (newNotif) => {
        setNotifications((prev) => [newNotif, ...prev]);
        toast.info(newNotif.title, { description: newNotif.message });
      }
    );

    return () => {
      unsubscribe();
    };
  }, [session?.staffId, loadOrders]);

  // Toast when orders become ready
  const [prevReadyIds, setPrevReadyIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    const currentReadyIds = new Set(readyOrders.map((o) => o.id));
    const newOnes = [...currentReadyIds].filter((id) => !prevReadyIds.has(id));
    if (newOnes.length > 0) {
      newOnes.forEach((id) => {
        const order = myOrders.find((o) => o.id === id);
        if (order) {
          const loc = order.orderType === "takeaway" ? "Takeaway" : `Table ${order.table}`;
          toast.success(`Order ${id} is READY for ${loc}!`);
        }
      });
    }
    setPrevReadyIds(currentReadyIds);
  }, [readyOrders.length]);

  // ─── Actions ───

  // Mark Served
  const markServed = async (orderId: string) => {
    const target = myOrders.find((o) => o.id === orderId);
    const numericId = target?.dbId || parseInt(orderId.replace(/\D/g, ""), 10) || 1;
    const res = await waiterService.markOrderServed(numericId, session?.staffId || "");
    if (res.error) {
      toast.error(`Failed to mark served: ${res.error.message}`);
      return;
    }
    // LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
    dispatch({ type: "SET_STATUS", orderId, status: "served" });
    toast.success(`Order ${orderId} marked as served`);
    await loadOrders();
    if (selectedOrderDetails?.id === orderId) {
      setSelectedOrderDetails((prev) => (prev ? { ...prev, status: "served" } : null));
    }
  };

  // Request Bill
  const handleRequestBill = async (order: Order) => {
    if (order.bill.status === "requested") {
      toast.error("A bill request is already pending for this order.");
      return;
    }

    setRequestingBillId(order.id);
    try {
      const numericId = order.dbId || parseInt(order.id.replace(/\D/g, ""), 10) || 1;
      const res = await waiterService.requestBill(
        numericId,
        session?.staffId || "",
        "Customer requested bill"
      );

      if (res.error) {
        toast.error(res.error.message || "Could not request bill.");
        return;
      }

      // LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
      dispatch({ type: "REQUEST_BILL", orderId: order.id });
      toast.success(`Bill requested for order ${order.id}. Cashier has been notified.`);
      await loadOrders();
      if (selectedOrderDetails?.id === order.id) {
        setSelectedOrderDetails((prev) =>
          prev ? { ...prev, bill: { ...prev.bill, status: "requested" } } : null
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Could not request bill: ${msg}`);
    } finally {
      setRequestingBillId(null);
    }
  };

  // Open Official Bill Modal
  const openOfficialBillModal = async (order: Order) => {
    setViewBill(order);
    setLoadingBill(true);
    const numericId = order.dbId || parseInt(order.id.replace(/\D/g, ""), 10) || 1;
    const res = await waiterService.fetchBillDetails(numericId);
    if (res.data) {
      setOfficialBill(res.data);
    } else {
      setOfficialBill(null);
    }
    setLoadingBill(false);
  };

  // Release Dining Table
  const handleReleaseTable = async (tableId: number, tableNumber?: string, orderId?: string) => {
    setReleasingTableNum(tableId);
    try {
      const res = await waiterService.releaseTable(
        tableId,
        session?.staffId || "",
        "Table released after customer payment completion"
      );
      if (res.error) {
        toast.error(`Failed to release table: ${res.error.message}`);
        return;
      }
      toast.success(`Table ${tableNumber || tableId} released and marked available.`);
      await loadOrders();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Failed to release table: ${msg}`);
    } finally {
      setReleasingTableNum(null);
    }
  };

  // Open Order Details
  const openOrderDetails = (order: Order) => {
    setSelectedOrderDetails(order);
    setLoadingHistory(true);
    const numericId = order.dbId || parseInt(order.id.replace(/\D/g, ""), 10) || 1;
    waiterService.fetchOrderHistory(numericId).then((res) => {
      setOrderHistory(res.data || []);
      setLoadingHistory(false);
    });
  };

  // Open Edit Order Modal
  const startEditingOrder = (order: Order) => {
    if (["ready", "served", "completed", "cancelled"].includes(order.status) || order.payment.status === "paid") {
      toast.error("Ready, served, completed, cancelled, or paid orders cannot be edited.");
      return;
    }
    setEditingOrder(order);
    setEditItems(JSON.parse(JSON.stringify(order.items)));
    setEditNotes(order.notes || "");
    setActiveInstructionIdx(null);
  };

  // Edit cart operations
  const changeEditQty = (index: number, delta: number) => {
    setEditItems((prev) => {
      const updated = [...prev];
      const newQty = updated[index].qty + delta;
      if (newQty <= 0) {
        return updated.filter((_, i) => i !== index);
      }
      updated[index] = { ...updated[index], qty: newQty };
      return updated;
    });
  };

  const removeEditItem = (index: number) => {
    setEditItems((prev) => prev.filter((_, i) => i !== index));
  };

  const addEditMenuItem = () => {
    if (!selectedAddMenuItemId) return;
    const found = availableMenuItems.find((m) => String(m.id) === selectedAddMenuItemId);
    if (!found) return;

    setEditItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.name === found.name);
      if (existingIdx !== -1) {
        const updated = [...prev];
        updated[existingIdx] = { ...updated[existingIdx], qty: updated[existingIdx].qty + 1 };
        return updated;
      }
      return [
        ...prev,
        {
          menuItemId: String(found.id),
          name: found.name,
          price: Number(found.price),
          qty: 1,
        },
      ];
    });
    setSelectedAddMenuItemId("");
    toast.success(`Added ${found.name}`);
  };

  const updateEditInstruction = (index: number, text: string) => {
    setEditItems((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], specialInstructions: text };
      return updated;
    });
  };

  // Save Modifications
  const handleSaveModifications = async () => {
    if (!editingOrder) return;
    if (editItems.length === 0) {
      toast.error("Order must contain at least one item.");
      return;
    }

    setIsSavingEdit(true);
    const newTotal = computeTotal(editItems);
    const numericId = editingOrder.dbId || parseInt(editingOrder.id.replace(/\D/g, ""), 10) || 1;
    const isPreparing = editingOrder.status === "preparing";

    try {
      // 1. Persist to Supabase atomically via RPC
      const res = await waiterService.modifyOrder({
        orderId: numericId,
        orderNumber: editingOrder.id,
        waiterId: session?.staffId || "",
        items: editItems.map((i) => ({
          menuItemId: parseInt(i.menuItemId || "1", 10) || 1,
          name: i.name,
          quantity: i.qty,
          unitPrice: i.price,
          specialInstructions: i.specialInstructions,
        })),
        subtotal: newTotal,
        totalAmount: newTotal,
        notes: editNotes.trim(),
        isCurrentlyPreparing: isPreparing,
      });

      if (res.error) {
        toast.error(res.error.message || "Failed to update order.");
        setIsSavingEdit(false);
        return;
      }

      // 2. LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
      dispatch({
        type: "UPDATE_ORDER",
        orderId: editingOrder.id,
        items: editItems,
        notes: editNotes.trim(),
      });

      await loadOrders();

      // Update current selected details if viewing
      if (selectedOrderDetails?.id === editingOrder.id) {
        setSelectedOrderDetails((prev) =>
          prev
            ? {
                ...prev,
                items: editItems,
                total: newTotal,
                notes: editNotes.trim(),
              }
            : null
        );
      }

      toast.success(
        isPreparing
          ? `Order ${editingOrder.id} modified! Kitchen alerted with urgent update.`
          : `Order ${editingOrder.id} modified successfully.`
      );
      setEditingOrder(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Error saving changes: ${msg}`);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Cancel Order
  const handleConfirmCancel = async () => {
    if (!cancellingOrder) return;
    if (!cancelReason.trim()) {
      toast.error("Please provide a reason for cancellation.");
      return;
    }

    setIsCancelling(true);
    const numericId = cancellingOrder.dbId || parseInt(cancellingOrder.id.replace(/\D/g, ""), 10) || 1;
    const tableId = cancellingOrder.orderType === "takeaway" ? null : (cancellingOrder.tableId ?? cancellingOrder.table);

    try {
      const res = await waiterService.cancelOrder(
        numericId,
        session?.staffId || "",
        cancelReason.trim(),
        tableId
      );

      if (res.error) {
        toast.error(res.error.message || "Failed to cancel order.");
        setIsCancelling(false);
        return;
      }

      // LEGACY COMPATIBILITY BRIDGE: Synchronize with in-memory state for unmigrated Chef/Cashier/Admin demo pages only
      dispatch({
        type: "CANCEL_ORDER",
        orderId: cancellingOrder.id,
        reason: cancelReason.trim(),
      });

      await loadOrders();
      toast.success(`Order ${cancellingOrder.id} has been cancelled.`);
      setCancellingOrder(null);
      setCancelReason("");
      if (selectedOrderDetails?.id === cancellingOrder.id) {
        setSelectedOrderDetails(null);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Cancellation failed: ${msg}`);
    } finally {
      setIsCancelling(false);
    }
  };

  const unreadNotifsCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="space-y-6">
      {/* Top Banner & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Waiter Dashboard</h1>
          <p className="text-[13px] text-zinc-500">
            Welcome back, <span className="font-semibold text-zinc-800">{session?.staffName}</span>. Manage your tables and customer orders.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* Refresh Orders Button */}
          <button
            type="button"
            onClick={loadOrders}
            disabled={loadingOrders}
            className="p-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition relative shadow-xs disabled:opacity-50 cursor-pointer"
            title="Refresh orders from database"
          >
            <ArrowClockwise className={`w-5 h-5 ${loadingOrders ? "animate-spin" : ""}`} />
          </button>

          {/* Notifications Button */}
          <button
            type="button"
            onClick={() => setShowNotifications(!showNotifications)}
            className="p-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition relative shadow-xs cursor-pointer"
            title="Notifications"
          >
            <Bell className="w-5 h-5" />
            {unreadNotifsCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadNotifsCount}
              </span>
            )}
          </button>

          {/* New Order Button */}
          <button
            onClick={onNewOrder}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90 shadow-sm cursor-pointer"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <ShoppingCart className="w-4 h-4" /> New Customer Order
          </button>
        </div>
      </div>

      {/* Database Error Banner */}
      {dbError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm shadow-xs flex items-center justify-between">
          <div>
            <p className="font-bold flex items-center gap-1.5">
              <WarningCircle className="w-5 h-5 text-red-600" /> Database Notice
            </p>
            <p className="text-xs text-red-600 mt-0.5">{dbError}</p>
          </div>
          <button
            onClick={loadOrders}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Notifications Drawer */}
      <AnimatePresence>
        {showNotifications && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100 mb-3">
              <h3 className="font-bold text-sm text-zinc-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-500" /> Notifications & Alerts
              </h3>
              <button
                onClick={() => setShowNotifications(false)}
                className="text-xs text-zinc-500 hover:text-zinc-800"
              >
                Close
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">No new notifications.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-2.5 rounded-lg text-xs border ${
                      n.is_read ? "bg-zinc-50 border-zinc-200/60" : "bg-amber-50/60 border-amber-200"
                    }`}
                  >
                    <p className="font-semibold text-zinc-900">{n.title}</p>
                    <p className="text-zinc-600 mt-0.5">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Metrics Cards (Calculated directly from authenticated waiter orders) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <MetricCard label="Total Orders" value={myOrders.length} />
        <MetricCard label="Active" value={activeOrders.length} accent="text-blue-600" />
        <MetricCard label="Preparing" value={preparingOrders.length} accent="text-amber-600" />
        <MetricCard label="Ready to Serve" value={readyOrders.length} accent="text-green-600" />
        <MetricCard label="Pending Bill" value={pendingBillOrders.length} accent="text-purple-600" />
        <MetricCard label="Completed" value={completedOrders.length} accent="text-zinc-500" />
      </div>

      {/* Section Title & Filter Tabs */}
      <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <SectionTitle>My Orders</SectionTitle>
          {/* Status Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {(
              [
                { label: "All Orders", value: "all" },
                { label: "Preparing", value: "preparing" },
                { label: "Ready", value: "ready" },
                { label: "Served", value: "served" },
                { label: "Completed", value: "completed" },
                { label: "Cancelled", value: "cancelled" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                onClick={() => setFilter(tab.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                  filter === tab.value
                    ? "bg-zinc-900 text-white shadow-xs"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Order List */}
        {loadingOrders ? (
          <div className="py-12 flex flex-col items-center justify-center text-zinc-400">
            <SpinnerGap className="w-8 h-8 animate-spin mb-2" />
            <p className="text-sm">Loading orders from database...</p>
          </div>
        ) : displayedOrders.length === 0 ? (
          <EmptyState
            icon={<Clock className="w-8 h-8" />}
            message={
              filter === "all"
                ? "No orders registered yet. Click 'New Customer Order' to create one."
                : `No orders found in '${filter}' status.`
            }
          />
        ) : (
          <div className="space-y-3">
            <AnimatePresence>
              {displayedOrders
                .slice()
                .sort((a, b) => b.createdAt - a.createdAt)
                .map((order) => {
                  const isDineIn = order.orderType !== "takeaway";
                  const canEdit =
                    !["ready", "served", "completed", "cancelled"].includes(order.status) &&
                    order.payment.status !== "paid";
                  const isPaid = order.payment.status === "paid";
                  const isEligibleForBillRequest =
                    ["preparing", "ready", "served"].includes(order.status) &&
                    order.bill.status === "none";

                  return (
                    <motion.div
                      key={order.id}
                      initial={reduce ? undefined : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduce ? undefined : { opacity: 0, y: -8 }}
                      className="bg-white rounded-xl border border-zinc-200 p-4 shadow-xs hover:border-zinc-300 transition"
                    >
                      {/* Top Header Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2.5">
                          <span className="font-bold text-zinc-900">{order.id}</span>
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium bg-zinc-100 text-zinc-700">
                            {isDineIn ? (
                              <>
                                <ForkKnife className="w-3.5 h-3.5" /> Table {order.tableNumber || order.table}
                              </>
                            ) : (
                              <>
                                <Bag className="w-3.5 h-3.5" /> Takeaway
                              </>
                            )}
                          </span>
                          <StatusBadge status={order.status} />
                          <BillBadge status={order.bill.status} />
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                              isPaid
                                ? "bg-green-100 text-green-700"
                                : "bg-zinc-100 text-zinc-600"
                            }`}
                          >
                            Payment: {order.payment.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-zinc-400">
                          <span>
                            {new Date(order.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <span>·</span>
                          <span>{elapsed(order.createdAt)}</span>
                        </div>
                      </div>

                      {/* Items details */}
                      <div className="text-sm text-zinc-700 mb-2">
                        <p className="font-medium text-zinc-900 mb-1">
                          {order.items.map((i) => `${i.qty}x ${i.name}`).join(", ")}
                        </p>
                        {order.items.some((i) => i.specialInstructions) && (
                          <div className="text-xs text-zinc-500 space-y-0.5 mt-1">
                            {order.items
                              .filter((i) => i.specialInstructions)
                              .map((i, idx) => (
                                <p key={idx} className="italic text-amber-800">
                                  ↳ {i.name}: {i.specialInstructions}
                                </p>
                              ))}
                          </div>
                        )}
                      </div>

                      {/* Notes if present */}
                      {order.notes && (
                        <p className="text-xs text-amber-700 bg-amber-50/60 border border-amber-200/60 rounded-md px-2.5 py-1 mb-3">
                          <span className="font-semibold">Note:</span> {order.notes}
                        </p>
                      )}

                      {/* Bottom action bar */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-100">
                        <div>
                          <p className="text-[11px] text-zinc-400 uppercase tracking-wider">Total Amount</p>
                          <p className="font-bold text-base text-zinc-900">{fmtETB(order.total)}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {/* Order Details Button */}
                          <button
                            type="button"
                            onClick={() => openOrderDetails(order)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 transition"
                            title="View full order details"
                          >
                            <Eye className="w-3.5 h-3.5" /> Details
                          </button>

                          {/* Edit Order action (for eligible orders) */}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => startEditingOrder(order)}
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-zinc-800 bg-amber-100 hover:bg-amber-200 transition shadow-2xs"
                              title="Modify items or add instructions"
                            >
                              <PencilSimple className="w-3.5 h-3.5" /> Edit Order
                            </button>
                          )}

                          {/* Mark Served action (when ready) */}
                          {order.status === "ready" && (
                            <button
                              type="button"
                              onClick={() => markServed(order.id)}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-green-100 text-green-800 hover:bg-green-200 transition flex items-center gap-1 shadow-2xs"
                            >
                              <CheckCircle className="w-4 h-4" /> Mark Served
                            </button>
                          )}

                          {/* Request Bill action */}
                          {isEligibleForBillRequest && (
                            <button
                              type="button"
                              disabled={requestingBillId === order.id}
                              onClick={() => handleRequestBill(order)}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-100 text-purple-800 hover:bg-purple-200 transition flex items-center gap-1 disabled:opacity-50"
                            >
                              <Receipt className="w-4 h-4" /> Request Bill
                            </button>
                          )}

                          {/* Pending Bill Request Indicator */}
                          {order.bill.status === "requested" && (
                            <span className="text-xs text-purple-700 bg-purple-50 px-2.5 py-1 rounded-md font-medium border border-purple-200">
                              Bill Requested (Pending Cashier)
                            </span>
                          )}

                          {/* View Official Bill (When approved or requested) */}
                          {(order.bill.status === "approved" || order.bill.status === "requested") && (
                            <button
                              type="button"
                              onClick={() => openOfficialBillModal(order)}
                              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 transition"
                            >
                              <Receipt className="w-3.5 h-3.5" /> View Official Bill
                            </button>
                          )}

                          {/* Release Table (When Dine-in and Paid) */}
                          {isDineIn && isPaid && (
                            <button
                              type="button"
                              disabled={releasingTableNum === (order.tableId ?? order.table)}
                              onClick={() => handleReleaseTable(order.tableId ?? order.table, order.tableNumber || String(order.table), order.id)}
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 transition border border-blue-200"
                              title="Customer has departed. Mark table as available."
                            >
                              <DoorOpen className="w-3.5 h-3.5" /> Release Table {order.tableNumber || order.table}
                            </button>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* 1. ORDER DETAILS VIEW MODAL (PART 3.1) */}
      {/* ───────────────────────────────────────────────────────────── */}
      <Modal
        open={!!selectedOrderDetails}
        onClose={() => setSelectedOrderDetails(null)}
        title={`Order Details — ${selectedOrderDetails?.id}`}
      >
        {selectedOrderDetails && (
          <div className="space-y-4">
            {/* Meta info */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 bg-zinc-50 rounded-xl border border-zinc-100 text-xs">
              <div>
                <span className="text-zinc-400 block">Type</span>
                <span className="font-semibold text-zinc-800 capitalize">
                  {selectedOrderDetails.orderType === "takeaway"
                    ? "Takeaway"
                    : `Table ${selectedOrderDetails.tableNumber || selectedOrderDetails.table}`}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Waiter</span>
                <span className="font-semibold text-zinc-800">{selectedOrderDetails.waiterName}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">Order Status</span>
                <div className="mt-0.5">
                  <StatusBadge status={selectedOrderDetails.status} />
                </div>
              </div>
              <div>
                <span className="text-zinc-400 block">Payment Status</span>
                <span className="font-semibold capitalize text-zinc-800 block mt-0.5">
                  {selectedOrderDetails.payment.status}
                </span>
              </div>
            </div>

            {/* Warning if preparing */}
            {selectedOrderDetails.status === "preparing" && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-800 flex items-center gap-2">
                <WarningCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Kitchen is actively preparing this order.</span>
              </div>
            )}

            {/* Ordered Items Table */}
            <div>
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                Ordered Items
              </p>
              <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                {selectedOrderDetails.items.map((item, idx) => (
                  <div key={idx} className="p-3 flex items-start justify-between bg-white text-xs">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-zinc-900">{item.qty}x</span>
                        <span className="font-semibold text-zinc-800 text-sm">{item.name}</span>
                        <span className="text-zinc-400">@{fmtETB(item.price)}</span>
                      </div>
                      {item.specialInstructions && (
                        <p className="text-amber-800 italic mt-0.5 ml-6">
                          ↳ Instructions: {item.specialInstructions}
                        </p>
                      )}
                    </div>
                    <span className="font-bold text-zinc-900 text-sm">
                      {fmtETB(item.price * item.qty)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Notes if present */}
            {selectedOrderDetails.notes && (
              <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-lg text-xs">
                <span className="font-bold text-amber-900">Notes: </span>
                <span className="text-amber-800">{selectedOrderDetails.notes}</span>
              </div>
            )}

            {/* Totals Summary */}
            <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-100 space-y-1.5 text-xs text-zinc-600">
              <div className="flex justify-between font-bold text-sm text-zinc-900 pt-1">
                <span>Calculated Total</span>
                <span className="text-amber-600">{fmtETB(selectedOrderDetails.total)}</span>
              </div>
            </div>

            {/* Status History Timeline */}
            <div>
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                Status History Audit Trail
              </p>
              {loadingHistory ? (
                <p className="text-xs text-zinc-400 py-2">Loading status history...</p>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {orderHistory.map((h, idx) => (
                    <div
                      key={idx}
                      className="p-2 rounded-lg bg-zinc-50 border border-zinc-200/70 text-xs flex justify-between items-center"
                    >
                      <div>
                        <span className="font-bold text-zinc-900 capitalize">{h.new_status}</span>
                        <span className="text-zinc-500 ml-2">by {h.changed_by}</span>
                        {h.notes && <p className="text-zinc-500 text-[11px] mt-0.5">{h.notes}</p>}
                      </div>
                      <span className="text-[11px] text-zinc-400">
                        {new Date(h.changed_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
              <div className="flex items-center gap-2">
                {/* Edit Button */}
                {!["completed", "cancelled"].includes(selectedOrderDetails.status) &&
                  selectedOrderDetails.payment.status !== "paid" && (
                    <button
                      type="button"
                      onClick={() => {
                        const o = selectedOrderDetails;
                        setSelectedOrderDetails(null);
                        startEditingOrder(o);
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-bold bg-amber-100 text-amber-900 hover:bg-amber-200 transition flex items-center gap-1"
                    >
                      <PencilSimple className="w-3.5 h-3.5" /> Edit Order
                    </button>
                  )}

                {/* Cancel Button */}
                {!["completed", "cancelled"].includes(selectedOrderDetails.status) &&
                  selectedOrderDetails.payment.status !== "paid" && (
                    <button
                      type="button"
                      onClick={() => {
                        const o = selectedOrderDetails;
                        setSelectedOrderDetails(null);
                        setCancellingOrder(o);
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-600 hover:bg-red-100 transition flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Cancel Order
                    </button>
                  )}

                {/* Release Table Button */}
                {selectedOrderDetails.orderType !== "takeaway" &&
                  selectedOrderDetails.payment.status === "paid" && (
                    <button
                      type="button"
                      onClick={() => {
                        handleReleaseTable(
                          selectedOrderDetails.tableId ?? selectedOrderDetails.table,
                          selectedOrderDetails.tableNumber || String(selectedOrderDetails.table)
                        );
                        setSelectedOrderDetails(null);
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 transition flex items-center gap-1"
                    >
                      <DoorOpen className="w-3.5 h-3.5" /> Release Table {selectedOrderDetails.tableNumber || selectedOrderDetails.table}
                    </button>
                  )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedOrderDetails(null)}
                className="px-4 py-2 rounded-lg font-bold text-zinc-700 text-xs bg-zinc-100 hover:bg-zinc-200 transition"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* 2. EDIT EXISTING ORDER MODAL (PART 3.2) */}
      {/* ───────────────────────────────────────────────────────────── */}
      <Modal
        open={!!editingOrder}
        onClose={() => setEditingOrder(null)}
        title={`Modify Order — ${editingOrder?.id}`}
      >
        {editingOrder && (
          <div className="space-y-4">
            {/* Warning if preparing */}
            {editingOrder.status === "preparing" && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 flex items-start gap-2">
                <WarningCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">⚠️ Warning: Kitchen is currently preparing this order!</span>
                  <p className="mt-0.5">
                    Modifying this order will immediately notify the Chef with an urgent modification alert.
                  </p>
                </div>
              </div>
            )}

            <p className="text-xs text-zinc-500">
              Adjust quantities, remove items, add new items, or edit special instructions.
            </p>

            {/* Current Items in Order */}
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {editItems.map((item, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/80 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex-1">
                      <span className="font-bold text-sm text-zinc-900">{item.name}</span>
                      <span className="text-zinc-500 ml-2">@{fmtETB(item.price)}</span>
                    </div>
                    {/* Stepper */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => changeEditQty(idx, -1)}
                        className="w-6 h-6 rounded bg-white border border-zinc-200 flex items-center justify-center hover:bg-zinc-100 font-bold"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center font-bold text-zinc-900">{item.qty}</span>
                      <button
                        type="button"
                        onClick={() => changeEditQty(idx, 1)}
                        className="w-6 h-6 rounded bg-white border border-zinc-200 flex items-center justify-center hover:bg-zinc-100 font-bold"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEditItem(idx)}
                        className="w-6 h-6 rounded bg-red-50 text-red-500 flex items-center justify-center hover:bg-red-100 ml-1"
                        title="Remove item"
                      >
                        <Trash className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Special Instruction Edit */}
                  <div>
                    {activeInstructionIdx === idx ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={item.specialInstructions || ""}
                          onChange={(e) => updateEditInstruction(idx, e.target.value)}
                          placeholder="e.g. Extra sauce, no tomato..."
                          className="flex-1 text-xs px-2 py-1 rounded border border-zinc-200 focus:outline-none focus:ring-1 focus:ring-amber-400"
                        />
                        <button
                          type="button"
                          onClick={() => setActiveInstructionIdx(null)}
                          className="px-2 py-1 rounded bg-zinc-900 text-white text-[11px] font-bold"
                        >
                          OK
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-zinc-500">
                        <span className="italic">
                          {item.specialInstructions
                            ? `Instruction: ${item.specialInstructions}`
                            : "No special instruction"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveInstructionIdx(idx)}
                          className="text-amber-700 hover:text-amber-800 font-semibold text-[11px] underline"
                        >
                          {item.specialInstructions ? "Edit" : "+ Add Instruction"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Add Another Menu Item */}
            <div className="p-3 rounded-xl border border-dashed border-zinc-300 bg-white">
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                + Add Another Item from Menu
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={selectedAddMenuItemId}
                  onChange={(e) => setSelectedAddMenuItemId(e.target.value)}
                  className="flex-1 text-xs p-2 rounded-lg border border-zinc-200 bg-white text-zinc-800"
                >
                  <option value="">Select menu item to add...</option>
                  {availableMenuItems.map((m) => (
                    <option key={m.id} value={String(m.id)}>
                      {m.name} — {fmtETB(m.price)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedAddMenuItemId}
                  onClick={addEditMenuItem}
                  className="px-3 py-2 rounded-lg bg-zinc-900 text-white font-bold text-xs hover:bg-zinc-800 transition disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Edit Notes */}
            <div>
              <label htmlFor="edit-order-notes" className="text-xs font-semibold text-zinc-700 block mb-1">
                Order Notes
              </label>
              <input
                id="edit-order-notes"
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Update general order notes..."
                className="w-full text-xs p-2 rounded-lg border border-zinc-200 focus:outline-none focus:ring-1 focus:ring-amber-400"
              />
            </div>

            {/* Recalculated Total */}
            <div className="flex justify-between items-center p-3 bg-zinc-50 rounded-xl border border-zinc-200">
              <span className="text-xs font-semibold text-zinc-600">New Order Total</span>
              <span className="font-bold text-base text-amber-600">
                {fmtETB(computeTotal(editItems))}
              </span>
            </div>

            {/* Buttons */}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="px-4 py-2.5 rounded-lg text-xs font-semibold text-zinc-600 bg-zinc-100 hover:bg-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingEdit || editItems.length === 0}
                onClick={handleSaveModifications}
                className="px-5 py-2.5 rounded-lg text-xs font-bold text-zinc-900 flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: "#FFC42E" }}
              >
                {isSavingEdit ? (
                  <>
                    <SpinnerGap className="w-4 h-4 animate-spin" /> Saving...
                  </>
                ) : (
                  <>Save & Notify Kitchen</>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* 3. CANCEL ORDER MODAL */}
      {/* ───────────────────────────────────────────────────────────── */}
      <Modal
        open={!!cancellingOrder}
        onClose={() => setCancellingOrder(null)}
        title={`Cancel Order — ${cancellingOrder?.id}`}
      >
        {cancellingOrder && (
          <div className="space-y-4">
            <p className="text-xs text-zinc-600">
              Are you sure you want to cancel order <span className="font-bold">{cancellingOrder.id}</span>?
              This action will notify the Chef and Cashier, release any assigned table, and record the cancellation reason in the audit log.
            </p>

            <div>
              <label htmlFor="cancel-order-reason" className="text-xs font-semibold text-zinc-700 block mb-1">
                Reason for Cancellation <span className="text-red-500">*</span>
              </label>
              <textarea
                id="cancel-order-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Customer changed mind, incorrect items entered, emergency..."
                className="w-full text-xs p-2.5 rounded-lg border border-zinc-200 focus:outline-none focus:ring-2 focus:ring-red-400 resize-none"
                rows={3}
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancellingOrder(null)}
                className="px-4 py-2.5 rounded-lg text-xs font-semibold text-zinc-600 bg-zinc-100 hover:bg-zinc-200"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={isCancelling || !cancelReason.trim()}
                onClick={handleConfirmCancel}
                className="px-5 py-2.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 transition disabled:opacity-50"
              >
                {isCancelling ? "Cancelling..." : "Confirm Cancellation"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* 4. OFFICIAL BILL VIEW MODAL (PART 4) */}
      {/* ───────────────────────────────────────────────────────────── */}
      <Modal
        open={!!viewBill}
        onClose={() => {
          setViewBill(null);
          setOfficialBill(null);
        }}
        title={`Official Customer Bill — ${viewBill?.id}`}
      >
        {viewBill && (
          <div className="space-y-4">
            <div className="flex justify-between items-center text-xs text-zinc-500 pb-2 border-b border-zinc-100">
              <span>
                {viewBill.orderType === "takeaway" ? "Takeaway" : `Table ${viewBill.tableNumber || viewBill.table}`} · Waiter: {viewBill.waiterName}
              </span>
              <span>{new Date(viewBill.createdAt).toLocaleDateString()}</span>
            </div>

            {loadingBill ? (
              <p className="text-xs text-zinc-400 py-4 text-center">Loading official bill data...</p>
            ) : officialBill ? (
              <div className="space-y-3">
                <div className="p-2.5 bg-zinc-50 rounded-lg border border-zinc-200 text-xs flex justify-between">
                  <span className="font-semibold text-zinc-700">Official Bill ID:</span>
                  <span className="font-bold text-zinc-900">#{officialBill.id}</span>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Line Items</p>
                  {(officialBill.bill_items || []).map((bi, idx) => (
                    <div key={idx} className="flex justify-between text-xs py-1 border-b border-zinc-100 last:border-0">
                      <span>{bi.quantity}x {bi.item_name}</span>
                      <span className="font-semibold text-zinc-900">{fmtETB(bi.line_total)}</span>
                    </div>
                  ))}
                </div>

                <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-100 space-y-1 text-xs text-zinc-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="font-semibold text-zinc-900">{fmtETB(officialBill.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-zinc-900 pt-1 border-t border-zinc-200">
                    <span>Total Amount</span>
                    <span className="text-amber-600">{fmtETB(officialBill.total_amount)}</span>
                  </div>
                </div>
              </div>
            ) : (
              /* Fallback to order items */
              <div className="space-y-3">
                <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Itemized Details</p>
                {viewBill.items.map((item, idx) => (
                  <div key={idx} className="flex justify-between text-sm py-1 border-b border-zinc-100 last:border-0">
                    <div className="flex-1">
                      <span className="font-medium text-zinc-800">{item.qty}x {item.name}</span>
                      {item.specialInstructions && (
                        <p className="text-xs text-zinc-500 italic">↳ {item.specialInstructions}</p>
                      )}
                    </div>
                    <span className="font-semibold text-zinc-900">{fmtETB(item.price * item.qty)}</span>
                  </div>
                ))}

                <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-100 space-y-1.5 text-xs text-zinc-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="font-semibold text-zinc-900">{fmtETB(viewBill.total)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-zinc-900 pt-2 border-t border-zinc-200">
                    <span>Total Amount Due</span>
                    <span className="text-amber-600">{fmtETB(viewBill.total)}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Role boundary notice */}
            <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-blue-800">
              <span className="font-bold">Role Notice:</span> Official bills and payment processing are handled exclusively by the Cashier. Present this bill to the customer for payment.
            </div>

            <div className="flex items-center justify-between pt-1 text-xs">
              <div>
                <span className="text-zinc-400 block">Bill Status</span>
                <BillBadge status={viewBill.bill.status} />
              </div>
              <div className="text-right">
                <span className="text-zinc-400 block">Payment Status</span>
                <span className="font-bold capitalize text-zinc-800">{viewBill.payment.status}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setViewBill(null);
                setOfficialBill(null);
              }}
              className="w-full py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90 mt-2"
              style={{ backgroundColor: "#FFC42E" }}
            >
              Done
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
