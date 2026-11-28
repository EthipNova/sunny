import { useState } from "react";
import { supabase } from "../lib/supabase";
import { BRAND_GOLD } from "../types";
import { Lock, Eye, EyeSlash, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { toast } from "sonner";

interface AccountSettingsProps {
  userEmail?: string;
  onPasswordChanged?: () => void;
  isInitialRequired?: boolean;
}

export default function AccountSettings({
  userEmail,
  onPasswordChanged,
  isInitialRequired = false,
}: AccountSettingsProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    // 1. Validation: Require all fields
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError("All fields are required. Please fill in all password fields.");
      return;
    }

    // 2. Minimum length check: at least 8 characters
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters long.");
      return;
    }

    // 3. Match check: New password and confirm password must match
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }

    // 4. Cannot be the same as the initial/current password
    if (newPassword === currentPassword) {
      setError("New password cannot be identical to the current password.");
      return;
    }

    setLoading(true);

    try {
      // 5. Verify current password via Supabase Auth re-authentication
      const emailToVerify = userEmail || (await supabase.auth.getUser()).data.user?.email;
      if (!emailToVerify) {
        setError("Unable to identify current user email for verification.");
        setLoading(false);
        return;
      }

      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: emailToVerify,
        password: currentPassword,
      });

      if (verifyError) {
        setError("Current password verification failed. Please check your current password.");
        setLoading(false);
        return;
      }

      // 6. Update password using Supabase Auth supported updateUser API
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) {
        setError(`Failed to update password: ${updateError.message}`);
        setLoading(false);
        return;
      }

      // Mark initial password change as completed in localStorage
      localStorage.setItem("sunny_admin_password_changed", "true");

      setSuccess("Your password has been updated successfully! Your new password is now active.");
      toast.success("Password updated successfully");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");

      if (onPasswordChanged) {
        onPasswordChanged();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`An unexpected error occurred: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-2xl bg-white rounded-2xl border border-zinc-200 shadow-sm p-6 sm:p-8">
      {isInitialRequired && (
        <div className="mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-3">
          <WarningCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-bold">Password Change Required</p>
            <p className="mt-0.5 text-amber-800">
              For security reasons, you must replace your initial temporary password with a strong password (minimum 8 characters) before continuing.
            </p>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 mb-6 pb-4 border-b border-zinc-100">
        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-zinc-900 font-['Archivo']">
            {isInitialRequired ? "Set Your New Strong Password" : "Account Security & Password"}
          </h2>
          <p className="text-xs text-zinc-500">
            {userEmail ? `Signed in as ${userEmail}` : "Update your admin credentials securely via Supabase Auth"}
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-6 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5">
          <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-2 shrink-0" />
          <span className="font-medium">{error}</span>
        </div>
      )}

      {success && (
        <div className="mb-6 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5">
          <CheckCircle className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
          <span className="font-medium">{success}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-2">
            Current Password <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type={showCurrent ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter your current password"
              autoComplete="current-password"
              required
              className="w-full pl-4 pr-11 py-2.5 rounded-xl border border-zinc-300 text-zinc-900 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none transition"
            />
            <button
              type="button"
              onClick={() => setShowCurrent(!showCurrent)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 p-1"
            >
              {showCurrent ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-2">
            New Password <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type={showNew ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              required
              minLength={8}
              className="w-full pl-4 pr-11 py-2.5 rounded-xl border border-zinc-300 text-zinc-900 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none transition"
            />
            <button
              type="button"
              onClick={() => setShowNew(!showNew)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 p-1"
            >
              {showNew ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-zinc-400">Must be at least 8 characters in length.</p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-2">
            Confirm New Password <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type={showConfirm ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              autoComplete="new-password"
              required
              minLength={8}
              className="w-full pl-4 pr-11 py-2.5 rounded-xl border border-zinc-300 text-zinc-900 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none transition"
            />
            <button
              type="button"
              onClick={() => setShowConfirm(!showConfirm)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 p-1"
            >
              {showConfirm ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-zinc-900 text-sm transition hover:opacity-95 active:scale-[0.99] flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
            style={{ backgroundColor: BRAND_GOLD }}
          >
            {loading ? (
              <div className="w-4 h-4 border-2 border-zinc-900 border-t-transparent rounded-full animate-spin" />
            ) : (
              <span>Update Password</span>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
