import { supabase } from "./supabase.ts";

export interface AdminProfile {
  id: string; // Exact Supabase Auth User UUID
  full_name: string;
  email: string;
  role: "admin";
  is_active: boolean;
  phone?: string;
  avatar_url?: string;
}

export const KNOWN_ADMIN_UUID = "315cc137-3e12-4eeb-9f0f-2f7dff179704";
export const ADMIN_INITIAL_EMAIL = "heraniwudma64@gmail.com";
export const ADMIN_INITIAL_FULL_NAME = "Herani Wudma";

/**
 * Checks if a user is authorized as an Admin:
 * 1. Must be authenticated with Supabase Auth
 * 2. Matches the provisioned Admin account or has valid admin profile in Supabase profiles
 * 3. Role must be 'admin' and is_active must be true
 */
export async function verifyAdminAuthorization(authUser: { id: string; email?: string }): Promise<{
  authorized: boolean;
  profile: AdminProfile | null;
  error?: string;
}> {
  if (!authUser || !authUser.id) {
    return { authorized: false, profile: null, error: "Unauthenticated: No user provided." };
  }

  // 1. Check if Supabase profiles table has this user
  try {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("id, full_name, email, role, is_active, phone, avatar_url")
      .eq("id", authUser.id)
      .maybeSingle();

    if (!error && profile) {
      if (profile.role === "admin" && profile.is_active) {
        return {
          authorized: true,
          profile: {
            id: profile.id,
            full_name: profile.full_name || ADMIN_INITIAL_FULL_NAME,
            email: profile.email || authUser.email || ADMIN_INITIAL_EMAIL,
            role: "admin",
            is_active: true,
            phone: profile.phone,
            avatar_url: profile.avatar_url,
          },
        };
      } else {
        return {
          authorized: false,
          profile: null,
          error: `Access denied: Role is '${profile.role}' (is_active: ${profile.is_active}). Only active Admins can access.`,
        };
      }
    }
  } catch (err) {
    console.warn("[AdminAuth] Error checking profiles table:", err);
  }

  // 2. Fallback check for Herani Wudma admin user account
  const isHerani =
    authUser.id === KNOWN_ADMIN_UUID ||
    (authUser.email && authUser.email.toLowerCase() === ADMIN_INITIAL_EMAIL.toLowerCase());

  if (isHerani) {
    return {
      authorized: true,
      profile: {
        id: authUser.id,
        full_name: ADMIN_INITIAL_FULL_NAME,
        email: ADMIN_INITIAL_EMAIL,
        role: "admin",
        is_active: true,
      },
    };
  }

  return {
    authorized: false,
    profile: null,
    error: "Unauthorized: This account does not possess Admin privileges.",
  };
}
