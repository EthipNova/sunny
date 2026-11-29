import { useState, useEffect, useCallback } from "react";
import { waiterService } from "../services/waiterService";
import type { OrderDetailResult } from "../types/database";
import { StatusBadge, SectionTitle, Spinner } from "../components/ui-bits";
import { fmtETB } from "../types";
import WaiterAddItemsModal from "./WaiterAddItemsModal";

function DbPaymentBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    unpaid: "bg-zinc-100 text-zinc-700 border border-zinc-200",
    partially_paid: "bg-amber-100 text-amber-800 border border-amber-200",
    paid: "bg-green-100 text-green-800 border border-green-200",
    refunded: "bg-purple-100 text-purple-800 border border-purple-200",
  };
  const colorClass = colors[status] || "bg-zinc-100 text-zinc-700 border border-zinc-200";
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold capitalize ${colorClass}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}
import {
  ArrowLeft,
  ArrowClockwise,
  Plus,
  User,
  Clock,
  WarningCircle,
  Receipt,
  ChatText,
  ForkKnife,
  CheckCircle,
  Bag,
} from "@phosphor-icons/react";
import { toast } from "sonner";

interface Props {
  orderId: number;
  onBack: () => void;
  onOrderUpdated?: () => void;
}

export default function WaiterOrderDetail({ orderId, onBack, onOrderUpdated }: Props) {
  const [detail, setDetail] = useState<OrderDetailResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await waiterService.fetchOrderDetail(orderId);
    setLoading(false);

    if (res.error) {
      setErrorMsg(res.error.message);
      toast.error(`Failed to load order: ${res.error.message}`);
    } else if (res.data) {
      setDetail(res.data);
    }
  }, [orderId]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const handleItemsAdded = async () => {
    await fetchDetail();
    if (onOrderUpdated) {
      await onOrderUpdated();
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center text-zinc-400 gap-3">
        <Spinner />
        <p className="text-sm">Loading order details...</p>
      </div>
    );
  }

  if (errorMsg || !detail) {
    return (
      <div className="max-w-2xl mx-auto py-12 px-4 text-center">
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm mb-4 flex items-center justify-center gap-2">
          <WarningCircle className="w-5 h-5 text-red-500 shrink-0" />
          <span>{errorMsg || "Order could not be loaded."}</span>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-800 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Order History</span>
        </button>
      </div>
    );
  }

  const { order, items, status_history, audit_entries, bill_state } = detail;
  const addItemsStatusAllowed =
    order.order_status === "placed" ||
    order.order_status === "accepted" ||
    order.order_status === "preparing";
  const hasOrderWaiterName = Boolean(order.waiter_name?.trim());
  const addItemsBlockReason = !addItemsStatusAllowed
    ? order.order_status === "ready"
      ? "Order is ready; items can no longer be added."
      : order.order_status === "served"
        ? "Order is served; items can no longer be added."
        : "Order is cancelled; items cannot be added."
    : !hasOrderWaiterName
      ? "Waiter name is not recorded for this order."
      : null;

  // Format timestamp in local / Addis Ababa display
  const createdDate = new Date(order.created_at);
  const formattedTime = createdDate.toLocaleString("en-US", {
    timeZone: "Africa/Addis_Ababa",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="space-y-6">
      {/* Top Header & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-200">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 transition cursor-pointer"
            title="Back to list"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">
                Order {order.order_number}
              </h1>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-zinc-100 font-semibold text-zinc-700 flex items-center gap-1">
                {order.order_type === "dine_in" ? (
                  <>
                    <ForkKnife className="w-3 h-3" /> Dine-in
                  </>
                ) : (
                  <>
                    <Bag className="w-3 h-3" /> Takeaway
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-zinc-500 mt-0.5 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>Created {formattedTime} (EAT / UTC+3)</span>
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchDetail}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 transition cursor-pointer"
            title="Refresh details"
          >
            <ArrowClockwise className="w-3.5 h-3.5 text-zinc-500" />
            <span>Refresh</span>
          </button>

          {!addItemsBlockReason ? (
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-900 text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 font-bold" />
              <span>Add Items</span>
            </button>
          ) : (
            <div className="text-[11px] bg-zinc-100 border border-zinc-200 text-zinc-600 px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5">
              <WarningCircle className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>{addItemsBlockReason}</span>
            </div>
          )}
        </div>
      </div>

      {/* Badges and Attribution Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white border border-zinc-200 rounded-xl shadow-xs">
          <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Order Status</p>
          <StatusBadge status={order.order_status} />
        </div>

        <div className="p-3.5 bg-white border border-zinc-200 rounded-xl shadow-xs">
          <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Payment Status</p>
          <DbPaymentBadge status={order.payment_status} />
        </div>

        <div className="p-3.5 bg-white border border-zinc-200 rounded-xl shadow-xs">
          <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Waiter Attribution</p>
          <div className="flex items-center gap-1.5">
            <User className="w-4 h-4 text-zinc-500" />
            <span className="text-sm font-bold text-zinc-900">
              {order.waiter_name ? order.waiter_name : <span className="text-zinc-400 font-normal italic">Not recorded</span>}
            </span>
          </div>
        </div>

        <div className="p-3.5 bg-white border border-zinc-200 rounded-xl shadow-xs">
          <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Bill Status</p>
          <span
            className={`text-xs px-2.5 py-1 rounded-full font-semibold inline-block ${
              bill_state.bill_requested_or_issued
                ? "bg-purple-100 text-purple-800 border border-purple-200"
                : "bg-zinc-100 text-zinc-600 border border-zinc-200"
            }`}
          >
            {bill_state.bill_requested_or_issued ? "Bill Requested / Issued" : "No Bill Generated"}
          </span>
        </div>
      </div>

      {/* Main Content Grid: Items & History */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Order Items */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-xl border border-zinc-200 p-5 shadow-xs">
            <SectionTitle>Line Items ({items.length})</SectionTitle>
            <div className="divide-y divide-zinc-100 mt-3">
              {items.map((item) => (
                <div key={item.id} className="py-3 flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-zinc-900">
                      <span className="text-amber-500 font-bold mr-1.5">{item.quantity}&times;</span>
                      {item.item_name}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {fmtETB(item.unit_price)} each
                    </p>
                    {item.special_instructions && (
                      <p className="text-xs text-amber-700 bg-amber-50/80 border border-amber-200/50 px-2 py-0.5 rounded-md inline-block mt-1">
                        Note: {item.special_instructions}
                      </p>
                    )}
                  </div>
                  <span className="text-sm font-bold text-zinc-900 shrink-0">
                    {fmtETB(item.line_total)}
                  </span>
                </div>
              ))}
            </div>

            {order.notes && (
              <div className="mt-4 pt-3 border-t border-zinc-100 text-xs text-zinc-600 flex items-start gap-1.5 bg-zinc-50 p-3 rounded-lg">
                <ChatText className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                <span><strong className="text-zinc-700">Order Notes:</strong> {order.notes}</span>
              </div>
            )}
          </div>

          {/* Status Progression History */}
          <div className="bg-white rounded-xl border border-zinc-200 p-5 shadow-xs">
            <SectionTitle>Status Progression History</SectionTitle>
            <div className="space-y-3 mt-3">
              {status_history.map((h) => {
                const hDate = new Date(h.changed_at);
                const hFormatted = hDate.toLocaleTimeString("en-US", {
                  timeZone: "Africa/Addis_Ababa",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                });
                return (
                  <div
                    key={h.id}
                    className="flex items-start gap-3 p-2.5 rounded-lg bg-zinc-50 border border-zinc-100"
                  >
                    <CheckCircle className="w-4 h-4 text-green-500 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-zinc-900 uppercase">
                          {h.new_status}
                        </span>
                        <span className="text-[11px] text-zinc-400 font-mono">
                          {hFormatted}
                        </span>
                      </div>
                      {h.notes && (
                        <p className="text-xs text-zinc-600 mt-0.5">{h.notes}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Audit Logs: Item Additions */}
          {audit_entries && audit_entries.length > 0 && (
            <div className="bg-white rounded-xl border border-zinc-200 p-5 shadow-xs">
              <SectionTitle>Item Addition Audit History</SectionTitle>
              <div className="space-y-2.5 mt-3">
                {audit_entries.map((a) => {
                  const aDate = new Date(a.created_at);
                  const aFormatted = aDate.toLocaleString("en-US", {
                    timeZone: "Africa/Addis_Ababa",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  });
                  const newVals = a.new_values as Record<string, unknown> | null;
                  const addedByName = (newVals?.added_by_name as string) || "Staff";
                  const addedItems = (newVals?.added_items as Array<{ item_name: string; quantity: number }>) || [];

                  return (
                    <div
                      key={a.id}
                      className="p-3 rounded-lg bg-amber-50/50 border border-amber-200/70 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold text-zinc-800 mb-1">
                        <span>Items Added by {addedByName}</span>
                        <span className="text-[11px] text-zinc-500 font-mono">{aFormatted}</span>
                      </div>
                      <div className="space-y-0.5 text-zinc-600">
                        {addedItems.map((ai, idx) => (
                          <p key={idx}>
                            + {ai.quantity}&times; {ai.item_name}
                          </p>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Col: Financial Summary Card */}
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-zinc-200 p-5 shadow-xs sticky top-6">
            <h3 className="font-['Archivo'] font-bold text-base text-zinc-900 pb-3 border-b border-zinc-100 mb-4 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-zinc-600" />
              Bill Calculation
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-zinc-600">
                <span>Subtotal</span>
                <span className="font-semibold text-zinc-900">{fmtETB(order.subtotal)}</span>
              </div>

              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount</span>
                  <span className="font-semibold">- {fmtETB(order.discount_amount)}</span>
                </div>
              )}

              <div className="flex justify-between text-zinc-600">
                <span>Tax</span>
                <span className="font-semibold text-zinc-900">{fmtETB(order.tax_amount)}</span>
              </div>

              <div className="flex justify-between text-zinc-600">
                <span>Service Charge</span>
                <span className="font-semibold text-zinc-900">{fmtETB(order.service_charge)}</span>
              </div>

              <div className="pt-3 border-t border-zinc-100 flex justify-between text-sm font-bold text-zinc-900">
                <span>Total Amount</span>
                <span className="text-amber-600 text-base">{fmtETB(order.total_amount)}</span>
              </div>
            </div>

            {/* Addition Status Notice */}
            <div className="mt-5 pt-4 border-t border-zinc-100">
              {!addItemsBlockReason ? (
                <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 text-xs text-amber-800 space-y-1.5">
                  <p className="font-bold flex items-center gap-1">
                    <Plus className="w-3.5 h-3.5 text-amber-600" /> Order Status Allows Item Additions
                  </p>
                  <p className="text-[11px] text-amber-700">
                    The database verifies the PIN and checks order eligibility when items are submitted.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsAddModalOpen(true)}
                    className="w-full mt-1 py-2 bg-amber-400 hover:bg-amber-300 text-zinc-900 font-bold rounded-md text-xs cursor-pointer shadow-xs transition"
                  >
                    Append Items Now
                  </button>
                </div>
              ) : (
                <div className="p-3 bg-zinc-50 rounded-lg border border-zinc-200 text-xs text-zinc-500 space-y-1">
                  <p className="font-semibold text-zinc-700">Additions Not Permitted</p>
                  <p className="text-[11px]">{addItemsBlockReason}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Controlled Item Addition Modal */}
      {isAddModalOpen && (
        <WaiterAddItemsModal
          open={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          orderId={order.id}
          orderNumber={order.order_number}
          orderWaiterName={order.waiter_name}
          onSuccess={handleItemsAdded}
        />
      )}
    </div>
  );
}
