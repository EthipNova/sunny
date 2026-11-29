import { useState, useEffect } from "react";
import { waiterService } from "../services/waiterService";
import type { MenuItemDb, MenuCategoryDb, AddItemPayload } from "../types/database";
import { Modal, Spinner } from "../components/ui-bits";
import { fmtETB } from "../types";
import {
  Plus,
  Minus,
  Trash,
  User,
  Check,
  WarningCircle,
  SpinnerGap,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onClose: () => void;
  orderId: number;
  orderNumber: string;
  orderWaiterName: string | null | undefined;
  onSuccess: () => void | Promise<void>;
}

interface SelectedLineItem {
  menuItemId: number;
  name: string;
  price: number;
  quantity: number;
  specialInstructions?: string;
}

export default function WaiterAddItemsModal({
  open,
  onClose,
  orderId,
  orderNumber,
  orderWaiterName,
  onSuccess,
}: Props) {
  const [menuItems, setMenuItems] = useState<MenuItemDb[]>([]);
  const [categories, setCategories] = useState<MenuCategoryDb[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | "All">("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingMenu, setLoadingMenu] = useState(false);

  // Form inputs
  const [selectedItems, setSelectedItems] = useState<SelectedLineItem[]>([]);
  const [credential, setCredential] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleClose = () => {
    setCredential("");
    onClose();
  };

  // Load menu items and categories when the modal opens.
  useEffect(() => {
    if (!open) {
      setSelectedItems([]);
      setCredential("");
      setErrorMsg(null);
      return;
    }

    let active = true;
    async function loadData() {
      setLoadingMenu(true);
      setErrorMsg(null);
      const [itemsRes, catsRes] = await Promise.all([
        waiterService.fetchMenuItems(),
        waiterService.fetchCategories(),
      ]);

      if (active) {
        if (itemsRes.data) setMenuItems(itemsRes.data.filter((i) => i.is_available));
        if (catsRes.data) setCategories(catsRes.data);
        setLoadingMenu(false);
      }
    }

    loadData();
    return () => {
      active = false;
    };
  }, [open]);

  // Filtered menu items
  const filteredItems = menuItems.filter((item) => {
    const matchCat = selectedCategory === "All" || item.category_id === selectedCategory;
    const matchSearch =
      searchQuery.trim() === "" ||
      item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (item.description && item.description.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchCat && matchSearch;
  });

  const addItem = (item: MenuItemDb) => {
    setSelectedItems((prev) => {
      const idx = prev.findIndex((p) => p.menuItemId === item.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx].quantity += 1;
        return copy;
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          price: item.price,
          quantity: 1,
          specialInstructions: "",
        },
      ];
    });
  };

  const updateQuantity = (menuItemId: number, delta: number) => {
    setSelectedItems((prev) =>
      prev
        .map((p) => {
          if (p.menuItemId === menuItemId) {
            const nextQty = p.quantity + delta;
            return nextQty > 0 ? { ...p, quantity: nextQty } : null;
          }
          return p;
        })
        .filter((p): p is SelectedLineItem => p !== null)
    );
  };

  const updateInstructions = (menuItemId: number, text: string) => {
    setSelectedItems((prev) =>
      prev.map((p) => (p.menuItemId === menuItemId ? { ...p, specialInstructions: text } : p))
    );
  };

  const removeItem = (menuItemId: number) => {
    setSelectedItems((prev) => prev.filter((p) => p.menuItemId !== menuItemId));
  };

  const additionalSubtotal = selectedItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );

  const handleSubmit = async () => {
    if (submitting) return;

    if (selectedItems.length === 0) {
      toast.error("Please select at least one item to add.");
      return;
    }

    if (!credential) {
      toast.error("Enter your PIN to add items.");
      return;
    }

    const submittedCredential = credential;
    setCredential("");
    const payload: AddItemPayload[] = selectedItems.map((item) => ({
      menuItemId: item.menuItemId,
      quantity: item.quantity,
      specialInstructions: item.specialInstructions?.trim() || undefined,
    }));

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await waiterService.addItemsToOrder(orderId, payload, submittedCredential);

      if (res.error) {
        setErrorMsg(res.error.message);
        toast.error(res.error.message);
        return;
      }

      if (
        !res.data ||
        String(res.data.id) !== String(orderId) ||
        res.data.order_number !== orderNumber
      ) {
        const message = "The item addition response did not match this order.";
        setErrorMsg(message);
        toast.error(message);
        return;
      }

      await onSuccess();
      toast.success(`Items successfully added to Order ${orderNumber}!`);
      handleClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      toast.error(message);
    } finally {
      setCredential("");
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={`Add Items to Order ${orderNumber}`}
    >
      <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
            <WarningCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Waiter attribution comes from the existing order and is read-only. */}
        <div className="bg-zinc-50 rounded-xl p-3.5 border border-zinc-200">
          <label className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5 mb-1.5">
            <User className="w-3.5 h-3.5 text-zinc-600" />
            Order Waiter
          </label>
          <p className="text-sm font-semibold text-zinc-900">
            {orderWaiterName?.trim() || "Not recorded"}
          </p>
        </div>

        <div>
          <label htmlFor="add-items-credential" className="text-xs font-semibold text-zinc-800 block mb-1.5">
            Waiter PIN <span className="text-red-500">*</span>
          </label>
          <input
            id="add-items-credential"
            type="password"
            autoComplete="off"
            required
            value={credential}
            onChange={(event) => setCredential(event.target.value)}
            disabled={submitting}
            className="w-full py-2 px-3 rounded-lg border border-zinc-300 text-sm text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 disabled:opacity-60"
          />
        </div>

        {/* Menu Selection Area */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 mb-2">
            Select Menu Items to Add
          </h4>

          {/* Categories and Search */}
          <div className="flex flex-col sm:flex-row gap-2 mb-3">
            <div className="relative flex-1">
              <MagnifyingGlass className="w-4 h-4 absolute left-3 top-2.5 text-zinc-400" />
              <input
                type="text"
                placeholder="Search menu..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
              />
            </div>
            <div className="flex gap-1 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategory("All")}
                className={`px-2.5 py-1 text-xs rounded-lg font-medium whitespace-nowrap transition cursor-pointer ${
                  selectedCategory === "All"
                    ? "bg-zinc-900 text-white"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-2.5 py-1 text-xs rounded-lg font-medium whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === cat.id
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>

          {/* Menu Items Grid */}
          {loadingMenu ? (
            <div className="py-6 flex justify-center text-zinc-400">
              <Spinner />
            </div>
          ) : filteredItems.length === 0 ? (
            <p className="text-xs text-zinc-400 italic py-4 text-center">No available menu items found.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-1 border border-zinc-100 rounded-lg">
              {filteredItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between p-2 rounded-lg bg-zinc-50 border border-zinc-200/80 hover:border-amber-400 transition"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <p className="text-xs font-semibold text-zinc-900 truncate">{item.name}</p>
                    <p className="text-[11px] text-amber-600 font-medium">{fmtETB(item.price)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addItem(item)}
                    className="p-1.5 rounded-md bg-amber-400 text-zinc-900 hover:bg-amber-300 transition cursor-pointer shadow-xs shrink-0"
                    title="Add item"
                  >
                    <Plus className="w-3.5 h-3.5 font-bold" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Selected Items List */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              Items to Append ({selectedItems.length})
            </h4>
            {selectedItems.length > 0 && (
              <span className="text-xs font-bold text-amber-600">
                + {fmtETB(additionalSubtotal)} Subtotal
              </span>
            )}
          </div>

          {selectedItems.length === 0 ? (
            <div className="p-4 border border-dashed border-zinc-200 rounded-lg text-center text-xs text-zinc-400">
              Click &quot;+&quot; on any menu item above to add it to this order.
            </div>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {selectedItems.map((item) => (
                <div
                  key={item.menuItemId}
                  className="p-2.5 bg-white border border-zinc-200 rounded-lg shadow-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">{item.name}</p>
                      <p className="text-[11px] text-zinc-500">
                        {fmtETB(item.price)} &times; {item.quantity} = {fmtETB(item.price * item.quantity)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.menuItemId, -1)}
                        className="p-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-bold text-zinc-900 w-5 text-center">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.menuItemId, 1)}
                        className="p-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.menuItemId)}
                        className="p-1 rounded text-red-500 hover:bg-red-50 ml-1 cursor-pointer"
                        title="Remove"
                      >
                        <Trash className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    placeholder="Special instructions (e.g. extra spicy)..."
                    value={item.specialInstructions || ""}
                    onChange={(e) => updateInstructions(item.menuItemId, e.target.value)}
                    className="w-full text-xs px-2 py-1 rounded border border-zinc-200 bg-zinc-50 focus:outline-none focus:ring-1 focus:ring-amber-400"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal Action Buttons */}
        <div className="flex gap-2 pt-2 border-t border-zinc-100">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="flex-1 py-2.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting || selectedItems.length === 0 || credential.length === 0}
            className="flex-1 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
          >
            {submitting ? (
              <>
                <SpinnerGap className="w-4 h-4 animate-spin" />
                <span>Saving to Order...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 font-bold" />
                <span>Append {selectedItems.length} Item(s)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
