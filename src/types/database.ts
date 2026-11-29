/**
 * TypeScript Data Contracts for Sunny Burger Database (Supabase / PostgreSQL)
 * Based on the authoritative schema definition and live Supabase tables.
 */

export type UserRole = "waiter" | "chef" | "cashier" | "admin";

export type OrderType = "dine_in" | "takeaway";

export type OrderStatusDb =
  | "placed"
  | "accepted"
  | "preparing"
  | "ready"
  | "served"
  | "cancelled";

export type PaymentStatusDb =
  | "unpaid"
  | "pending"
  | "awaiting_verification"
  | "verified"
  | "partially_paid"
  | "paid"
  | "rejected"
  | "refunded";

export type PaymentMethodDb = "cash" | "telebirr" | "cbe_birr";

export type TableStatus = "available" | "occupied" | "reserved" | "maintenance";

export type BillRequestStatus = "pending" | "requested" | "approved" | "rejected";

export type BillStatusDb = "issued" | "partially_paid" | "paid" | "cancelled";

// ─── 1. profiles ───
export interface ProfileDb {
  id: string; // UUID references auth.users.id
  full_name: string;
  email: string;
  password_hash?: string;
  phone?: string;
  role: UserRole;
  avatar_url?: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

// ─── 2. restaurant_tables ───
export interface RestaurantTableDb {
  id: number;
  table_number: string;
  capacity: number;
  status: TableStatus;
  location?: string;
  is_active: boolean;
  created_at?: string;
}

// ─── 3. menu_categories ───
export interface MenuCategoryDb {
  id: number;
  name: string;
  description?: string;
  image_url?: string;
  display_order: number;
  is_active: boolean;
  created_at?: string;
}

// ─── 4. menu_items ───
export interface MenuItemDb {
  id: number;
  category_id: number;
  name: string;
  description?: string;
  image_url?: string;
  price: number;
  is_available: boolean;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
  // Join helper
  category?: MenuCategoryDb;
}

// ─── 5. orders ───
export interface OrderDb {
  id: number;
  order_number: string;
  table_id: number | null;
  waiter_id: string;
  waiter_name?: string | null;
  order_type: OrderType;
  order_status: OrderStatusDb;
  payment_status: PaymentStatusDb;
  notes?: string;
  subtotal: number;
  discount_amount?: number;
  tax_amount?: number;
  service_charge?: number;
  total_amount: number;
  client_request_id?: string | null;
  created_at: string;
  updated_at?: string;
  // Joined relations
  table?: RestaurantTableDb;
  waiter?: ProfileDb;
  order_items?: OrderItemDb[];
  bill_requests?: BillRequestDb[];
  bills?: BillDb[];
}

// ─── 6. order_items ───
export interface OrderItemDb {
  id: number;
  order_id: number;
  menu_item_id: number;
  item_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  special_instructions?: string;
  created_at?: string;
  // Joined relation
  menu_item?: MenuItemDb;
}

// ─── 7. order_status_history ───
export interface OrderStatusHistoryDb {
  id: number;
  order_id: number;
  previous_status?: string;
  new_status: string;
  changed_by: string;
  notes?: string;
  changed_at: string;
}

// ─── 8. bill_requests ───
export interface BillRequestDb {
  id: number;
  order_id: number;
  requested_by: string;
  reviewed_by?: string;
  status: BillRequestStatus;
  request_note?: string;
  rejection_reason?: string;
  requested_at: string;
  reviewed_at?: string;
}

// ─── 9. bills ───
export interface BillDb {
  id: number;
  order_id: number;
  bill_request_id?: number;
  prepared_by: string;
  subtotal: number;
  discount_amount?: number;
  tax_amount?: number;
  service_charge?: number;
  total_amount: number;
  status: BillStatusDb;
  created_at: string;
  updated_at?: string;
  bill_items?: BillItemDb[];
}

// ─── 10. bill_items ───
export interface BillItemDb {
  id: number;
  bill_id: number;
  menu_item_id?: number;
  item_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

// ─── 11. payments ───
export interface PaymentDb {
  id: number;
  bill_id: number;
  cashier_id: string;
  payment_method: PaymentMethodDb;
  amount: number;
  transaction_reference?: string;
  status: PaymentStatusDb;
  amount_received?: number;
  change_amount?: number;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
}

// ─── 12. notifications ───
export interface NotificationDb {
  id: number;
  recipient_user_id?: string;
  recipient_role?: UserRole;
  order_id?: number;
  title: string;
  message: string;
  notification_type?: string;
  is_read: boolean;
  created_at: string;
}

// ─── 13. restaurant_settings ───
export interface RestaurantSettingsDb {
  id: number;
  restaurant_name: string;
  logo_url?: string;
  address?: string;
  phone?: string;
  currency: string;
  tax_rate: number;
  service_charge_rate: number;
  opening_time?: string;
  closing_time?: string;
  updated_at?: string;
}

// ─── 14. payment_proofs ───
export interface PaymentProofDb {
  id: number;
  payment_id: number;
  file_url: string;
  file_name?: string;
  file_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

// ─── 15. audit_logs ───
export interface AuditLogDb {
  id: number;
  user_id?: string;
  action: string;
  table_name: string;
  record_id: string;
  old_values?: Record<string, unknown> | null;
  new_values?: Record<string, unknown> | null;
  created_at: string;
}

// ─── Names imported by Cashier, cashierService, and authService ───
export interface DbProfile {
  id: string;
  full_name: string;
  email?: string;
  phone?: string;
  role: "waiter" | "chef" | "cashier" | "admin";
  avatar_url?: string;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DbRestaurantTable {
  id: string | number;
  table_number: string;
  capacity?: number;
  status?: "available" | "occupied" | "reserved";
  location?: string;
  is_active?: boolean;
  created_at?: string;
}

export interface DbMenuItem {
  id: string | number;
  category_id?: string | number | null;
  name: string;
  description?: string;
  image_url?: string;
  price: number;
  is_available?: boolean;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DbOrder {
  id: string | number;
  order_number?: string;
  table_id?: string | number | null;
  waiter_id?: string | null;
  waiter_name?: string | null;
  order_type?: "dine_in" | "takeaway";
  order_status?: string;
  status?: string;
  payment_status?: string;
  notes?: string;
  special_instructions?: string;
  subtotal?: number;
  discount_amount?: number;
  tax_amount?: number;
  service_charge?: number;
  total_amount?: number;
  total?: number;
  submitted_at?: string;
  served_at?: string;
  completed_at?: string;
  cancelled_at?: string;
  cancellation_reason?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DbOrderItem {
  id: string | number;
  order_id: string | number;
  menu_item_id?: string | number | null;
  item_name: string;
  quantity: number;
  unit_price: number;
  subtotal?: number;
  line_total?: number;
  special_instructions?: string;
  created_at?: string;
}

export interface DbBillRequest {
  id: string | number;
  order_id: string | number;
  requested_by?: string | null;
  reviewed_by?: string | null;
  status: "pending" | "requested" | "approved" | "rejected";
  subtotal?: number;
  discount_amount?: number;
  tax_amount?: number;
  service_charge?: number;
  total_amount?: number;
  request_note?: string;
  rejection_reason?: string;
  requested_at?: string;
  reviewed_at?: string;
}

export interface DbBillItem {
  id: string | number;
  bill_request_id?: string | number;
  bill_id?: string | number;
  menu_item_id?: string | number;
  item_name: string;
  quantity: number;
  unit_price: number;
  subtotal?: number;
  line_total?: number;
}

export interface DbPayment {
  id: string | number;
  order_id?: string | number;
  bill_id?: string | number;
  bill_request_id?: string | number;
  cashier_id?: string;
  payment_method: "cash" | "telebirr" | "cbe_birr";
  amount: number;
  transaction_reference?: string;
  status: "pending" | "awaiting_verification" | "verified" | "rejected" | "refunded";
  amount_received?: number;
  change_amount?: number;
  verified_by?: string;
  verified_at?: string;
  rejection_reason?: string;
  created_at?: string;
}

// ─── 16. Order History & Detail View Models ───
export interface OrderHistorySummary {
  id: number;
  order_number: string;
  order_type: OrderType;
  order_status: OrderStatusDb;
  payment_status: PaymentStatusDb;
  waiter_id: string;
  waiter_name: string | null;
  total_amount: number;
  subtotal: number;
  created_at: string;
  item_count: number;
}

export interface OrderHistoryPageResult {
  total_count: number;
  limit: number;
  offset: number;
  orders: OrderHistorySummary[];
}

export interface OrderDetailResult {
  order: {
    id: number;
    order_number: string;
    order_type: OrderType;
    order_status: OrderStatusDb;
    payment_status: PaymentStatusDb;
    waiter_id: string;
    waiter_name: string | null;
    notes?: string;
    subtotal: number;
    discount_amount: number;
    tax_amount: number;
    service_charge: number;
    total_amount: number;
    created_at: string;
    updated_at: string;
  };
  items: Array<{
    id: number;
    menu_item_id: number;
    item_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    special_instructions?: string;
    created_at: string;
  }>;
  status_history: Array<{
    id: number;
    previous_status: string | null;
    new_status: string;
    changed_by: string | null;
    notes: string | null;
    changed_at: string;
  }>;
  audit_entries: Array<{
    id: number;
    action: string;
    user_id: string | null;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
    created_at: string;
  }>;
  bill_state: {
    has_pending_bill_request: boolean;
    has_approved_bill_request: boolean;
    bill_exists: boolean;
    bill_requested_or_issued: boolean;
  };
  can_add_items: boolean;
  can_add_items_reason: string | null;
}

export interface HistoryFilterParams {
  waiterName?: string | null;
  orderType?: OrderType | null;
  orderStatus?: OrderStatusDb | null;
  startTime?: string | null;
  endTime?: string | null;
  search?: string | null;
  limit?: number;
  offset?: number;
}

export interface AddItemPayload {
  menuItemId: number;
  quantity: number;
  specialInstructions?: string;
}

export interface CreateWaiterOrderParams {
  p_order_type: OrderType;
  p_table_id: number | null;
  p_items: {
    menu_item_id: number;
    quantity: number;
    special_instructions?: string | null;
  }[];
  p_notes?: string;
  p_waiter_id?: string | null;
  p_waiter_name: string;
  p_credential: string;
  p_client_request_id?: string | null;
}

export interface CreateWaiterOrderSuccessResponse extends OrderDb {
  success: true;
  duplicate?: boolean;
  order_id?: number;
}

export interface CreateWaiterOrderFailureResponse {
  success: false;
  error: string;
  locked?: boolean;
  conflict?: boolean;
}

export type CreateWaiterOrderResponse =
  | CreateWaiterOrderSuccessResponse
  | CreateWaiterOrderFailureResponse;
