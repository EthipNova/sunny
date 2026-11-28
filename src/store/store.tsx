import { createContext, useContext, useReducer, useEffect, useCallback, useState, type ReactNode } from "react";
import type { AppState, Order, MenuItem, Staff, OrderStatus, Session, PaymentMethod } from "../types";
import { computeTotal } from "../types";
import { SEED_STATE } from "../data/seed";
import { supabase } from "../lib/supabase";
import {
  signInWithStaffCredentials,
  signOutStaff,
  getExistingSupabaseSession,
  resolveStaffSession,
} from "../services/authService";

// ─── Storage Keys ───
const LS_KEY = "sunny-burger-state-v1";
const SS_KEY = "sunny-burger-session";
const BC_NAME = "sunny-burger";

// ─── Actions ───
type Action =
  | { type: "HYDRATE"; state: AppState }
  | { type: "ADD_ORDER"; order: Omit<Order, "id" | "createdAt" | "statusTimes" | "bill" | "payment">; nextNum: number }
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
        total: computeTotal(action.order.items),
        status: "submitted",
        createdAt: now,
        statusTimes: { submitted: now },
        bill: { status: "none" },
        payment: { status: "pending" },
      };
      return { ...state, orders: [...state.orders, order], nextOrderNum: action.nextNum + 1, version: v };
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
  dispatch: React.Dispatch<Action>;
  session: Session | null;
  login: (username: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
}

const Ctx = createContext<StoreCtx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, null, loadState);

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

  // Storage event fallback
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
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [state.version]);

  // Session state with sessionStorage quick-cache
  const [session, setSession] = useState<Session | null>(() => {
    try {
      const raw = sessionStorage.getItem(SS_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return null;
  });

  // Restore and synchronize Supabase Auth session on mount
  useEffect(() => {
    let mounted = true;

    // 1. Initial Supabase session restoration
    getExistingSupabaseSession().then((sbSession) => {
      if (!mounted) return;
      if (sbSession) {
        setSession(sbSession);
        sessionStorage.setItem(SS_KEY, JSON.stringify(sbSession));
      } else {
        // Clear cached session if Supabase has no active session
        sessionStorage.removeItem(SS_KEY);
        setSession(null);
      }
    });

    // 2. Real-time auth state change subscription
    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, sbSession) => {
      if (!mounted) return;
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        if (sbSession?.user) {
          try {
            const staffSession = await resolveStaffSession(sbSession.user);
            if (mounted) {
              setSession(staffSession);
              sessionStorage.setItem(SS_KEY, JSON.stringify(staffSession));
            }
          } catch {
            // ignore
          }
        }
      } else if (event === "SIGNED_OUT") {
        if (mounted) {
          setSession(null);
          sessionStorage.removeItem(SS_KEY);
        }
      }
    });

    return () => {
      mounted = false;
      authListener?.subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<string | null> => {
    const { session: staffSession, error } = await signInWithStaffCredentials(username, password);
    if (error) {
      return error;
    }
    if (staffSession) {
      setSession(staffSession);
      sessionStorage.setItem(SS_KEY, JSON.stringify(staffSession));
    }
    return null;
  }, []);

  const logout = useCallback(async () => {
    await signOutStaff();
    sessionStorage.removeItem(SS_KEY);
    setSession(null);
    window.location.reload();
  }, []);

  return (
    <Ctx.Provider value={{ state, dispatch, session, login, logout }}>
      {children}
    </Ctx.Provider>
  );
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be inside StoreProvider");
  return ctx;
}
