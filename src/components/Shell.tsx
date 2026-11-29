import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../store/store";
import { BRAND_GOLD } from "../types";
import { SignOut, List, X } from "@phosphor-icons/react";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";

function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <svg width="28" height="28" viewBox="0 0 36 36" fill="none">
        <circle cx="18" cy="18" r="16" fill={BRAND_GOLD} />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line key={deg} x1="18" y1="2" x2="18" y2="6" stroke={BRAND_GOLD} strokeWidth="2" strokeLinecap="round" transform={`rotate(${deg} 18 18)`} />
        ))}
        <ellipse cx="18" cy="20" rx="9" ry="5" fill="#171717" />
        <rect x="11" y="14" width="14" height="4" rx="2" fill="#171717" />
        <ellipse cx="18" cy="13" rx="9" ry="4" fill="#171717" />
      </svg>
      <span className={`font-['Archivo'] font-extrabold text-sm tracking-tight ${dark ? "text-white" : "text-zinc-900"}`}>SUNNY BURGER</span>
    </div>
  );
}

interface ShellProps {
  nav: { label: string; active: boolean; onClick: () => void }[];
  children: ReactNode;
}

export default function Shell({ nav, children }: ShellProps) {
  const { session, logout } = useStore();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const reduce = useReducedMotion();

  const handleSignOut = () => {
    const isAdmin = session?.role === "admin";
    logout();
    if (isAdmin) {
      navigate("/admin", { replace: true });
    } else {
      navigate("/login", { replace: true });
    }
  };

  const roleLabel = session ? session.role.charAt(0).toUpperCase() + session.role.slice(1) : "";

  return (
    <div className="min-h-screen flex bg-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-56 bg-zinc-900 text-white p-4 fixed inset-y-0 left-0 z-30">
        <Logo dark />
        <div className="mt-6 mb-4 px-2">
          <p className="text-[13px] text-zinc-400 uppercase tracking-wide">Role</p>
          <p className="font-bold text-sm" style={{ color: BRAND_GOLD }}>{roleLabel}</p>
          <p className="text-[13px] text-zinc-300 mt-0.5">{session?.staffName}</p>
        </div>
        <nav className="flex-1 space-y-1">
          {nav.map((item) => (
            <button
              key={item.label}
              onClick={item.onClick}
              className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                item.active
                  ? "bg-zinc-800 text-white border-l-2"
                  : "text-zinc-400 hover:text-white hover:bg-zinc-800/50"
              }`}
              style={item.active ? { borderLeftColor: BRAND_GOLD } : undefined}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <button
          onClick={handleSignOut}
          className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm text-zinc-400 hover:text-white hover:bg-zinc-800 transition mt-4 cursor-pointer"
        >
          <SignOut className="w-4 h-4" /> Sign Out
        </button>
      </aside>

      {/* Mobile Top Bar */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-40 bg-zinc-900 text-white px-4 py-3 flex items-center justify-between">
        <Logo dark />
        <div className="flex items-center gap-3">
          <span className="text-[13px] text-zinc-300">{roleLabel}</span>
          <button onClick={() => setMobileOpen(true)} className="p-1">
            <List className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Mobile Slide-over Nav */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 z-50"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={reduce ? undefined : { x: "100%" }}
              animate={{ x: 0 }}
              exit={reduce ? undefined : { x: "100%" }}
              transition={{ type: "tween", duration: 0.2 }}
              className="fixed inset-y-0 right-0 w-64 bg-zinc-900 text-white p-4 z-50 flex flex-col"
            >
              <div className="flex justify-between items-center mb-6">
                <Logo dark />
                <button onClick={() => setMobileOpen(false)} className="p-1">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 space-y-1">
                {nav.map((item) => (
                  <button
                    key={item.label}
                    onClick={() => { item.onClick(); setMobileOpen(false); }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                      item.active
                        ? "bg-zinc-800 text-white border-l-2"
                        : "text-zinc-400 hover:text-white"
                    }`}
                    style={item.active ? { borderLeftColor: BRAND_GOLD } : undefined}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
              <button
                onClick={handleSignOut}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm text-zinc-400 hover:text-white transition mt-4 cursor-pointer"
              >
                <SignOut className="w-4 h-4" /> Sign Out
              </button>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1 md:ml-56 pt-14 md:pt-0 min-h-screen">
        <div className="p-5 sm:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
