import { useState } from "react";
import { useStore } from "../store/store";
import { fmtETB, type MenuItem, type MenuCategory } from "../types";
import { SectionTitle, Modal } from "../components/ui-bits";
import { Plus, Pencil, Trash, Eye, EyeSlash } from "@phosphor-icons/react";
import { toast } from "sonner";

const CATEGORIES: MenuCategory[] = ["Burgers", "Sides", "Drinks"];

export default function AdminMenu() {
  const { state, dispatch } = useStore();
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: "",
    category: "Burgers" as MenuCategory,
    price: "",
    description: "",
    imageUrl: "",
  });

  const resetForm = () => {
    setForm({ name: "", category: "Burgers", price: "", description: "", imageUrl: "" });
    setAdding(false);
    setEditing(null);
  };

  const startEdit = (item: MenuItem) => {
    setEditing(item);
    setForm({ name: item.name, category: item.category, price: String(item.price), description: item.description, imageUrl: item.imageUrl || "" });
  };

  const handleSave = () => {
    if (!form.name.trim()) { toast.error("Name is required"); return; }
    const price = parseFloat(form.price);
    if (isNaN(price) || price <= 0) { toast.error("Valid price required"); return; }

    if (editing) {
      dispatch({
        type: "UPDATE_MENU",
        item: { ...editing, name: form.name, category: form.category, price, description: form.description, imageUrl: form.imageUrl || undefined },
      });
      toast.success("Menu item updated");
    } else {
      const newItem: MenuItem = {
        id: `m${Date.now()}`,
        name: form.name,
        category: form.category,
        price,
        description: form.description,
        imageUrl: form.imageUrl || undefined,
        available: true,
      };
      dispatch({ type: "ADD_MENU", item: newItem });
      toast.success("Menu item added");
    }
    resetForm();
  };

  const handleDelete = () => {
    if (deleteId) {
      dispatch({ type: "DELETE_MENU", id: deleteId });
      toast.success("Menu item deleted");
      setDeleteId(null);
    }
  };

  const toggleAvail = (id: string) => {
    dispatch({ type: "TOGGLE_AVAILABLE", id });
  };

  return (
    <div>
      <SectionTitle action={
        <button onClick={() => { setAdding(true); resetForm(); setAdding(true); }} className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-zinc-900 transition hover:opacity-90" style={{ backgroundColor: "#FFC42E" }}>
          <Plus className="w-4 h-4" /> Add Item
        </button>
      }>
        Menu Items ({state.menu.length})
      </SectionTitle>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200">
              <th className="text-left py-2 px-3 font-medium text-zinc-500">Item</th>
              <th className="text-left py-2 px-3 font-medium text-zinc-500 hidden sm:table-cell">Category</th>
              <th className="text-right py-2 px-3 font-medium text-zinc-500">Price</th>
              <th className="text-center py-2 px-3 font-medium text-zinc-500">Available</th>
              <th className="text-right py-2 px-3 font-medium text-zinc-500">Actions</th>
            </tr>
          </thead>
          <tbody>
            {state.menu.map((item) => (
              <tr key={item.id} className="border-b border-zinc-100 hover:bg-zinc-50">
                <td className="py-3 px-3">
                  <div className="flex items-center gap-3">
                    {item.imageUrl && <img src={item.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover" />}
                    <div>
                      <p className="font-medium text-zinc-900">{item.name}</p>
                      <p className="text-[13px] text-zinc-500 sm:hidden">{item.category}</p>
                    </div>
                  </div>
                </td>
                <td className="py-3 px-3 text-zinc-600 hidden sm:table-cell">{item.category}</td>
                <td className="py-3 px-3 text-right font-medium text-zinc-900">{fmtETB(item.price)}</td>
                <td className="py-3 px-3 text-center">
                  <button onClick={() => toggleAvail(item.id)} className={`p-1.5 rounded-lg transition ${item.available ? "bg-green-100 text-green-700" : "bg-zinc-200 text-zinc-500"}`}>
                    {item.available ? <Eye className="w-4 h-4" /> : <EyeSlash className="w-4 h-4" />}
                  </button>
                </td>
                <td className="py-3 px-3 text-right">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => startEdit(item)} className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-500">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => setDeleteId(item.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-500">
                      <Trash className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Modal */}
      <Modal open={adding || !!editing} onClose={resetForm} title={editing ? "Edit Item" : "Add Menu Item"}>
        <div className="space-y-3">
          <div>
            <label htmlFor="menu-name" className="text-[13px] font-medium text-zinc-600">Name</label>
            <input id="menu-name" type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="menu-cat" className="text-[13px] font-medium text-zinc-600">Category</label>
              <select id="menu-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as MenuCategory })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm">
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="menu-price" className="text-[13px] font-medium text-zinc-600">Price (ETB)</label>
              <input id="menu-price" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" />
            </div>
          </div>
          <div>
            <label htmlFor="menu-desc" className="text-[13px] font-medium text-zinc-600">Description</label>
            <textarea id="menu-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm resize-none" />
          </div>
          <div>
            <label htmlFor="menu-img" className="text-[13px] font-medium text-zinc-600">Image URL (optional)</label>
            <input id="menu-img" type="url" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" placeholder="https://..." />
          </div>
          <div className="flex gap-2 pt-2">
            <button onClick={handleSave} className="flex-1 py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90" style={{ backgroundColor: "#FFC42E" }}>
              {editing ? "Update" : "Add Item"}
            </button>
            <button onClick={resetForm} className="px-4 py-2.5 rounded-lg text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50">
              Cancel
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirm */}
      <Modal open={!!deleteId} onClose={() => setDeleteId(null)} title="Delete Menu Item">
        <p className="text-sm text-zinc-600 mb-4">Are you sure? This cannot be undone.</p>
        <div className="flex gap-2">
          <button onClick={handleDelete} className="flex-1 py-2.5 rounded-lg font-bold text-white text-sm bg-red-600 hover:bg-red-500 transition">
            Delete
          </button>
          <button onClick={() => setDeleteId(null)} className="px-4 py-2.5 rounded-lg text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50">
            Cancel
          </button>
        </div>
      </Modal>
    </div>
  );
}
