import { useState, useEffect, useCallback } from "react";
import { useStore } from "../store/store";
import type { Role } from "../types";
import { SectionTitle, Modal } from "../components/ui-bits";
import {
  Plus,
  Pencil,
  ShieldCheck,
  User,
  Key,
  Eye,
  EyeSlash,
  WarningCircle,
  ArrowsClockwise,
  Trash,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  AdminStaffService,
  type StaffProfileRecord,
} from "../services/adminStaffService";

const ROLES: Role[] = ["waiter", "chef", "cashier", "admin"];

export default function AdminStaff() {
  const { session } = useStore();
  const [staff, setStaff] = useState<StaffProfileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add / Edit state
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<StaffProfileRecord | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [form, setForm] = useState({
    full_name: "",
    username: "",
    email: "",
    password: "",
    role: "waiter" as Role,
    phone: "",
    is_active: true,
  });

  // Reset Password modal state
  const [resetTarget, setResetTarget] = useState<StaffProfileRecord | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Confirm Activate/Deactivate modal state
  const [toggleTarget, setToggleTarget] = useState<StaffProfileRecord | null>(null);

  // Confirm Remove Staff modal state
  const [removeTarget, setRemoveTarget] = useState<StaffProfileRecord | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const adminId = session?.staffId || "";

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await AdminStaffService.fetchStaff();
      setStaff(list);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  const resetForm = () => {
    setForm({
      full_name: "",
      username: "",
      email: "",
      password: "",
      role: "waiter",
      phone: "",
      is_active: true,
    });
    setFormError(null);
    setShowPassword(false);
    setAdding(false);
    setEditing(null);
  };

  const startEdit = (s: StaffProfileRecord) => {
    setEditing(s);
    setAdding(false);
    setFormError(null);
    setForm({
      full_name: s.full_name,
      username: s.username,
      email: s.email || "",
      password: "",
      role: s.role,
      phone: s.phone || "",
      is_active: s.is_active,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);

    try {
      if (editing) {
        const updated = await AdminStaffService.updateStaff(
          editing.id,
          {
            full_name: form.full_name,
            username: form.username,
            role: form.role,
            phone: form.phone,
            is_active: form.is_active,
          },
          adminId
        );
        toast.success(`Updated staff member "${updated.full_name}"`);
      } else {
        const created = await AdminStaffService.createStaff({
          full_name: form.full_name,
          username: form.username,
          email: form.email,
          password: form.password,
          role: form.role,
          phone: form.phone,
          is_active: form.is_active,
        });
        toast.success(`Created staff account "@${created.username}" (${created.role})`);
      }

      resetForm();
      await loadStaff();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget || submitting) return;
    setSubmitting(true);
    try {
      const nextActive = !toggleTarget.is_active;
      await AdminStaffService.toggleStaffActive(toggleTarget.id, nextActive, adminId);
      toast.success(
        `${toggleTarget.full_name} is now ${nextActive ? "Active" : "Inactive"}`
      );
      setToggleTarget(null);
      await loadStaff();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || submitting) return;
    setResetError(null);
    setSubmitting(true);
    try {
      await AdminStaffService.resetStaffPassword(resetTarget.id, newPassword);
      toast.success(`Password reset for @${resetTarget.username}`);
      setResetTarget(null);
      setNewPassword("");
      setShowResetPw(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setResetError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget || submitting) return;
    setRemoveError(null);
    setSubmitting(true);
    const targetId = removeTarget.id;
    const targetName = removeTarget.full_name;
    try {
      await AdminStaffService.removeStaff(targetId);
      setStaff((prev) => prev.filter((item) => item.id !== targetId));
      toast.success(`Removed staff member "${targetName}"`);
      setRemoveTarget(null);
      await loadStaff();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setRemoveError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <SectionTitle
        action={
          <div className="flex items-center gap-2">
            <button
              onClick={loadStaff}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-50 transition cursor-pointer"
            >
              <ArrowsClockwise className="w-3.5 h-3.5" /> Refresh
            </button>
            <button
              onClick={() => {
                resetForm();
                setAdding(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-bold text-zinc-900 transition hover:opacity-95 shadow-sm cursor-pointer"
              style={{ backgroundColor: "#FFC42E" }}
            >
              <Plus className="w-4 h-4 font-bold" /> Add Staff
            </button>
          </div>
        }
      >
        Staff Members ({staff.length})
      </SectionTitle>

      {loading ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-12 text-center">
          <div className="w-6 h-6 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-sm text-zinc-500 font-medium">Loading staff from Supabase...</p>
        </div>
      ) : loadError ? (
        <div className="bg-red-50 rounded-2xl border border-red-200 p-8 text-center">
          <WarningCircle className="w-8 h-8 text-red-500 mx-auto mb-2" />
          <h3 className="font-['Archivo'] font-bold text-base text-red-900 mb-1">
            Failed to Load Staff Records
          </h3>
          <p className="text-sm text-red-700 max-w-md mx-auto mb-4">{loadError}</p>
          <button
            onClick={loadStaff}
            className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 text-white hover:bg-red-700 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : staff.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 p-12 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto mb-3 text-zinc-400">
            <User className="w-6 h-6" />
          </div>
          <h3 className="font-['Archivo'] font-bold text-lg text-zinc-900 mb-1">
            No Staff Members Found
          </h3>
          <p className="text-sm text-zinc-500 max-w-sm mx-auto mb-5">
            Create staff accounts with assigned usernames, passwords, and roles.
          </p>
          <button
            onClick={() => {
              resetForm();
              setAdding(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-900 shadow-sm cursor-pointer"
            style={{ backgroundColor: "#FFC42E" }}
          >
            <Plus className="w-4 h-4 font-bold" /> Add First Staff Member
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto bg-white rounded-2xl border border-zinc-200 shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50/70">
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Staff Member</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Username</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Role</th>
                <th className="text-center py-3 px-4 font-semibold text-zinc-600">Status</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600 hidden md:table-cell">
                  Created
                </th>
                <th className="text-right py-3 px-4 font-semibold text-zinc-600">Actions</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr
                  key={s.id}
                  className={`border-b border-zinc-100 hover:bg-zinc-50/80 transition ${
                    !s.is_active ? "opacity-65" : ""
                  }`}
                >
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-zinc-100 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-zinc-500" />
                      </div>
                      <div>
                        <p className="font-semibold text-zinc-900">{s.full_name}</p>
                        <p className="text-xs text-zinc-500">{s.email}</p>
                        {s.phone && <p className="text-xs text-zinc-400">{s.phone}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-zinc-700">@{s.username}</td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${
                        s.role === "admin"
                          ? "bg-purple-100 text-purple-800"
                          : s.role === "chef"
                          ? "bg-orange-100 text-orange-800"
                          : s.role === "cashier"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-green-100 text-green-800"
                      }`}
                    >
                      {s.role}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-center">
                    <span
                      className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${
                        s.is_active
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-zinc-100 text-zinc-500 border border-zinc-200"
                      }`}
                    >
                      {s.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-zinc-500 hidden md:table-cell">
                    {s.created_at ? new Date(s.created_at).toLocaleDateString() : "—"}
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => startEdit(s)}
                        className="p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                        title="Edit details & role"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          setResetTarget(s);
                          setNewPassword("");
                          setResetError(null);
                        }}
                        className="p-2 rounded-lg text-amber-600 hover:text-amber-700 hover:bg-amber-50 transition cursor-pointer"
                        title="Reset password"
                      >
                        <Key className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setToggleTarget(s)}
                        disabled={s.id === adminId}
                        className={`p-2 rounded-lg transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                          s.is_active
                            ? "text-red-500 hover:bg-red-50"
                            : "text-emerald-600 hover:bg-emerald-50"
                        }`}
                        title={s.is_active ? "Deactivate account" : "Activate account"}
                      >
                        <ShieldCheck className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          setRemoveTarget(s);
                          setRemoveError(null);
                        }}
                        disabled={s.id === adminId}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        title={s.id === adminId ? "Cannot remove your own active admin account" : "Remove staff member"}
                        aria-label={`Remove ${s.full_name}`}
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

      {/* Add / Edit Staff Modal */}
      <Modal
        open={adding || !!editing}
        onClose={() => !submitting && resetForm()}
        title={editing ? `Edit Staff: ${editing.full_name}` : "Add New Staff Member"}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2">
              <WarningCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label htmlFor="staff-name" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
              Full Name <span className="text-red-500">*</span>
            </label>
            <input
              id="staff-name"
              type="text"
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              placeholder="e.g. Selam Tesfaye"
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="staff-user" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Username <span className="text-red-500">*</span>
              </label>
              <input
                id="staff-user"
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="e.g. cashier_selam"
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
              />
            </div>
            <div>
              <label htmlFor="staff-role" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Assigned Role <span className="text-red-500">*</span>
              </label>
              <select
                id="staff-role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm capitalize bg-white"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!editing && (
            <div>
              <label htmlFor="staff-email" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Email <span className="text-zinc-400 font-normal">(Optional — defaults to username@gmail.com)</span>
              </label>
              <input
                id="staff-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder={form.username ? `${form.username.trim().toLowerCase()}@gmail.com` : "e.g. abenu@gmail.com"}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
              />
            </div>
          )}

          {!editing && (
            <div>
              <label htmlFor="staff-pass" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                Initial Password <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <input
                  id="staff-pass"
                  type={showPassword ? "text" : "password"}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="Minimum 8 characters"
                  required
                  minLength={8}
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
                >
                  {showPassword ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="staff-phone" className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
              Phone <span className="text-zinc-400 font-normal">(Optional)</span>
            </label>
            <input
              id="staff-phone"
              type="text"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="0911-000-000"
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              id="staff-active"
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              className="rounded text-amber-500 focus:ring-amber-400"
            />
            <label htmlFor="staff-active" className="text-xs font-semibold text-zinc-700 cursor-pointer">
              Account Active (allow login and dashboard access)
            </label>
          </div>

          <div className="flex gap-2 pt-2 border-t border-zinc-100">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl font-bold text-zinc-900 text-sm transition hover:opacity-90 disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: "#FFC42E" }}
            >
              {submitting ? "Saving..." : editing ? "Save Changes" : "Create Staff Account"}
            </button>
            <button
              type="button"
              onClick={resetForm}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={!!resetTarget}
        onClose={() => !submitting && setResetTarget(null)}
        title={`Reset Password: @${resetTarget?.username}`}
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          {resetError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
              {resetError}
            </div>
          )}
          <p className="text-xs text-zinc-600">
            Set a new temporary password for <span className="font-bold">{resetTarget?.full_name}</span>.
          </p>
          <div className="relative">
            <input
              type={showResetPw ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 characters)"
              required
              minLength={8}
              className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-zinc-300 focus:ring-2 focus:ring-amber-400 outline-none text-sm"
            />
            <button
              type="button"
              onClick={() => setShowResetPw(!showResetPw)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
            >
              {showResetPw ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl font-bold text-zinc-900 text-sm cursor-pointer disabled:opacity-60"
              style={{ backgroundColor: "#FFC42E" }}
            >
              {submitting ? "Resetting..." : "Reset Password"}
            </button>
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Activate / Deactivate Confirmation Modal */}
      <Modal
        open={!!toggleTarget}
        onClose={() => !submitting && setToggleTarget(null)}
        title={toggleTarget?.is_active ? "Deactivate Staff Account" : "Activate Staff Account"}
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-700">
            Are you sure you want to{" "}
            <span className="font-bold">
              {toggleTarget?.is_active ? "deactivate" : "activate"}
            </span>{" "}
            <span className="font-bold">{toggleTarget?.full_name}</span> (@{toggleTarget?.username})?
          </p>
          {toggleTarget?.is_active && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              Deactivated staff members are immediately blocked from logging in and accessing any protected routes.
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleConfirmToggle}
              disabled={submitting}
              className={`flex-1 py-2.5 rounded-xl font-bold text-white text-sm cursor-pointer disabled:opacity-60 ${
                toggleTarget?.is_active ? "bg-red-600 hover:bg-red-500" : "bg-emerald-600 hover:bg-emerald-500"
              }`}
            >
              {submitting
                ? "Updating..."
                : toggleTarget?.is_active
                ? "Confirm Deactivate"
                : "Confirm Activate"}
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(null)}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>

      {/* Remove Staff Confirmation Modal */}
      <Modal
        open={!!removeTarget}
        onClose={() => !submitting && setRemoveTarget(null)}
        title="Remove Staff Member"
      >
        <div className="space-y-4">
          {removeError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2">
              <WarningCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{removeError}</span>
            </div>
          )}
          <p className="text-sm text-zinc-700">
            Are you sure you want to permanently remove{" "}
            <span className="font-bold">{removeTarget?.full_name}</span>{" "}
            (<span className="font-mono text-xs">@{removeTarget?.username}</span>,{" "}
            <span className="capitalize">{removeTarget?.role}</span>)?
          </p>
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 space-y-1">
            <p className="font-semibold">This action is permanent and cannot be undone.</p>
            <p>
              It will permanently remove their login access, profile record
              {removeTarget?.role === "waiter" ? ", and waiter_names entry" : ""}. Accounts with
              existing orders or payment history cannot be deleted and should be deactivated instead.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleConfirmRemove}
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl font-bold text-white text-sm bg-red-600 hover:bg-red-500 transition cursor-pointer disabled:opacity-60"
            >
              {submitting ? "Removing..." : "Confirm Remove"}
            </button>
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
