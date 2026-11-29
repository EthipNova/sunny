import { useState, useEffect, useCallback } from "react";
import { SectionTitle, Modal } from "../components/ui-bits";
import { BRAND_GOLD } from "../types";
import {
  Key,
  User,
  Eye,
  EyeSlash,
  WarningCircle,
  CheckCircle,
  ArrowsClockwise,
  ShieldCheck,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  AdminStaffService,
  validateStaffPassword,
  type StaffProfileRecord,
} from "../services/adminStaffService";

export default function AdminStaffPasswords() {
  const [staff, setStaff] = useState<StaffProfileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedStaff, setSelectedStaff] = useState<StaffProfileRecord | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadEligibleStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await AdminStaffService.fetchEligibleStaffForPasswordManagement();
      setStaff(list);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEligibleStaff();
  }, [loadEligibleStaff]);

  const openModal = (member: StaffProfileRecord) => {
    setSelectedStaff(member);
    setNewPassword("");
    setConfirmPassword("");
    setShowNew(false);
    setShowConfirm(false);
    setConfirming(false);
    setFormError(null);
  };

  const closeModal = () => {
    if (submitting) return;
    setSelectedStaff(null);
    setConfirming(false);
    setFormError(null);
  };

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const passErr = validateStaffPassword(newPassword);
    if (passErr) {
      setFormError(passErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError("New password and confirmation do not match.");
      return;
    }
    setConfirming(true);
  };

  const handleSubmitPasswordChange = async () => {
    if (!selectedStaff || submitting) return;
    setSubmitting(true);
    setFormError(null);

    try {
      await AdminStaffService.resetStaffPassword(
        selectedStaff.id,
        newPassword,
        confirmPassword
      );
      const msg = `Password updated successfully for ${selectedStaff.full_name} (${selectedStaff.role}).`;
      setSuccessMsg(msg);
      toast.success(msg);
      setSelectedStaff(null);
      setConfirming(false);
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      setConfirming(false);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <SectionTitle
        action={
          <button
            onClick={loadEligibleStaff}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-50 transition cursor-pointer"
          >
            <ArrowsClockwise className="w-3.5 h-3.5" /> Refresh
          </button>
        }
      >
        Staff Password Management ({staff.length})
      </SectionTitle>

      <div className="mb-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <p>
          Manage login passwords for existing <strong>Waiter</strong>, <strong>Chef</strong>, and{" "}
          <strong>Cashier</strong> accounts. Administrator accounts cannot be modified here.
        </p>
      </div>

      {successMsg && (
        <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button
            onClick={() => setSuccessMsg(null)}
            className="text-xs text-emerald-700 underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-zinc-200 p-12 text-center">
          <div className="w-6 h-6 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-sm text-zinc-500 font-medium">Loading staff accounts from Supabase...</p>
        </div>
      ) : loadError ? (
        <div className="bg-red-50 rounded-2xl border border-red-200 p-8 text-center">
          <WarningCircle className="w-8 h-8 text-red-500 mx-auto mb-2" />
          <h3 className="font-['Archivo'] font-bold text-base text-red-900 mb-1">
            Failed to Load Staff Accounts
          </h3>
          <p className="text-sm text-red-700 max-w-md mx-auto mb-4">{loadError}</p>
          <button
            onClick={loadEligibleStaff}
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
            No Eligible Staff Accounts Found
          </h3>
          <p className="text-sm text-zinc-500 max-w-sm mx-auto">
            Add Waiter, Chef, or Cashier accounts in Staff Management first.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto bg-white rounded-2xl border border-zinc-200 shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50/70">
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Name</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Email</th>
                <th className="text-left py-3 px-4 font-semibold text-zinc-600">Role</th>
                <th className="text-center py-3 px-4 font-semibold text-zinc-600">Status</th>
                <th className="text-right py-3 px-4 font-semibold text-zinc-600">Action</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => (
                <tr key={m.id} className="border-b border-zinc-100 last:border-b-0 hover:bg-zinc-50/80 transition">
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-zinc-500" />
                      </div>
                      <div>
                        <p className="font-semibold text-zinc-900">{m.full_name}</p>
                        <p className="text-xs text-zinc-500">@{m.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-zinc-600 font-mono">{m.email}</td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${
                        m.role === "chef"
                          ? "bg-orange-100 text-orange-800"
                          : m.role === "cashier"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-green-100 text-green-800"
                      }`}
                    >
                      {m.role}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-center">
                    <span
                      className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${
                        m.is_active
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-zinc-100 text-zinc-500 border border-zinc-200"
                      }`}
                    >
                      {m.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <button
                      onClick={() => openModal(m)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-zinc-900 transition hover:opacity-90 cursor-pointer"
                      style={{ backgroundColor: BRAND_GOLD }}
                    >
                      <Key className="w-3.5 h-3.5" /> Update Password
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Update Staff Password Modal */}
      <Modal
        open={!!selectedStaff}
        onClose={closeModal}
        title={confirming ? "Confirm Password Change" : "Update Staff Password"}
      >
        {selectedStaff && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 text-xs space-y-1">
              <p className="font-bold text-zinc-900 text-sm">{selectedStaff.full_name}</p>
              <p className="text-zinc-600 font-mono">{selectedStaff.email}</p>
              <p className="capitalize text-zinc-700 font-semibold">Role: {selectedStaff.role}</p>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2">
                <WarningCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {!confirming ? (
              <form onSubmit={handleRequestConfirm} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                    New Password <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showNew ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-zinc-300 text-sm focus:ring-2 focus:ring-amber-400 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew(!showNew)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
                      aria-label={showNew ? "Hide new password" : "Show new password"}
                    >
                      {showNew ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1">
                    Confirm New Password <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirm ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-zinc-300 text-sm focus:ring-2 focus:ring-amber-400 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm(!showConfirm)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
                      aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                    >
                      {showConfirm ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2 pt-2 border-t border-zinc-100">
                  <button
                    type="submit"
                    className="flex-1 py-2.5 rounded-xl font-bold text-zinc-900 text-sm cursor-pointer hover:opacity-95"
                    style={{ backgroundColor: BRAND_GOLD }}
                  >
                    Save Password
                  </button>
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-zinc-700">
                  Are you sure you want to update the password for{" "}
                  <span className="font-bold">{selectedStaff.full_name}</span>? Their previous password will
                  immediately stop working.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSubmitPasswordChange}
                    disabled={submitting}
                    className="flex-1 py-2.5 rounded-xl font-bold text-zinc-900 text-sm cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: BRAND_GOLD }}
                  >
                    {submitting ? "Updating Password..." : "Confirm & Save Password"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    disabled={submitting}
                    className="px-4 py-2.5 rounded-xl text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-50 cursor-pointer disabled:opacity-60"
                  >
                    Back
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
