import { useState } from "react";
import { useStore } from "../store/store";
import type { Staff, Role } from "../types";
import { SectionTitle, Modal } from "../components/ui-bits";
import { Plus, Pencil, ShieldCheck, User } from "@phosphor-icons/react";
import { toast } from "sonner";
import { hashPassword } from "../lib/auth";

const ROLES: Role[] = ["waiter", "chef", "cashier", "admin"];

export default function AdminStaff() {
  const { state, dispatch } = useStore();
  const [editing, setEditing] = useState<Staff | null>(null);
  const [adding, setAdding] = useState(false);

  const [form, setForm] = useState({
    name: "",
    role: "waiter" as Role,
    username: "",
    password: "",
    phone: "",
  });

  const resetForm = () => {
    setForm({ name: "", role: "waiter", username: "", password: "", phone: "" });
    setAdding(false);
    setEditing(null);
  };

  const startEdit = (s: Staff) => {
    setEditing(s);
    setForm({ name: s.name, role: s.role, username: s.username, password: "", phone: s.phone });
  };

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error("Name is required"); return; }
    if (!form.username.trim()) { toast.error("Username is required"); return; }

    if (editing) {
      let pwd = editing.password;
      if (form.password && form.password.trim()) {
        pwd = await hashPassword(form.password.trim());
      }
      dispatch({
        type: "UPDATE_STAFF",
        staff: {
          ...editing,
          name: form.name.trim(),
          role: form.role,
          username: form.username.trim(),
          password: pwd,
          phone: form.phone.trim(),
        },
      });
      toast.success("Staff updated");
    } else {
      const rawPassword = form.password && form.password.trim() ? form.password.trim() : "sunny123";
      const hashedPassword = await hashPassword(rawPassword);
      const newStaff: Staff = {
        id: `s${Date.now()}`,
        name: form.name.trim(),
        role: form.role,
        username: form.username.trim(),
        password: hashedPassword,
        active: true,
        phone: form.phone.trim(),
      };
      dispatch({ type: "ADD_STAFF", staff: newStaff });
      toast.success("Staff member added");
    }
    resetForm();
  };

  const toggleActive = (id: string) => {
    dispatch({ type: "TOGGLE_ACTIVE", id });
    toast.success("Staff status toggled");
  };

  return (
    <div>
      <SectionTitle action={
        <button onClick={() => { resetForm(); setAdding(true); }} className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-zinc-900 transition hover:opacity-90" style={{ backgroundColor: "#FFC42E" }}>
          <Plus className="w-4 h-4" /> Add Staff
        </button>
      }>
        Staff Members ({state.staff.length})
      </SectionTitle>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {state.staff.map((s) => (
          <div key={s.id} className={`bg-white rounded-xl border p-4 shadow-sm ${s.active ? "border-zinc-200" : "border-zinc-200 opacity-60"}`}>
            <div className="flex items-start justify-between mb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center">
                  <User className="w-4 h-4 text-zinc-500" />
                </div>
                <div>
                  <p className="font-medium text-zinc-900 text-sm">{s.name}</p>
                  <p className="text-[13px] text-zinc-500">@{s.username}</p>
                </div>
              </div>
              <span className={`text-[13px] font-medium px-2 py-0.5 rounded-full capitalize ${
                s.role === "admin" ? "bg-purple-100 text-purple-800" :
                s.role === "chef" ? "bg-orange-100 text-orange-800" :
                s.role === "cashier" ? "bg-blue-100 text-blue-800" :
                "bg-green-100 text-green-800"
              }`}>
                {s.role}
              </span>
            </div>
            <p className="text-[13px] text-zinc-500 mb-3">{s.phone}</p>
            <div className="flex gap-2">
              <button onClick={() => startEdit(s)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 transition">
                <Pencil className="w-3 h-3" /> Edit
              </button>
              <button onClick={() => toggleActive(s.id)} className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition ${
                s.active ? "text-red-600 border border-red-200 hover:bg-red-50" : "text-green-600 border border-green-200 hover:bg-green-50"
              }`}>
                <ShieldCheck className="w-3 h-3" /> {s.active ? "Deactivate" : "Activate"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Add/Edit Modal */}
      <Modal open={adding || !!editing} onClose={resetForm} title={editing ? "Edit Staff" : "Add Staff Member"}>
        <div className="space-y-3">
          <div>
            <label htmlFor="staff-name" className="text-[13px] font-medium text-zinc-600">Full Name</label>
            <input id="staff-name" type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="staff-role" className="text-[13px] font-medium text-zinc-600">Role</label>
              <select id="staff-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm capitalize">
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="staff-phone" className="text-[13px] font-medium text-zinc-600">Phone</label>
              <input id="staff-phone" type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="staff-user" className="text-[13px] font-medium text-zinc-600">Username</label>
              <input id="staff-user" type="text" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" />
            </div>
            <div>
              <label htmlFor="staff-pass" className="text-[13px] font-medium text-zinc-600">Password</label>
              <input id="staff-pass" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm" placeholder={editing ? "Leave blank to keep current" : "sunny123"} />
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            <button onClick={handleSave} className="flex-1 py-2.5 rounded-lg font-bold text-zinc-900 text-sm transition hover:opacity-90" style={{ backgroundColor: "#FFC42E" }}>
              {editing ? "Update" : "Add Staff"}
            </button>
            <button onClick={resetForm} className="px-4 py-2.5 rounded-lg text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50">Cancel</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
