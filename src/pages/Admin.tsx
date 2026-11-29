import { useState, useEffect } from "react";
import { useStore } from "../store/store";
import Shell from "../components/Shell";
import AdminMenu from "./AdminMenu";
import AdminStaff from "./AdminStaff";
import AdminStaffPasswords from "./AdminStaffPasswords";
import AdminReports from "./AdminReports";
import AccountSettings from "../components/AccountSettings";
import { ShieldWarning } from "@phosphor-icons/react";
import { toast } from "sonner";
import { supabase } from "../lib/supabase";

type AdminTab = "reports" | "menu" | "staff" | "passwords" | "settings";

export default function Admin() {
  const { session } = useStore();
  const [tab, setTab] = useState<AdminTab>("reports");
  const [mustChangePassword, setMustChangePassword] = useState(false);

  // Check if initial temporary password is still active on heraniwudma64@gmail.com
  useEffect(() => {
    let isMounted = true;
    async function checkPasswordStatus() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user && user.email?.toLowerCase() === "heraniwudma64@gmail.com") {
          const alreadyChanged = localStorage.getItem("sunny_admin_password_changed") === "true";
          if (!alreadyChanged) {
            // Test if initial password still works
            const { data } = await supabase.auth.signInWithPassword({
              email: "heraniwudma64@gmail.com",
              password: "123123123",
            });
            if (data?.session && isMounted) {
              setMustChangePassword(true);
              setTab("settings");
            } else if (isMounted) {
              localStorage.setItem("sunny_admin_password_changed", "true");
            }
          }
        }
      } catch (err) {
        console.warn("[Admin] Could not verify initial password state:", err);
      }
    }
    checkPasswordStatus();
    return () => {
      isMounted = false;
    };
  }, []);

  const nav = [
    { label: "Reports", active: tab === "reports", onClick: () => !mustChangePassword && setTab("reports") },
    { label: "Menu Management", active: tab === "menu", onClick: () => !mustChangePassword && setTab("menu") },
    { label: "Staff Management", active: tab === "staff", onClick: () => !mustChangePassword && setTab("staff") },
    { label: "Staff Passwords", active: tab === "passwords", onClick: () => !mustChangePassword && setTab("passwords") },
    { label: "Account Settings", active: tab === "settings", onClick: () => setTab("settings") },
  ];

  const handlePasswordChanged = () => {
    setMustChangePassword(false);
    toast.success("Password updated! You now have full dashboard access.");
    setTab("reports");
  };

  return (
    <Shell nav={nav}>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Admin Panel</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Logged in as {session?.staffName || "Admin"} ({session?.staffId})
          </p>
        </div>
      </div>

      {mustChangePassword && (
        <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 flex items-center gap-3">
          <ShieldWarning className="w-6 h-6 text-amber-600 shrink-0" />
          <div className="text-sm">
            <span className="font-bold">First Login Security Requirement: </span>
            You are currently using the temporary initial password. You must change your password before accessing Reports, Menu, or Staff Management.
          </div>
        </div>
      )}

      {tab === "reports" && !mustChangePassword && <AdminReports />}
      {tab === "menu" && !mustChangePassword && <AdminMenu />}
      {tab === "staff" && !mustChangePassword && <AdminStaff />}
      {tab === "passwords" && !mustChangePassword && <AdminStaffPasswords />}
      {tab === "settings" && (
        <AccountSettings
          userEmail={session?.role === "admin" ? "heraniwudma64@gmail.com" : undefined}
          onPasswordChanged={handlePasswordChanged}
          isInitialRequired={mustChangePassword}
        />
      )}
    </Shell>
  );
}
