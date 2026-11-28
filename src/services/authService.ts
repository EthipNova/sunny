import { supabase } from "../lib/supabase";
import type { Session, Role } from "../types";
import type { User } from "@supabase/supabase-js";
import type { DbProfile } from "../types/database";

/**
 * Normalizes username input to a valid email format.
 * If user enters "cashier1", converts to "cashier1@sunnyburger.com".
 */
export function normalizeStaffEmail(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes("@")) {
    return trimmed.toLowerCase();
  }
  return `${trimmed.toLowerCase()}@sunnyburger.com`;
}

/**
 * Maps Supabase Auth errors into clear, friendly user-facing messages.
 */
export function mapAuthError(err: unknown): string {
  if (!err) return "An unknown error occurred during sign in.";
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes("invalid login credentials")) {
    return "Account not found or wrong password. This staff account has not been created in Supabase Auth yet. Please ask your administrator to create the account via the Supabase Dashboard → Authentication → Users.";
  }
  if (lower.includes("email not confirmed")) {
    return "Account exists but email confirmation is pending. To fix: open the Supabase Dashboard → Authentication → Users, find this account, and click \"Send Confirmation Email\" or disable email confirmations under Authentication → Providers → Email.";
  }
  if (lower.includes("failed to fetch") || lower.includes("network")) {
    return "Network error: Unable to reach the Supabase authentication server. Please check your internet connection.";
  }
  if (lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Too many sign in attempts. Please wait a moment and try again.";
  }
  if (lower.includes("user not found")) {
    return "Staff user not found. Please verify your credentials or contact administrator.";
  }
  if (lower.includes("signup is disabled")) {
    return "Account registration is disabled. Please contact your administrator to create your staff account via the Supabase Dashboard.";
  }

  return msg;
}

/**
 * Determines role and staff info from user profile or metadata.
 */
export async function resolveStaffSession(user: User): Promise<Session> {
  const email = user.email || "";

  // 1. Try fetching from profiles table
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (!error && data) {
      const profile = data as DbProfile;
      if (profile.is_active === false) {
        throw new Error("This staff account is deactivated. Contact administrator.");
      }
      return {
        role: profile.role,
        staffId: String(profile.id),
        staffName: profile.full_name || email.split("@")[0] || "Staff",
      };
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("deactivated")) {
      throw err;
    }
    // Profile query might fail if table permission is denied or RLS is active
  }

  // 2. Check user metadata
  const meta = user.user_metadata || {};
  let role: Role = "cashier";
  if (meta.role && ["waiter", "chef", "cashier", "admin"].includes(meta.role)) {
    role = meta.role as Role;
  } else {
    // 3. Fallback: infer role from email
    const lowerEmail = email.toLowerCase();
    if (lowerEmail.includes("admin")) role = "admin";
    else if (lowerEmail.includes("chef")) role = "chef";
    else if (lowerEmail.includes("waiter")) role = "waiter";
    else role = "cashier";
  }

  const staffName = meta.full_name || meta.name || email.split("@")[0] || "Staff";

  return {
    role,
    staffId: user.id,
    staffName,
  };
}

/**
 * Performs real Supabase authentication with username/email and password.
 */
export async function signInWithStaffCredentials(
  identifier: string,
  password: string
): Promise<{ session: Session | null; error: string | null }> {
  try {
    const email = normalizeStaffEmail(identifier);
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return { session: null, error: mapAuthError(error) };
    }

    if (!data.user) {
      return { session: null, error: "Authentication succeeded but no user data was returned." };
    }

    const staffSession = await resolveStaffSession(data.user);
    return { session: staffSession, error: null };
  } catch (err: unknown) {
    return { session: null, error: mapAuthError(err) };
  }
}

/**
 * Signs out from Supabase Auth.
 */
export async function signOutStaff(): Promise<void> {
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore
  }
}

/**
 * Checks for an existing active Supabase session on startup.
 */
export async function getExistingSupabaseSession(): Promise<Session | null> {
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user) {
      return await resolveStaffSession(data.session.user);
    }
  } catch {
    // ignore
  }
  return null;
}
