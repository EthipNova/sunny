import { useState } from "react";
import { useStore } from "../store/store";
import Shell from "../components/Shell";
import AdminMenu from "./AdminMenu";
import AdminStaff from "./AdminStaff";
import AdminReports from "./AdminReports";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { toast } from "sonner";

type AdminTab = "reports" | "menu" | "staff";

export default function Admin() {
  const { dispatch } = useStore();
  const [tab, setTab] = useState<AdminTab>("reports");

  const nav = [
    { label: "Reports", active: tab === "reports", onClick: () => setTab("reports") },
    { label: "Menu Management", active: tab === "menu", onClick: () => setTab("menu") },
    { label: "Staff Management", active: tab === "staff", onClick: () => setTab("staff") },
  ];

  const resetDemo = () => {
    dispatch({ type: "RESET_DEMO" });
    toast.success("Demo data has been reset to initial state");
  };

  return (
    <Shell nav={nav}>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900">Admin Panel</h1>
        <button
          onClick={resetDemo}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-zinc-600 border border-zinc-200 hover:bg-zinc-100 transition"
        >
          <ArrowsClockwise className="w-4 h-4" /> Reset Demo Data
        </button>
      </div>
      {tab === "reports" && <AdminReports />}
      {tab === "menu" && <AdminMenu />}
      {tab === "staff" && <AdminStaff />}
    </Shell>
  );
}
