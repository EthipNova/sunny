import { supabase } from "../lib/supabase.ts";
import type { Role } from "../types.ts";

export interface StaffProfileRecord {
  id: string;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  role: Role;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface CreateStaffInput {
  full_name: string;
  username: string;
  email?: string;
  password: string;
  role: Role;
  phone?: string;
  is_active: boolean;
}

export interface UpdateStaffInput {
  full_name: string;
  username: string;
  role: Role;
  phone?: string;
  is_active: boolean;
}

const VALID_ROLES: Role[] = ["waiter", "chef", "cashier", "admin"];

export function validateUsername(username: string): string | null {
  const clean = username.trim().toLowerCase();
  if (!clean) return "Username is required.";
  if (!/^[a-z0-9._-]{3,30}$/.test(clean)) {
    return "Username must be 3–30 characters (letters, numbers, '.', '_', or '-').";
  }
  return null;
}

export function validateStaffPassword(password: string): string | null {
  if (!password) return "Password is required.";
  if (password.length < 8) return "Password must be at least 8 characters long.";
  return null;
}

export function generateStaffEmail(username: string): string {
  const clean = username.trim().toLowerCase();
  return `${clean}@gmail.com`;
}

export function validateStaffEmail(email?: string): string | null {
  const clean = (email || "").trim().toLowerCase();
  if (!clean) return null; // Optional: defaults to <username>@gmail.com
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return "Please enter a valid email address.";
  }
  return null;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token) {
    throw new Error("Your session has expired or is missing. Please sign in again as an administrator.");
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
  };
}

async function extractFunctionError(error: unknown, data: unknown): Promise<string> {
  if (data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string") {
    return (data as { error: string }).error;
  }
  if (error && typeof error === "object" && "context" in error) {
    try {
      const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
      if (ctx && typeof ctx.json === "function") {
        const parsed = await ctx.json();
        if (parsed?.error) return parsed.error;
      }
    } catch { /* ignore */ }
  }
  const msg = error instanceof Error ? error.message : String(error || "Unknown Edge Function error");
  if (msg.toLowerCase().includes("failed to send a request") || msg.includes("404")) {
    return "Staff provisioning Edge Function ('admin-staff') is not deployed or unreachable. Deploy supabase/functions/admin-staff first.";
  }
  return msg;
}

export class AdminStaffService {
  /**
   * Fetch all staff profiles from Supabase `public.profiles`.
   */
  static async fetchStaff(): Promise<StaffProfileRecord[]> {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, username, email, phone, role, is_active, created_at, updated_at")
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch staff records: ${error.message}`);
    }

    return (data || []).map((row: {
      id: string;
      full_name: string;
      username?: string | null;
      email: string;
      phone?: string | null;
      role: string;
      is_active: boolean;
      created_at: string;
      updated_at?: string;
    }) => ({
      id: row.id,
      full_name: row.full_name,
      username: row.username || (row.email ? row.email.split("@")[0] : ""),
      email: row.email,
      phone: row.phone,
      role: row.role as Role,
      is_active: Boolean(row.is_active),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  /**
   * Create a new staff account securely via the `admin-staff` Supabase Edge Function.
   */
  static async createStaff(input: CreateStaffInput): Promise<StaffProfileRecord> {
    if (!input.full_name.trim()) throw new Error("Full name is required.");
    const userErr = validateUsername(input.username);
    if (userErr) throw new Error(userErr);
    const emailErr = validateStaffEmail(input.email);
    if (emailErr) throw new Error(emailErr);
    const passErr = validateStaffPassword(input.password);
    if (passErr) throw new Error(passErr);
    if (!VALID_ROLES.includes(input.role)) throw new Error(`Invalid role '${input.role}'.`);

    const cleanUsername = input.username.trim().toLowerCase();
    const cleanEmail = input.email?.trim().toLowerCase() || generateStaffEmail(cleanUsername);
    const headers = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("admin-staff", {
      headers,
      body: {
        action: "create_staff",
        full_name: input.full_name.trim(),
        username: cleanUsername,
        email: cleanEmail,
        password: input.password,
        role: input.role,
        phone: input.phone?.trim() || null,
        is_active: input.is_active,
      },
    });

    if (error || !data?.staff) {
      const msg = await extractFunctionError(error, data);
      throw new Error(msg);
    }

    const row = data.staff;
    return {
      id: row.id,
      full_name: row.full_name,
      username: row.username,
      email: row.email,
      phone: row.phone,
      role: row.role as Role,
      is_active: Boolean(row.is_active),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  /**
   * Update staff profile details, role, and active status in `public.profiles`.
   */
  static async updateStaff(staffId: string, input: UpdateStaffInput, adminUserId: string): Promise<StaffProfileRecord> {
    if (!input.full_name.trim()) throw new Error("Full name is required.");
    const userErr = validateUsername(input.username);
    if (userErr) throw new Error(userErr);
    if (!VALID_ROLES.includes(input.role)) throw new Error(`Invalid role '${input.role}'.`);

    const cleanUsername = input.username.trim().toLowerCase();

    // Check duplicate username excluding current staff
    const { data: dup, error: dupErr } = await supabase
      .from("profiles")
      .select("id")
      .ilike("username", cleanUsername)
      .neq("id", staffId)
      .limit(1);

    if (dupErr) {
      throw new Error(`Failed to validate username uniqueness: ${dupErr.message}`);
    }
    if (dup && dup.length > 0) {
      throw new Error(`Username '@${cleanUsername}' is already assigned to another staff member.`);
    }

    const { data: oldRow } = await supabase
      .from("profiles")
      .select("full_name, username, role, phone, is_active")
      .eq("id", staffId)
      .maybeSingle();

    const updatePayload = {
      full_name: input.full_name.trim(),
      username: cleanUsername,
      role: input.role,
      phone: input.phone?.trim() || null,
      is_active: input.is_active,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from("profiles")
      .update(updatePayload)
      .eq("id", staffId)
      .select("id, full_name, username, email, phone, role, is_active, created_at, updated_at")
      .single();

    if (error || !data) {
      throw new Error(`Failed to update staff member: ${error?.message || "Permission denied or record not found."}`);
    }

    await supabase.from("audit_logs").insert({
      user_id: adminUserId,
      action: "UPDATE_STAFF",
      table_name: "profiles",
      record_id: staffId,
      old_values: oldRow || null,
      new_values: updatePayload,
    });

    return {
      id: data.id,
      full_name: data.full_name,
      username: data.username || cleanUsername,
      email: data.email,
      phone: data.phone,
      role: data.role as Role,
      is_active: Boolean(data.is_active),
      created_at: data.created_at,
      updated_at: data.updated_at,
    };
  }

  /**
   * Activate or deactivate a staff account.
   */
  static async toggleStaffActive(staffId: string, nextActive: boolean, adminUserId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("profiles")
      .update({ is_active: nextActive, updated_at: new Date().toISOString() })
      .eq("id", staffId)
      .select("is_active")
      .single();

    if (error || !data) {
      throw new Error(`Failed to update staff status: ${error?.message || "Permission denied."}`);
    }

    await supabase.from("audit_logs").insert({
      user_id: adminUserId,
      action: nextActive ? "ACTIVATE_STAFF" : "DEACTIVATE_STAFF",
      table_name: "profiles",
      record_id: staffId,
      new_values: { is_active: nextActive },
    });

    return Boolean(data.is_active);
  }

  /**
   * Fetch Waiter, Chef, and Cashier profiles eligible for Admin password management.
   * Excludes Admin accounts.
   */
  static async fetchEligibleStaffForPasswordManagement(): Promise<StaffProfileRecord[]> {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, username, email, phone, role, is_active, created_at, updated_at")
      .in("role", ["waiter", "chef", "cashier"])
      .order("role", { ascending: true })
      .order("full_name", { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch eligible staff accounts: ${error.message}`);
    }

    return (data || []).map((row: {
      id: string;
      full_name: string;
      username?: string | null;
      email: string;
      phone?: string | null;
      role: string;
      is_active: boolean;
      created_at: string;
      updated_at?: string;
    }) => ({
      id: row.id,
      full_name: row.full_name,
      username: row.username || (row.email ? row.email.split("@")[0] : ""),
      email: row.email,
      phone: row.phone,
      role: row.role as Role,
      is_active: Boolean(row.is_active),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  /**
   * Reset/change a Waiter, Chef, or Cashier password via the `admin-staff` Edge Function.
   */
  static async resetStaffPassword(staffId: string, newPassword: string, confirmPassword?: string): Promise<void> {
    if (!staffId) throw new Error("Please select a staff member.");
    const passErr = validateStaffPassword(newPassword);
    if (passErr) throw new Error(passErr);
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      throw new Error("New password and confirmation do not match.");
    }

    const headers = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("admin-staff", {
      headers,
      body: {
        action: "reset_password",
        staff_id: staffId,
        new_password: newPassword,
      },
    });

    if (error || !data?.success) {
      const msg = await extractFunctionError(error, data);
      throw new Error(msg);
    }
  }

  /**
   * Permanently remove a staff member (profile, role-specific waiter_names record, and Auth user)
   * via the `admin-staff` Edge Function, preserving historical order/payment records.
   */
  static async removeStaff(staffId: string): Promise<void> {
    if (!staffId || !staffId.trim()) {
      throw new Error("Staff ID is required.");
    }

    const headers = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("admin-staff", {
      headers,
      body: {
        action: "remove_staff",
        staff_id: staffId.trim(),
      },
    });

    if (error || !data?.success) {
      const msg = await extractFunctionError(error, data);
      throw new Error(msg);
    }
  }
}
