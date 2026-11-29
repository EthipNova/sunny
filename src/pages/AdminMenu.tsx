import { useState, useEffect, useRef } from "react";
import { fmtETB } from "../types";
import { SectionTitle, Modal } from "../components/ui-bits";
import { Plus, Pencil, Trash, Eye, EyeSlash, UploadSimple, Link, Image as ImageIcon, WarningCircle, CheckCircle } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminMenuService, type DishRecord, type MenuCategoryOption } from "../services/adminMenuService";
import { useStore } from "../store/store";

export default function AdminMenu() {
  const { session } = useStore();
  const [dishes, setDishes] = useState<DishRecord[]>([]);
  const [categories, setCategories] = useState<MenuCategoryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Form states
  const [editing, setEditing] = useState<DishRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleteDish, setDeleteDish] = useState<DishRecord | null>(null);

  // Dish fields
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState<number>(1);
  const [price, setPrice] = useState("");
  const [description, setDescription] = useState("");
  const [isAvailable, setIsAvailable] = useState(true);

  // Image handling
  const [imageMode, setImageMode] = useState<"upload" | "url">("upload");
  const [imageUrl, setImageUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const adminId = session?.staffId || "315cc137-3e12-4eeb-9f0f-2f7dff179704";

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [cats, items] = await Promise.all([
        AdminMenuService.fetchCategories(),
        AdminMenuService.fetchDishes(),
      ]);
      setCategories(cats);
      setDishes(items);
      if (cats.length > 0 && !cats.some((c) => c.id === categoryId)) {
        setCategoryId(cats[0].id);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(msg);
      toast.error("Failed to load menu: " + msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const resetForm = () => {
    setName("");
    setCategoryId(categories[0]?.id || 1);
    setPrice("");
    setDescription("");
    setIsAvailable(true);
    setImageMode("upload");
    setImageUrl("");
    setSelectedFile(null);
    setPreviewUrl("");
    setValidationError(null);
    setAdding(false);
    setEditing(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const startEdit = (dish: DishRecord) => {
    setEditing(dish);
    setName(dish.name);
    setCategoryId(dish.category_id || categories[0]?.id || 1);
    setPrice(String(dish.price));
    setDescription(dish.description || "");
    setIsAvailable(dish.is_available);
    setImageUrl(dish.image_url || "");
    setPreviewUrl(dish.image_url || "");
    setImageMode(dish.image_url.startsWith("data:") || dish.image_url.includes("supabase.co") ? "upload" : "url");
    setSelectedFile(null);
    setValidationError(null);
    setAdding(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate type
    const valid = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!valid.includes(file.type)) {
      setValidationError("Invalid file format. Please select a JPG, PNG, or WebP image.");
      return;
    }

    // Validate size (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      setValidationError("File is too large. Image size must be under 5 MB.");
      return;
    }

    setValidationError(null);
    setSelectedFile(file);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
  };

  const handleUrlChange = (val: string) => {
    setImageUrl(val);
    setValidationError(null);
    if (val.trim()) {
      setPreviewUrl(val.trim());
    } else {
      setPreviewUrl("");
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    // 1. Validation: Name
    if (!name.trim()) {
      setValidationError("Dish name is required.");
      return;
    }

    // 2. Validation: Category
    if (!categoryId) {
      setValidationError("Please select a dish category.");
      return;
    }

    // 3. Validation: Price
    const numericPrice = parseFloat(price);
    if (isNaN(numericPrice) || numericPrice <= 0) {
      setValidationError("Price must be a valid number greater than 0 ETB.");
      return;
    }

    // 4. MANDATORY Image Validation: Either an uploaded file, a provided URL, or an existing image (when editing)
    let finalImageUrl = "";

    if (imageMode === "upload") {
      if (selectedFile) {
        // Will upload below
      } else if (editing && editing.image_url) {
        finalImageUrl = editing.image_url;
      } else {
        setValidationError("Dish image is mandatory. Please choose an image file from your device.");
        return;
      }
    } else {
      if (!imageUrl.trim()) {
        setValidationError("Dish image is mandatory. Please enter a valid image URL.");
        return;
      }
      try {
        new URL(imageUrl.trim());
        finalImageUrl = imageUrl.trim();
      } catch {
        setValidationError("Please enter a valid, well-formed image URL (e.g. https://example.com/dish.jpg).");
        return;
      }
    }

    setSubmitting(true);

    try {
      let uploadedStoragePath: string | undefined;

      // If a file was selected, upload it to Supabase Storage
      if (selectedFile) {
        const uploadRes = await AdminMenuService.uploadDishImage(selectedFile);
        finalImageUrl = uploadRes.url;
        uploadedStoragePath = uploadRes.path;
      }

      if (editing) {
        // Update existing dish
        const updated = await AdminMenuService.updateDish(
          editing.id,
          {
            name: name.trim(),
            category_id: categoryId,
            price: numericPrice,
            description: description.trim(),
            image_url: finalImageUrl,
            is_available: isAvailable,
            uploadedStoragePath,
          },
          adminId
        );

        toast.success(`Dish "${updated.name}" updated successfully`);
      } else {
        // Create new dish
        const created = await AdminMenuService.createDish(
          {
            name: name.trim(),
            category_id: categoryId,
            price: numericPrice,
            description: description.trim(),
            image_url: finalImageUrl,
            is_available: isAvailable,
            uploadedStoragePath,
          },
          adminId
        );

        toast.success(`Dish "${created.name}" created and added to menu`);
      }

      resetForm();
      await loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg || "Failed to save dish. Please check database permissions.");
      toast.error(msg || "Operation failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAvail = async (dish: DishRecord) => {
    try {
      const newStatus = await AdminMenuService.toggleAvailability(dish.id, dish.is_available, adminId);
      setDishes((prev) =>
        prev.map((d) => (d.id === dish.id ? { ...d, is_available: newStatus } : d))
      );
      toast.success(`${dish.name} is now ${newStatus ? "Available" : "Unavailable"}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error("Failed to update status: " + msg);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteDish || submitting) return;
    setSubmitting(true);
    try {
      const res = await AdminMenuService.deleteDish(deleteDish.id, adminId);
      toast.success(res.message);
      if (res.imageCleanupError) {
        toast.warning(res.imageCleanupError);
      }
      setDeleteDish(null);
      await loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error("Failed to delete dish: " + msg);
    } finally {
      setSubmitting(false);
    }
  };

  const getCategoryName = (catId: number | null) => {
    if (!catId) return "Uncategorized";
    const found = categories.find((c) => c.id === catId);
    return found ? found.name : `Category #${catId}`;
  };

  return (
    <div>
      <SectionTitle
        action={
          <button
            onClick={() => {
              resetForm();
              setAdding(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-bold text-zinc-900 transition hover:opacity-95 shadow-sm cursor-pointer"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <Plus className="w-4 h-4 font-bold" /> Add New Dish
          </button>
        }
      >
        Menu Items ({dishes.length})
      </SectionTitle>

      {loading ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-12 text-center">
          <div className="w-6 h-6 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-sm text-zinc-500 font-medium">Loading dishes from database...</p>
        </div>
      ) : loadError ? (
        <div className="bg-red-50 rounded-2xl border border-red-200 p-8 text-center">
          <WarningCircle className="w-8 h-8 text-red-500 mx-auto mb-2" />
          <h3 className="font-['Archivo'] font-bold text-base text-red-900 mb-1">
            Failed to Load Menu from Supabase
          </h3>
          <p className="text-sm text-red-700 max-w-md mx-auto mb-4">{loadError}</p>
          <button
            onClick={loadData}
            className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 text-white hover:bg-red-700 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : dishes.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 p-12 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto mb-3 text-zinc-400">
            <ImageIcon className="w-6 h-6" />
          </div>
          <h3 className="font-['Archivo'] font-bold text-lg text-zinc-900 mb-1">No Menu Items Found</h3>
          <p className="text-sm text-zinc-500 max-w-sm mx-auto mb-5">
            The menu is currently empty. Click below to add your first handcrafted burger, side, or beverage.
          </p>
          <button
            onClick={() => {
              resetForm();
              setAdding(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-900 shadow-sm cursor-pointer"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <Plus className="w-4 h-4 font-bold" /> Add First Dish
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto bg-white rounded-2xl border border-zinc-200 shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50/70">
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Dish</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600 hidden sm:table-cell">Category</th>
                <th className="text-right py-3 px-4 font-semibold text-zinc-600">Price</th>
                <th className="text-center py-3 px-4 font-semibold text-zinc-600">Status</th>
                <th className="text-right py-3 px-4 font-semibold text-zinc-600">Actions</th>
              </tr>
            </thead>
            <tbody>
              {dishes.map((dish) => (
                <tr key={dish.id} className="border-b border-zinc-100 hover:bg-zinc-50/80 transition">
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      {dish.image_url ? (
                        <img
                          src={dish.image_url}
                          alt={dish.name}
                          className="w-12 h-12 rounded-xl object-cover border border-zinc-200 shrink-0 bg-zinc-100"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = "none";
                          }}
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-400 shrink-0">
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      )}
                      <div>
                        <p className="font-semibold text-zinc-900">{dish.name}</p>
                        {dish.description && (
                          <p className="text-xs text-zinc-500 line-clamp-1 max-w-xs">{dish.description}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 hidden sm:table-cell">
                    <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-100 text-zinc-700">
                      {dish.category_name || getCategoryName(dish.category_id)}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-bold text-zinc-900">
                    {fmtETB(dish.price)}
                  </td>
                  <td className="py-3.5 px-4 text-center">
                    <button
                      onClick={() => handleToggleAvail(dish)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer transition ${
                        dish.is_available
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                          : "bg-zinc-100 text-zinc-500 border border-zinc-200 hover:bg-zinc-200"
                      }`}
                    >
                      {dish.is_available ? (
                        <>
                          <Eye className="w-3.5 h-3.5" /> Available
                        </>
                      ) : (
                        <>
                          <EyeSlash className="w-3.5 h-3.5" /> Unavailable
                        </>
                      )}
                    </button>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => startEdit(dish)}
                        className="p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                        title="Edit dish"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setDeleteDish(dish)}
                        className="p-2 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 transition cursor-pointer"
                        title="Delete dish"
                        aria-label={`Delete ${dish.name}`}
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Dish Modal */}
      <Modal
        open={adding || !!editing}
        onClose={resetForm}
        title={editing ? `Edit Dish: ${editing.name}` : "Add New Dish"}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {validationError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2">
              <WarningCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
              Dish Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sunny Special Cheeseburger"
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 focus:ring-2 focus:ring-amber-400 outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Category <span className="text-red-500">*</span>
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 focus:ring-2 focus:ring-amber-400 outline-none bg-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Price in ETB <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="250.00"
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 focus:ring-2 focus:ring-amber-400 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
              Description <span className="text-zinc-400 font-normal">(Optional)</span>
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detailed ingredients and preparation details..."
              className="w-full px-3.5 py-2 rounded-xl border border-zinc-300 text-sm text-zinc-900 focus:ring-2 focus:ring-amber-400 outline-none resize-none"
            />
          </div>

          {/* Mandatory Dish Image Section */}
          <div className="border border-zinc-200 rounded-xl p-3.5 bg-zinc-50/50 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-zinc-800 uppercase tracking-wider flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-amber-600" />
                Dish Image <span className="text-red-500">* (Required)</span>
              </label>
              <div className="flex items-center gap-1 bg-zinc-200/70 p-0.5 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setImageMode("upload")}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    imageMode === "upload" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  Device Upload
                </button>
                <button
                  type="button"
                  onClick={() => setImageMode("url")}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    imageMode === "url" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  Image URL
                </button>
              </div>
            </div>

            {imageMode === "upload" ? (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/jpg"
                  onChange={handleFileChange}
                  className="hidden"
                  id="dish-file-input"
                />
                <label
                  htmlFor="dish-file-input"
                  className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-zinc-300 rounded-xl hover:border-amber-400 hover:bg-amber-50/30 transition cursor-pointer text-center bg-white"
                >
                  <UploadSimple className="w-6 h-6 text-zinc-400 mb-1" />
                  <p className="text-xs font-semibold text-zinc-700">
                    {selectedFile ? selectedFile.name : "Click to select image from your device"}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-0.5">JPG, PNG, WebP up to 5MB</p>
                </label>
              </div>
            ) : (
              <div>
                <div className="relative">
                  <Link className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    placeholder="https://images.unsplash.com/... or Supabase storage URL"
                    className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-zinc-300 text-xs text-zinc-900 focus:ring-2 focus:ring-amber-400 outline-none bg-white"
                  />
                </div>
              </div>
            )}

            {/* Image Preview */}
            {previewUrl && (
              <div className="flex items-center gap-3 pt-2 border-t border-zinc-200">
                <img
                  src={previewUrl}
                  alt="Preview"
                  className="w-16 h-16 rounded-xl object-cover border border-zinc-300 bg-white shrink-0"
                  onError={() => {
                    setValidationError("The image could not be loaded from the provided preview source.");
                  }}
                />
                <div className="text-xs text-zinc-500">
                  <span className="font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> Image attached
                  </span>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    {imageMode === "upload" && selectedFile ? `File: ${(selectedFile.size / 1024).toFixed(0)} KB` : "URL source validated"}
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="is-avail"
              checked={isAvailable}
              onChange={(e) => setIsAvailable(e.target.checked)}
              className="rounded text-amber-500 focus:ring-amber-400"
            />
            <label htmlFor="is-avail" className="text-xs font-semibold text-zinc-700 cursor-pointer">
              Mark this dish as immediately available to diners
            </label>
          </div>

          <div className="flex items-center gap-2 pt-3 border-t border-zinc-100">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-3 rounded-xl font-bold text-zinc-900 text-sm transition hover:opacity-95 shadow-sm disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: "#FFC42E" }}
            >
              {submitting ? "Saving Dish..." : editing ? "Update Dish" : "Create Dish"}
            </button>
            <button
              type="button"
              onClick={resetForm}
              disabled={submitting}
              className="px-4 py-3 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Permanent Delete Confirmation Modal */}
      <Modal
        open={!!deleteDish}
        onClose={() => !submitting && setDeleteDish(null)}
        title="Delete Dish Permanently"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-700 leading-relaxed">
            Are you sure you want to permanently delete{" "}
            <span className="font-bold text-zinc-900">"{deleteDish?.name}"</span>?
          </p>
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs">
            <p className="font-bold mb-1">Permanent Deletion Warning</p>
            <p>
              This action is permanent and cannot be undone. The dish will be removed from the menu
              and will no longer appear to customers or staff. Historical order and bill records
              remain preserved.
            </p>
          </div>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={handleDeleteConfirm}
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl font-bold text-white text-sm bg-red-600 hover:bg-red-500 transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Deleting...</span>
                </>
              ) : (
                <span>Confirm Delete</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setDeleteDish(null)}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
