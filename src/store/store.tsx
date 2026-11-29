import { createContext, useContext, useReducer, useState, useEffect, useCallback, type ReactNode } from "react";
import type { AppState, Order, Staff, OrderStatus, Session, PaymentMethod } from "../types";
import { computeTotal } from "../types";
import { SEED_STATE } from "../data/seed";
import { supabase } from "../lib/supabase";
import { verifyAdminAuthorization } from "../lib/adminAuth";

// ─── Storage Keys ───
const LS_KEY = "sunny-burger-state-v1";
const SS_KEY = "sunny-burger-session";
const BC_NAME = "sunny-burger";

// ─── Actions ───
type Action =
  | { type: "HYDRATE"; state: AppState }
  | { type: "ADD_ORDER"; order: Omit<Order, "id" | "createdAt" | "statusTimes" | "bill" | "payment">; nextNum: number }
  | { type: "UPDATE_ORDER"; orderId: string; items: Order["items"]; notes?: string }
  | { type: "CANCEL_ORDER"; orderId: string; reason?: string }
  | { type: "SET_STATUS"; orderId: string; status: OrderStatus }
  | { type: "MARK_RECEIVED"; orderId: string }
  | { type: "REQUEST_BILL"; orderId: string }
  | { type: "DECIDE_BILL"; orderId: string; approve: boolean }
  | { type: "START_PAYMENT"; orderId: string; method: PaymentMethod; received?: number; reference?: string; receiptDataUrl?: string }
  | { type: "VERIFY_PAYMENT"; orderId: string; approve: boolean }
  | { type: "ADD_STAFF"; staff: Staff }
  | { type: "UPDATE_STAFF"; staff: Staff }
  | { type: "TOGGLE_ACTIVE"; id: string };

// ─── Reducer ───
function reducer(state: AppState, action: Action): AppState {
  const v = state.version + 1;
  switch (action.type) {
    case "HYDRATE":
      return action.state;

    case "ADD_ORDER": {
      const id = `SB-${1000 + action.nextNum}`;
      const now = Date.now();
      const initialStatus = action.order.status || "placed";
      const order: Order = {
        ...action.order,
        id,
        orderType: action.order.orderType || (action.order.table > 0 ? "dine_in" : "takeaway"),
        total: computeTotal(action.order.items),
        status: initialStatus,
        createdAt: now,
        statusTimes: { [initialStatus]: now },
        bill: { status: "none" },
        payment: { status: "pending" },
      };
      return { ...state, orders: [...state.orders, order], nextOrderNum: action.nextNum + 1, version: v };
    }

    case "UPDATE_ORDER": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          return {
            ...o,
            items: action.items,
            total: computeTotal(action.items),
            notes: action.notes !== undefined ? action.notes : o.notes,
          };
        }),
        version: v,
      };
    }

    case "CANCEL_ORDER": {
      const now = Date.now();
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          return {
            ...o,
            status: "cancelled" as OrderStatus,
            statusTimes: { ...o.statusTimes, cancelled: now },
            notes: action.reason
              ? `${o.notes ? o.notes + " | " : ""}Cancelled: ${action.reason}`
              : o.notes,
          };
        }),
        version: v,
      };
    }

    case "SET_STATUS": {
      const now = Date.now();
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          const newTimes = { ...o.statusTimes, [action.status]: now };
          return { ...o, status: action.status, statusTimes: newTimes };
        }),
        version: v,
      };
    }

    case "MARK_RECEIVED": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId || o.status !== "submitted") return o;
          return { ...o, status: "accepted" as OrderStatus, statusTimes: { ...o.statusTimes, accepted: Date.now() } };
        }),
        version: v,
      };
    }

    case "REQUEST_BILL": {
      const now = Date.now();
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          return {
            ...o,
            bill: { status: "requested", requestedAt: now },
          };
        }),
        version: v,
      };
    }

    case "DECIDE_BILL": {
      const now = Date.now();
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          return {
            ...o,
            bill: action.approve
              ? { status: "approved", approvedAt: now }
              : { status: "rejected" },
          };
        }),
        version: v,
      };
    }

    case "START_PAYMENT": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          const now = Date.now();
          if (action.method === "cash") {
            const received = action.received ?? 0;
            if (received >= o.total) {
              return {
                ...o,
                payment: { method: "cash", status: "paid", received, change: received - o.total, paidAt: now },
              };
            }
            return { ...o, payment: { method: "cash", status: "pending", received } };
          }
          return {
            ...o,
            payment: {
              status: "awaiting_verification",
              method: action.method,
              received: action.received,
              reference: action.reference,
              receiptDataUrl: action.receiptDataUrl,
            },
          };
        }),
        version: v,
      };
    }

    case "VERIFY_PAYMENT": {
      const now = Date.now();
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          if (action.approve) {
            return {
              ...o,
              payment: { ...o.payment, status: "paid", paidAt: now },
            };
          }
          return { ...o, payment: { ...o.payment, status: "rejected" } };
        }),
        version: v,
      };
    }

    case "ADD_STAFF": {
      return { ...state, staff: [...state.staff, action.staff], version: v };
    }

    case "UPDATE_STAFF": {
      return {
        ...state,
        staff: state.staff.map((s) => (s.id === action.staff.id ? action.staff : s)),
        version: v,
      };
    }

    case "TOGGLE_ACTIVE": {
      return {
        ...state,
        staff: state.staff.map((s) =>
          s.id === action.id ? { ...s, active: !s.active } : s
        ),
        version: v,
      };
    }

    default:
      return state;
  }
}

// ─── Helpers ───
function loadState(): AppState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...SEED_STATE, menu: [] };
    const parsed = JSON.parse(raw);
    if (parsed.version && parsed.orders && parsed.staff) {
      return { ...parsed, menu: [] };
    }
    return { ...SEED_STATE, menu: [] };
  } catch {
    return { ...SEED_STATE, menu: [] };
  }
}

function getStoredSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}

// ─── Context ───
interface StoreContext {
  state: AppState;
  dispatch: (action: Action) => void;
  session: Session | null;
  login: (username: string, password: string) => Promise<string | null>;
  adminLogin: (email: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
  authLoading: boolean;
}

const Ctx = createContext<StoreContext | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, null, loadState);
  const [session, setSession] = useState<Session | null>(getStoredSession);
  const [authLoading, setAuthLoading] = useState(true);

  // Sync state to localStorage & broadcast
  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch { /* ignore */ }

    if (typeof BroadcastChannel !== "undefined") {
      try {
        const bc = new BroadcastChannel(BC_NAME);
        bc.postMessage({ type: "SYNC", state });
        bc.close();
      } catch { /* ignore */ }
    }
  }, [state]);

  // Listen for BroadcastChannel updates from other tabs
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(BC_NAME);
    bc.onmessage = (e) => {
      if (e.data?.type === "SYNC" && e.data.state) {
        if (e.data.state.version > state.version) {
          dispatch({ type: "HYDRATE", state: e.data.state });
        }
      }
    };
    return () => bc.close();
  }, [state.version]);

  // Cross-tab storage sync fallback
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === LS_KEY && e.newValue) {
        try {
          const remoteState = JSON.parse(e.newValue);
          if (remoteState.version > state.version) {
            dispatch({ type: "HYDRATE", state: remoteState });
          }
        } catch { /* ignore */ }
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [state.version]);

  // Supabase Auth session listener & restorer
  useEffect(() => {
    let isMounted = true;

    async function syncAuthSession() {
      try {
        const { data: { session: authSession } } = await supabase.auth.getSession();
        if (authSession?.user) {
          // Check if admin authorization applies
          const authCheck = await verifyAdminAuthorization(authSession.user);
          if (authCheck.authorized && authCheck.profile) {
            const sess: Session = {
              role: "admin",
              staffId: authCheck.profile.id,
              staffName: authCheck.profile.full_name,
            };
            if (isMounted) {
              setSession(sess);
              sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
            }
            return;
          }

          // Otherwise check standard profiles table
          const { data: profile } = await supabase
            .from("profiles")
            .select("id, role, full_name, is_active")
            .eq("id", authSession.user.id)
            .maybeSingle();

          if (profile && profile.is_active && isMounted) {
            const sess: Session = {
              role: profile.role,
              staffId: profile.id,
              staffName: profile.full_name,
            };
            setSession(sess);
            sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
            return;
          }
        }

        if (isMounted) {
          setSession(null);
          sessionStorage.removeItem(SS_KEY);
        }
      } catch (err) {
        console.warn("[AuthSync] Error restoring session:", err);
      } finally {
        if (isMounted) {
          setAuthLoading(false);
        }
      }
    }

    syncAuthSession();

    // Listen to Supabase auth state changes for all roles
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, authSession) => {
      if (event === "SIGNED_OUT" || !authSession?.user) {
        setSession(null);
        sessionStorage.removeItem(SS_KEY);
      } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        const authCheck = await verifyAdminAuthorization(authSession.user);
        if (authCheck.authorized && authCheck.profile) {
          const sess: Session = {
            role: "admin",
            staffId: authCheck.profile.id,
            staffName: authCheck.profile.full_name,
          };
          setSession(sess);
          sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
          return;
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("id, role, full_name, is_active")
          .eq("id", authSession.user.id)
          .maybeSingle();

        if (profile && profile.is_active) {
          const sess: Session = {
            role: profile.role,
            staffId: profile.id,
            staffName: profile.full_name,
          };
          setSession(sess);
          sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
        } else {
          await supabase.auth.signOut();
          setSession(null);
          sessionStorage.removeItem(SS_KEY);
        }
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Real Supabase Staff Login (Username or Email + Password)
  const login = useCallback(async (username: string, password: string): Promise<string | null> => {
    const trimmedUser = username.trim().toLowerCase();
    if (!trimmedUser || !password) {
      return "Please enter both username and password.";
    }

    try {
      // 1. Resolve username to Supabase Auth email via secure RPC
      let emailToAuth = trimmedUser.includes("@") ? trimmedUser : "";

      const { data: rpcData, error: rpcError } = await supabase.rpc("resolve_staff_login_email", {
        p_username: trimmedUser,
      });

      if (!rpcError && rpcData) {
        if (rpcData.found && rpcData.is_active === false) {
          return "This account is deactivated. Contact admin.";
        }
        if (rpcData.found && rpcData.email) {
          emailToAuth = rpcData.email;
        } else if (!rpcData.found && !trimmedUser.includes("@")) {
          return "Invalid username or password.";
        }
      } else if (!emailToAuth) {
        // Fallback email format if RPC is not yet migrated
        emailToAuth = `${trimmedUser}@gmail.com`;
      }

      // 2. Authenticate through Supabase Auth
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: emailToAuth,
        password,
      });

      if (authError || !authData.user) {
        return authError?.message || "Invalid username or password.";
      }

      // 3. Verify active profile and role from public.profiles
      const authCheck = await verifyAdminAuthorization(authData.user);
      if (authCheck.authorized && authCheck.profile) {
        const sess: Session = {
          role: "admin",
          staffId: authCheck.profile.id,
          staffName: authCheck.profile.full_name,
        };
        sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
        setSession(sess);
        return null;
      }

      const { data: profile, error: profError } = await supabase
        .from("profiles")
        .select("id, role, full_name, is_active")
        .eq("id", authData.user.id)
        .maybeSingle();

      if (profError) {
        await supabase.auth.signOut();
        return `Failed to verify staff profile: ${profError.message}`;
      }

      if (!profile) {
        await supabase.auth.signOut();
        return "Staff profile not found. Contact your administrator.";
      }

      if (!profile.is_active) {
        await supabase.auth.signOut();
        return "This account is deactivated. Contact admin.";
      }

      const sess: Session = {
        role: profile.role,
        staffId: profile.id,
        staffName: profile.full_name,
      };
      sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
      setSession(sess);
      return null;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return `Login error: ${msg}`;
    }
  }, []);

  // Admin Dedicated Login (Strictly uses Supabase Auth)
  const adminLogin = useCallback(async (email: string, password: string): Promise<string | null> => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return "Please provide your email address.";

    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (authError) {
        return authError.message || "Invalid login credentials. Please verify your email and password.";
      }

      if (!authData.user) {
        return "Authentication failed: No user record returned by Supabase.";
      }

      // Enforce Admin authorization
      const authCheck = await verifyAdminAuthorization(authData.user);
      if (!authCheck.authorized || !authCheck.profile) {
        await supabase.auth.signOut();
        return authCheck.error || "Access denied: Account lacks Admin privileges.";
      }

      const sess: Session = {
        role: "admin",
        staffId: authCheck.profile.id,
        staffName: authCheck.profile.full_name,
      };

      sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
      setSession(sess);
      return null;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return `Admin authentication failed: ${msg}`;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn("Sign out error:", err);
    }
    setSession(null);
    sessionStorage.removeItem(SS_KEY);
    localStorage.removeItem(SS_KEY);
  }, []);

  // RBAC Action Dispatcher: Enforces role permissions on state mutations
  const dispatchWithAuth = useCallback((action: Action) => {
    if (action.type === "HYDRATE") {
      dispatch(action);
      return;
    }

    const currentSession = session;
    if (!currentSession) {
      console.warn(`[RBAC] Blocked unauthenticated action: ${action.type}`);
      return;
    }

    const role = currentSession.role;

    // Admin-only actions
    const adminActions = [
      "ADD_STAFF",
      "UPDATE_STAFF",
      "TOGGLE_ACTIVE",
    ];
    if (adminActions.includes(action.type) && role !== "admin") {
      console.warn(`[RBAC] Forbidden: Role '${role}' cannot perform '${action.type}'`);
      return;
    }

    // Waiter actions
    if ((action.type === "ADD_ORDER" || action.type === "REQUEST_BILL") && role !== "waiter" && role !== "admin") {
      console.warn(`[RBAC] Forbidden: Role '${role}' cannot perform '${action.type}'`);
      return;
    }

    // Chef actions
    if (action.type === "MARK_RECEIVED" && role !== "chef" && role !== "admin") {
      console.warn(`[RBAC] Forbidden: Role '${role}' cannot perform '${action.type}'`);
      return;
    }

    // Order status transitions
    if (action.type === "SET_STATUS") {
      if (action.status === "served") {
        if (role !== "waiter" && role !== "admin") {
          console.warn(`[RBAC] Forbidden: Role '${role}' cannot mark order as served`);
          return;
        }
      } else if (["accepted", "preparing", "ready"].includes(action.status)) {
        if (role !== "chef" && role !== "admin") {
          console.warn(`[RBAC] Forbidden: Role '${role}' cannot update kitchen status to ${action.status}`);
          return;
        }
      }
    }

    // Cashier actions
    if (
      (action.type === "DECIDE_BILL" || action.type === "START_PAYMENT" || action.type === "VERIFY_PAYMENT") &&
      role !== "cashier" &&
      role !== "admin"
    ) {
      console.warn(`[RBAC] Forbidden: Role '${role}' cannot perform '${action.type}'`);
      return;
    }

    dispatch(action);
  }, [session]);

  return (
    <Ctx.Provider value={{ state, dispatch: dispatchWithAuth, session, login, adminLogin, logout, authLoading }}>
      {children}
    </Ctx.Provider>
  );
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be inside StoreProvider");
  return ctx;
}
