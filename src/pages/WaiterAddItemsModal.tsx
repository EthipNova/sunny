import { useState, useEffect, useCallback } from "react";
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
  onSuccess: () => void;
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
  onSuccess,
}: Props) {
  const [menuItems, setMenuItems] = useState<MenuItemDb[]>([]);
  const [categories, setCategories] = useState<MenuCategoryDb[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | "All">("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingMenu, setLoadingMenu] = useState(false);

  // Form inputs
  const [selectedItems, setSelectedItems] = useState<SelectedLineItem[]>([]);
  const [waiterName, setWaiterName] = useState("");
  const [activeWaiterNames, setActiveWaiterNames] = useState<string[]>([]);
  const [loadingNames, setLoadingNames] = useState(false);
  const [namesError, setNamesError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadNames = useCallback(async () => {
    setLoadingNames(true);
    setNamesError(null);
    const res = await waiterService.fetchActiveWaiterNames();
    if (res.error) {
      setNamesError(res.error.message);
      setActiveWaiterNames([]);
    } else if (res.data) {
      setActiveWaiterNames(res.data);
    }
    setLoadingNames(false);
  }, []);

  // Load menu items, categories, and active waiter names when modal opens
  useEffect(() => {
    if (!open) {
      setSelectedItems([]);
      setWaiterName("");
      setErrorMsg(null);
      setNamesError(null);
      return;
    }

    let active = true;
    async function loadData() {
      setLoadingMenu(true);
      setLoadingNames(true);
      setErrorMsg(null);
      setNamesError(null);
      const [itemsRes, catsRes, namesRes] = await Promise.all([
        waiterService.fetchMenuItems(),
        waiterService.fetchCategories(),
        waiterService.fetchActiveWaiterNames(),
      ]);

      if (active) {
        if (itemsRes.data) setMenuItems(itemsRes.data.filter((i) => i.is_available));
        if (catsRes.data) setCategories(catsRes.data);
        if (namesRes.error) {
          setNamesError(namesRes.error.message);
        } else if (namesRes.data) {
          setActiveWaiterNames(namesRes.data);
        }
        setLoadingMenu(false);
        setLoadingNames(false);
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

    const cleanName = waiterName.trim();
    if (!cleanName) {
      toast.error("Please select your name for order attribution.");
      return;
    }

    if (cleanName.toLowerCase() === "not recorded") {
      toast.error('The waiter name "Not recorded" is reserved and cannot be used.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    const payload: AddItemPayload[] = selectedItems.map((item) => ({
      menuItemId: item.menuItemId,
      quantity: item.quantity,
      specialInstructions: item.specialInstructions?.trim() || undefined,
    }));

    const res = await waiterService.addItemsToOrder(orderId, payload, cleanName);

    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error.message);
      toast.error(`Failed to add items: ${res.error.message}`);
      return;
    }

    toast.success(`Items successfully added to Order ${orderNumber}!`);
    onSuccess();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Add Items to Order ${orderNumber}`}
    >
      <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
            <WarningCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Waiter Name Select (Required from Supabase-Managed List) */}
        <div className="bg-zinc-50 rounded-xl p-3.5 border border-zinc-200">
          <label htmlFor="add-waiter-name-select" className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5 mb-1.5">
            <User className="w-3.5 h-3.5 text-zinc-600" />
            Your Name (Server Attribution) <span className="text-red-500">*</span>
          </label>

          {loadingNames ? (
            <div className="py-2 flex items-center gap-2 text-xs text-zinc-500">
              <SpinnerGap className="w-3.5 h-3.5 animate-spin text-amber-500" />
              <span>Loading staff names from database...</span>
            </div>
          ) : namesError ? (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
              <span>Failed to load staff list: {namesError}</span>
              <button
                type="button"
                onClick={loadNames}
                className="px-2 py-0.5 bg-red-600 text-white rounded text-xs hover:bg-red-700 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : activeWaiterNames.length === 0 ? (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
              <p className="font-semibold">No waiter names are set up yet.</p>
              <p className="mt-0.5">Ask the manager to add them in Supabase.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <select
                id="add-waiter-name-select"
                value={waiterName}
                onChange={(e) => setWaiterName(e.target.value)}
                className="w-full py-2 px-3 rounded-lg border border-zinc-300 text-sm font-medium text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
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
                <span className="text-[10px] uppercase font-semibold text-zinc-400 block mb-1">
                  Tap to select your name:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeWaiterNames.map((name) => {
                    const isSelected = waiterName === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setWaiterName(name)}
                        className={`text-xs px-2.5 py-1 rounded-md font-medium transition cursor-pointer flex items-center gap-1 ${
                          isSelected
                            ? "bg-zinc-900 text-white"
                            : "bg-white text-zinc-700 hover:bg-zinc-200 border border-zinc-200"
                        }`}
                      >
                        <span>{name}</span>
                        {isSelected && <Check className="w-3 h-3 text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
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
            onClick={onClose}
            disabled={submitting}
            className="flex-1 py-2.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting || selectedItems.length === 0 || !waiterName.trim() || activeWaiterNames.length === 0}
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
