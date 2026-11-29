// ─── Brand Constants ───
export const BRAND_NAME = "SUNNY BURGER";
export const BRAND_GOLD = "#FFC42E";
export const BRAND_GOLD_DEEP = "#E0A800";
export const BRAND_SIDEBAR = "#121212";
export const BRAND_CANVAS = "#F5F5F4";
export const BRAND_INK = "#171717";

// ─── Roles ───
export type Role = "waiter" | "chef" | "cashier" | "admin";

// ─── Order Status Pipeline ───
export type OrderStatus =
  | "placed"
  | "submitted"
  | "received"
  | "accepted"
  | "preparing"
  | "ready"
  | "served"
  | "completed"
  | "cancelled";

export const ORDER_STATUS_FLOW: OrderStatus[] = [
  "submitted",
  "received",
  "accepted",
  "preparing",
  "ready",
  "served",
  "completed",
];

// ─── Bill & Payment ───
export type BillStatus = "none" | "requested" | "approved" | "rejected";
export type PaymentStatus =
  | "pending"
  | "awaiting_verification"
  | "verified"
  | "rejected"
  | "paid";
export type PaymentMethod = "cash" | "telebirr" | "cbe_birr";

// ─── Menu Item ───
export type MenuCategory = "Burgers" | "Sides" | "Drinks";

export interface MenuItem {
  id: string;
  name: string;
  category: MenuCategory;
  price: number;
  description: string;
  imageUrl?: string;
  available: boolean;
}

// ─── Staff ───
export interface Staff {
  id: string;
  name: string;
  role: Role;
  username: string;
  password: string;
  active: boolean;
  phone: string;
}

// ─── Order Item ───
export interface OrderItem {
  menuItemId: string;
  name: string;
  price: number;
  qty: number;
  specialInstructions?: string;
}

// ─── Order ───
export interface Order {
  id: string;
  dbId?: number;
  table: number; // legacy table numeric value for backwards compatibility
  tableId?: number | null; // actual database primary key restaurant_tables.id
  tableNumber?: string; // human-readable table identifier (e.g. "1", "Terrace-2")
  orderType?: "dine_in" | "takeaway";
  waiterId: string;
  waiterName: string;
  items: OrderItem[];
  notes: string;
  total: number;
  status: OrderStatus;
  createdAt: number;
  statusTimes: Partial<Record<OrderStatus, number>>;
  bill: {
    status: BillStatus;
    requestedAt?: number;
    decidedAt?: number;
    note?: string;
  };
  payment: {
    method?: PaymentMethod;
    status: PaymentStatus;
    received?: number;
    change?: number;
    reference?: string;
    receiptDataUrl?: string;
    paidAt?: number;
  };
}

// ─── App State ───
export interface AppState {
  menu: MenuItem[];
  staff: Staff[];
  orders: Order[];
  nextOrderNum: number;
  version: number;
}

// ─── Session ───
export interface Session {
  role: Role;
  staffId: string;
  staffName: string;
}

// ─── Helpers ───
export function fmtETB(n: number): string {
  return `ETB ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function elapsed(ts: number): string {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

export function elapsedMins(ts: number): number {
  return Math.floor((Date.now() - ts) / 60000);
}

export function nextOrderId(orders: Order[], nextNum: number): string {
  return `SB-${1000 + nextNum}`;
}

export function computeTotal(items: OrderItem[]): number {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0);
}
