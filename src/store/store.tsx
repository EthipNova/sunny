import { createContext, useContext, useReducer, useState, useEffect, useCallback, type ReactNode } from "react";
import type { AppState, Order, MenuItem, Staff, OrderStatus, Session, PaymentMethod } from "../types";
import { computeTotal } from "../types";
import { SEED_STATE } from "../data/seed";
import { supabase } from "../lib/supabase";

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
  | { type: "ADD_MENU"; item: MenuItem }
  | { type: "UPDATE_MENU"; item: MenuItem }
  | { type: "DELETE_MENU"; id: string }
  | { type: "TOGGLE_AVAILABLE"; id: string }
  | { type: "ADD_STAFF"; staff: Staff }
  | { type: "UPDATE_STAFF"; staff: Staff }
  | { type: "TOGGLE_ACTIVE"; id: string }
  | { type: "RESET_DEMO" };

// ─── Reducer ───
function reducer(state: AppState, action: Action): AppState {
  const v = state.version + 1;
  switch (action.type) {
    case "HYDRATE":
      return action.state;

    case "ADD_ORDER": {
      const id = `SB-${1000 + action.nextNum}`;
      const now = Date.now();
      const order: Order = {
        ...action.order,
        id,
        orderType: action.order.orderType || (action.order.table > 0 ? "dine_in" : "takeaway"),
        total: computeTotal(action.order.items),
        status: "submitted",
        createdAt: now,
        statusTimes: { submitted: now },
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
          const payment = o.payment;
          const bill = o.bill;
          // Invariant: completed only when payment is paid
          if (action.status === "completed") return o; // handled by payment
          return { ...o, status: action.status, statusTimes: newTimes, payment, bill };
        }),
        version: v,
      };
    }

    case "MARK_RECEIVED": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId || o.status !== "submitted") return o;
          return { ...o, status: "received" as OrderStatus, statusTimes: { ...o.statusTimes, received: Date.now() } };
        }),
        version: v,
      };
    }

    case "REQUEST_BILL": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId || o.status !== "served") return o;
          return { ...o, bill: { status: "requested", requestedAt: Date.now() } };
        }),
        version: v,
      };
    }

    case "DECIDE_BILL": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          return { ...o, bill: { ...o.bill, status: action.approve ? "approved" : "rejected", decidedAt: Date.now() } };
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
                status: "completed" as OrderStatus,
                statusTimes: { ...o.statusTimes, completed: now },
                payment: { method: "cash", status: "paid", received, change: received - o.total, paidAt: now },
              };
            }
            return { ...o, payment: { method: "cash", status: "pending", received } };
          }
          return {
            ...o,
            payment: {
              method: action.method,
              status: "awaiting_verification",
              reference: action.reference,
              receiptDataUrl: action.receiptDataUrl,
            },
          };
        }),
        version: v,
      };
    }

    case "VERIFY_PAYMENT": {
      return {
        ...state,
        orders: state.orders.map((o) => {
          if (o.id !== action.orderId) return o;
          const now = Date.now();
          if (action.approve) {
            return {
              ...o,
              status: "completed" as OrderStatus,
              statusTimes: { ...o.statusTimes, completed: now },
              payment: { ...o.payment, status: "paid", paidAt: now },
            };
          }
          return { ...o, payment: { ...o.payment, status: "rejected" } };
        }),
        version: v,
      };
    }

    case "ADD_MENU":
      return { ...state, menu: [...state.menu, action.item], version: v };
    case "UPDATE_MENU":
      return { ...state, menu: state.menu.map((m) => (m.id === action.item.id ? action.item : m)), version: v };
    case "DELETE_MENU":
      return { ...state, menu: state.menu.filter((m) => m.id !== action.id), version: v };
    case "TOGGLE_AVAILABLE":
      return { ...state, menu: state.menu.map((m) => (m.id === action.id ? { ...m, available: !m.available } : m)), version: v };

    case "ADD_STAFF":
      return { ...state, staff: [...state.staff, action.staff], version: v };
    case "UPDATE_STAFF":
      return { ...state, staff: state.staff.map((s) => (s.id === action.staff.id ? action.staff : s)), version: v };
    case "TOGGLE_ACTIVE":
      return { ...state, staff: state.staff.map((s) => (s.id === action.id ? { ...s, active: !s.active } : s)), version: v };

    case "RESET_DEMO":
      return { ...SEED_STATE, version: v };

    default:
      return state;
  }
}

// ─── Load initial state ───
function loadState(): AppState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return SEED_STATE;
}

// ─── Context ───
interface StoreCtx {
  state: AppState;
  dispatch: (action: Action) => void;
  session: Session | null;
  login: (username: string, password: string) => Promise<string | null>;
  logout: () => void;
}

const Ctx = createContext<StoreCtx | null>(null);

function getInitialSession(): Session | null {
  try {
    const raw = localStorage.getItem(SS_KEY) || sessionStorage.getItem(SS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, null, loadState);
  const [session, setSession] = useState<Session | null>(getInitialSession);

  // Persist + broadcast on every state change
  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    try {
      const bc = new BroadcastChannel(BC_NAME);
      bc.postMessage({ type: "STATE", state });
      bc.close();
    } catch { /* ignore */ }
  }, [state]);

  // Listen for cross-tab updates
  useEffect(() => {
    const bc = new BroadcastChannel(BC_NAME);
    bc.onmessage = (e) => {
      if (e.data?.type === "STATE" && e.data.state.version > state.version) {
        dispatch({ type: "HYDRATE", state: e.data.state });
      }
    };
    return () => bc.close();
  }, [state.version]);

  // Storage event fallback for cross-tab state & session sync
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === LS_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed.version > state.version) {
            dispatch({ type: "HYDRATE", state: parsed });
          }
        } catch { /* ignore */ }
      }
      if (e.key === SS_KEY) {
        try {
          setSession(e.newValue ? JSON.parse(e.newValue) : null);
        } catch {
          setSession(null);
        }
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [state.version]);

  // Supabase session initialization & reactive listener
  useEffect(() => {
    // 1. Initial session verification
    supabase.auth.getSession().then(async ({ data: { session: authSession } }) => {
      if (authSession?.user) {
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
          try {
            localStorage.setItem(SS_KEY, JSON.stringify(sess));
            sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
          } catch { /* ignore */ }
          return;
        }
      }
      // If no valid auth user exists in Supabase, do NOT treat localStorage as authorization
      setSession(null);
      localStorage.removeItem(SS_KEY);
      sessionStorage.removeItem(SS_KEY);
    });

    // 2. onAuthStateChange reactive listener
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, authSession) => {
      if (event === "SIGNED_OUT" || !authSession?.user) {
        setSession(null);
        localStorage.removeItem(SS_KEY);
        sessionStorage.removeItem(SS_KEY);
      } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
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
          try {
            localStorage.setItem(SS_KEY, JSON.stringify(sess));
            sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
          } catch { /* ignore */ }

          // TEMPORARY TEST — remove after checking the result
          const { data, error } = await supabase.rpc("get_active_waiters");
          console.log("[TEST get_active_waiters]", { data, error });

          return;
        } else {
          setSession(null);
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Supabase Auth Integration: Handles staff login via supabase.auth.signInWithPassword
  const login = useCallback(async (username: string, password: string): Promise<string | null> => {
    const trimmedUser = username.trim().toLowerCase();
    const email = trimmedUser.includes("@") ? trimmedUser : `${trimmedUser}@sunnyburger.com`;

    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (authError) {
        console.warn("[Auth] Supabase signInWithPassword error:", authError.message);
        return authError.message || "Invalid username or password.";
      }

      if (!authData.user) {
        return "Authentication failed: No user returned.";
      }

      // Fetch corresponding staff profile from profiles table (explicitly restricted columns)
      const { data: profile, error: profError } = await supabase
        .from("profiles")
        .select("id, role, full_name, is_active")
        .eq("id", authData.user.id)
        .maybeSingle();

      if (profError) {
        console.warn("[Auth] Profile query failed:", profError.message);
        return `Failed to retrieve profile: ${profError.message}`;
      }

      if (!profile) {
        return "Staff profile not found for this account. Please verify database records.";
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

      try {
        localStorage.setItem(SS_KEY, JSON.stringify(sess));
        sessionStorage.setItem(SS_KEY, JSON.stringify(sess));
      } catch { /* ignore */ }
      setSession(sess);
      return null;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return `Login error: ${msg}`;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn("Sign out error:", err);
    }
    setSession(null);
    try {
      localStorage.removeItem(SS_KEY);
      sessionStorage.removeItem(SS_KEY);
    } catch { /* ignore */ }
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
      "ADD_MENU",
      "UPDATE_MENU",
      "DELETE_MENU",
      "TOGGLE_AVAILABLE",
      "RESET_DEMO",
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
    <Ctx.Provider value={{ state, dispatch: dispatchWithAuth, session, login, logout }}>
      {children}
    </Ctx.Provider>
  );
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be inside StoreProvider");
  return ctx;
}
