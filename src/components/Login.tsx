import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../store/store";
import { BRAND_GOLD } from "../types";
import { User, Lock, ArrowRight, WarningCircle, Info } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "framer-motion";

const CLASSIC_BURGER_IMG = "/images/classic-beef-burger-8c71a987-1795288851854.webp";

function Logo() {
  return (
    <div className="flex items-center gap-2">
      <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
        <circle cx="18" cy="18" r="16" fill={BRAND_GOLD} />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line key={deg} x1="18" y1="2" x2="18" y2="6" stroke={BRAND_GOLD} strokeWidth="2" strokeLinecap="round" transform={`rotate(${deg} 18 18)`} />
        ))}
        <ellipse cx="18" cy="20" rx="9" ry="5" fill="#171717" />
        <rect x="11" y="14" width="14" height="4" rx="2" fill="#171717" />
        <ellipse cx="18" cy="13" rx="9" ry="4" fill="#171717" />
      </svg>
      <span className="font-['Archivo'] font-extrabold text-lg tracking-tight">SUNNY BURGER</span>
    </div>
  );
}

// Known Supabase Auth account status (from probing):
// cashier1@sunnyburger.com — EXISTS but email not confirmed
// waiter1@sunnyburger.com  — EXISTS but email not confirmed
// chef1@sunnyburger.com    — Does NOT exist yet
// admin@sunnyburger.com    — Does NOT exist yet
const DEMO_ACCOUNTS = [
  { label: "Waiter", user: "waiter1", status: "unconfirmed" as const },
  { label: "Chef", user: "chef1", status: "missing" as const },
  { label: "Cashier", user: "cashier1", status: "unconfirmed" as const },
  { label: "Admin", user: "admin", status: "missing" as const },
] as const;

type DemoStatus = "unconfirmed" | "missing";

function statusBadge(status: DemoStatus) {
  if (status === "unconfirmed") {
    return (
      <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 rounded px-1 py-0.5 ml-1 leading-none">
        needs confirmation
      </span>
    );
  }
  return (
    <span className="text-[10px] font-semibold text-zinc-500 bg-zinc-100 rounded px-1 py-0.5 ml-1 leading-none">
      not created
    </span>
  );
}

export default function Login() {
  const { login, session } = useStore();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reduce = useReducedMotion();

  // If already authenticated, redirect to appropriate role dashboard
  useEffect(() => {
    if (session) {
      navigate(`/${session.role}`, { replace: true });
    }
  }, [session, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("Please enter both username and password.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const err = await login(username.trim(), password);
      if (err) {
        setError(err);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Authentication failed.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (user: string) => {
    setLoading(true);
    setError(null);
    setUsername(user);
    setPassword("sunny123");
    try {
      const err = await login(user, "sunny123");
      if (err) {
        setError(err);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Authentication failed.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex">
      {/* Left brand panel */}
      <div className="hidden lg:flex flex-col w-1/2 bg-zinc-900 text-white p-10 relative overflow-hidden">
        <img
          src={CLASSIC_BURGER_IMG}
          alt="Sunny Burger"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-black/20" />
        <div className="relative z-10 flex-1 flex flex-col justify-between">
          <Logo />
          <div>
            <h2 className="font-['Archivo'] text-4xl font-extrabold leading-tight">
              Restaurant<br />Management<br />System
            </h2>
            <p className="mt-4 text-zinc-200 text-lg">Waiter. Chef. Cashier. Admin.<br />One synced kitchen.</p>
            <p className="mt-8 text-[13px] text-zinc-400">Demo credentials shown on the right.</p>
          </div>
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 bg-zinc-50">
        <motion.div
          initial={reduce ? undefined : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="w-full max-w-md"
        >
          <div className="lg:hidden mb-6 flex justify-center">
            <Logo />
          </div>

          <h1 className="font-['Archivo'] text-2xl font-bold text-zinc-900 mb-2">Sign In</h1>
          <p className="text-zinc-500 mb-6">Enter your staff credentials to access your role dashboard.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="username" className="block text-sm font-medium text-zinc-700 mb-1">Username or Email</label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-zinc-400" />
                <input
                  id="username"
                  type="text"
                  disabled={loading}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none text-zinc-900 disabled:bg-zinc-100"
                  placeholder="e.g. waiter1 or cashier1@sunnyburger.com"
                  autoComplete="username"
                />
              </div>
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-700 mb-1">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-zinc-400" />
                <input
                  id="password"
                  type="password"
                  disabled={loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-lg border border-zinc-300 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none text-zinc-900 disabled:bg-zinc-100"
                  placeholder="sunny123"
                  autoComplete="current-password"
                />
              </div>
            </div>

            {error && (
              <div className="text-red-700 text-sm bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2">
                <WarningCircle className="w-5 h-5 text-red-600 mt-0.5 shrink-0" />
                <span className="leading-snug">{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-lg font-bold text-zinc-900 flex items-center justify-center gap-2 transition hover:opacity-90 disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: BRAND_GOLD }}
            >
              {loading ? "Signing In..." : (
                <>
                  Sign In <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Quick role buttons */}
          <div className="mt-8">
            <p className="text-[13px] font-medium text-zinc-500 uppercase tracking-wide mb-3">Quick Demo Access</p>

            {/* Setup notice */}
            <div className="mb-3 flex items-start gap-2 text-[12px] text-blue-700 bg-blue-50 border border-blue-200 rounded-lg p-3">
              <Info className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />
              <span className="leading-snug">
                <strong>Admin setup required.</strong> Go to{" "}
                <span className="font-mono text-[11px] bg-blue-100 px-1 rounded">Supabase → Authentication → Users</span>{" "}
                to confirm existing accounts and create missing ones. All passwords: <code className="font-mono bg-blue-100 px-1 rounded">sunny123</code>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((r) => (
                <button
                  key={r.user}
                  type="button"
                  disabled={loading}
                  onClick={() => quickLogin(r.user)}
                  className="py-2.5 px-3 rounded-lg border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:border-amber-400 hover:bg-amber-50 transition disabled:opacity-50 cursor-pointer text-left"
                >
                  <span>Enter as {r.label}</span>
                  {statusBadge(r.status)}
                </button>
              ))}
            </div>
            <p className="mt-3 text-[13px] text-zinc-600">All demo passwords: sunny123</p>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
