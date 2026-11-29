import { useState } from "react";
import { BRAND_GOLD } from "../types";
import { Lock, Eye, EyeSlash, EnvelopeSimple, ArrowRight, ShieldCheck } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "framer-motion";

const CLASSIC_BURGER_IMG = "/images/classic-beef-burger-8c71a987-1795288851854.webp";

function AdminLogo() {
  return (
    <div className="flex items-center gap-2">
      <svg width="40" height="40" viewBox="0 0 36 36" fill="none">
        <circle cx="18" cy="18" r="16" fill={BRAND_GOLD} />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line
            key={deg}
            x1="18"
            y1="2"
            x2="18"
            y2="6"
            stroke={BRAND_GOLD}
            strokeWidth="2"
            strokeLinecap="round"
            transform={`rotate(${deg} 18 18)`}
          />
        ))}
        <ellipse cx="18" cy="20" rx="9" ry="5" fill="#171717" />
        <rect x="11" y="14" width="14" height="4" rx="2" fill="#171717" />
        <ellipse cx="18" cy="13" rx="9" ry="4" fill="#171717" />
      </svg>
      <div>
        <span className="font-['Archivo'] font-extrabold text-xl tracking-tight block text-zinc-900 leading-none">
          SUNNY BURGER
        </span>
        <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 block mt-0.5">
          Admin Portal
        </span>
      </div>
    </div>
  );
}

interface AdminLoginProps {
  onSuccess: () => void;
  loginFn: (email: string, password: string) => Promise<string | null>;
}

export default function AdminLogin({ onSuccess, loginFn }: AdminLoginProps) {
  const [email, setEmail] = useState("heraniwudma64@gmail.com");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reduce = useReducedMotion();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }
    setLoading(true);
    setError(null);

    const err = await loginFn(email.trim(), password);
    setLoading(false);
    if (err) {
      setError(err);
    } else {
      onSuccess();
    }
  };

  return (
    <div className="min-h-screen flex bg-zinc-900">
      {/* Left visual branding panel */}
      <div className="hidden lg:flex flex-col w-1/2 bg-zinc-950 text-white p-12 relative overflow-hidden justify-between border-r border-zinc-800">
        <img
          src={CLASSIC_BURGER_IMG}
          alt="Sunny Burger"
          className="absolute inset-0 w-full h-full object-cover opacity-30 mix-blend-luminosity filter contrast-125"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent" />
        
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 flex items-center justify-center text-zinc-900 font-black text-xl shadow-lg shadow-amber-400/20">
              SB
            </div>
            <span className="font-['Archivo'] font-extrabold text-2xl tracking-tight text-white">
              SUNNY BURGER
            </span>
          </div>
        </div>

        <div className="relative z-10 max-w-md">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-400/10 border border-amber-400/20 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-4">
            <ShieldCheck className="w-4 h-4" /> Secure Admin Gateway
          </div>
          <h2 className="font-['Archivo'] text-4xl font-extrabold leading-tight text-white">
            Administrative<br />Dashboard & System Control
          </h2>
          <p className="mt-4 text-zinc-400 text-sm leading-relaxed">
            Real Supabase authentication required. Dedicated administrative console for restaurant analytics, staff provisioning, and menu management.
          </p>
        </div>

        <div className="relative z-10 text-xs text-zinc-500 flex items-center justify-between">
          <span>&copy; {new Date().getFullYear()} Sunny Burger RMS</span>
          <span>Security Level: Tier 1 Auth</span>
        </div>
      </div>

      {/* Right Login Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12 bg-zinc-50">
        <motion.div
          initial={reduce ? undefined : { opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="w-full max-w-md bg-white rounded-2xl p-8 sm:p-10 shadow-xl border border-zinc-200/80"
        >
          <div className="mb-8">
            <AdminLogo />
            <h1 className="mt-6 text-2xl font-bold font-['Archivo'] text-zinc-900">
              Admin Sign In
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              Sign in with your Supabase Admin account to access the dashboard.
            </p>
          </div>

          {error && (
            <motion.div
              initial={reduce ? undefined : { opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="mb-6 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
            >
              <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-2 shrink-0" />
              <div className="flex-1 font-medium">{error}</div>
            </motion.div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-2">
                Admin Email
              </label>
              <div className="relative">
                <EnvelopeSimple className="w-5 h-5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@sunnyburger.com"
                  autoComplete="email"
                  required
                  className="w-full pl-11 pr-4 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-2">
                Password
              </label>
              <div className="relative">
                <Lock className="w-5 h-5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                  className="w-full pl-11 pr-11 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 transition p-1"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeSlash className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-xl font-bold text-zinc-900 text-sm transition hover:opacity-95 active:scale-[0.99] flex items-center justify-center gap-2 shadow-lg shadow-amber-400/20 disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: BRAND_GOLD }}
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-zinc-900 border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Sign In to Dashboard</span>
                  <ArrowRight className="w-4 h-4 font-bold" />
                </>
              )}
            </button>
          </form>

          <div className="mt-8 pt-6 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-400">
            <span>Staff members (Waiter / Chef / Cashier)</span>
            <a href="/login" className="text-amber-600 hover:text-amber-700 font-semibold transition">
              Staff Portal &rarr;
            </a>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
