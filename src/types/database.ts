// ─── Supabase Database Types (Sunny Burger Schema) ───

export interface DbProfile {
  id: string; // UUID references auth.users.id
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
