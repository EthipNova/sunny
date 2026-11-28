// Supabase Edge Function: admin-staff
// Secure server-side staff provisioning, updates, and password resets.
// Uses SUPABASE_SERVICE_ROLE_KEY strictly inside the Edge Function environment.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const VALID_ROLES = new Set(["waiter", "chef", "cashier", "admin"]);

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration missing Supabase credentials." }, 500);
    }

    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
      console.warn("[admin-staff] Auth rejected: Missing or malformed Authorization Bearer header.");
      return jsonResponse({ error: "Unauthorized: Missing Bearer token." }, 401);
    }

    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) {
      console.warn("[admin-staff] Auth rejected: Empty Bearer token.");
      return jsonResponse({ error: "Unauthorized: Empty Bearer token." }, 401);
    }

    // 1. Verify caller identity using the explicit JWT
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await userClient.auth.getUser(jwt);
    if (userError || !userData?.user) {
      console.warn("[admin-staff] Auth rejected: Invalid or expired JWT.", {
        reason: userError?.message || "No user returned",
      });
      return jsonResponse({ error: "Unauthorized: Invalid or expired session. Please sign in again." }, 401);
    }

    const callerId = userData.user.id;

    // 2. Verify active administrator role via service-role client
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      db: { schema: "public" },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerProfile, error: profError } = await adminClient
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", callerId)
      .maybeSingle();

    if (profError) {
      console.error("[admin-staff] Profile lookup failed for user:", {
        callerId,
        code: profError.code,
        error: profError.message,
      });
      return jsonResponse(
        { error: `Authorization check failed while reading profile: ${profError.message}` },
        500
      );
    }

    if (!callerProfile || callerProfile.id !== callerId) {
      console.warn("[admin-staff] Auth rejected: No matching public.profiles row.", { callerId });
      return jsonResponse(
        {
          error:
            "Forbidden: No profile record found in public.profiles for your user ID. Ensure your auth.users.id is linked to a public.profiles row with role='admin' and is_active=true.",
        },
        403
      );
    }

    if (callerProfile.is_active !== true) {
      console.warn("[admin-staff] Auth rejected: Administrator account is inactive.", {
        callerId,
        role: callerProfile.role,
      });
      return jsonResponse(
        { error: "Forbidden: Your account is currently inactive (is_active = false)." },
        403
      );
    }

    if (String(callerProfile.role).toLowerCase() !== "admin") {
      console.warn("[admin-staff] Auth rejected: Insufficient role.", {
        callerId,
        role: callerProfile.role,
      });
      return jsonResponse(
        {
          error: `Forbidden: Active administrator privileges required (current role: '${callerProfile.role}').`,
        },
        403
      );
    }

    const payload = await req.json();
    const action = payload?.action;

    // ─── ACTION: create_staff ───
    if (action === "create_staff") {
      const fullName = String(payload.full_name || "").trim();
      const username = String(payload.username || "").trim().toLowerCase();
      const password = String(payload.password || "");
      const role = String(payload.role || "").trim().toLowerCase();
      const phone = payload.phone ? String(payload.phone).trim() : null;
      const isActive = payload.is_active !== undefined ? Boolean(payload.is_active) : true;

      if (!fullName) return jsonResponse({ error: "Full name is required." }, 400);
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
        return jsonResponse(
          { error: "Username must be 3-30 characters (letters, numbers, ., _, -)." },
          400
        );
      }
      if (password.length < 8) {
        return jsonResponse({ error: "Password must be at least 8 characters long." }, 400);
      }
      if (!VALID_ROLES.has(role)) {
        return jsonResponse({ error: `Invalid role '${role}'.` }, 400);
      }

      // Check duplicate username
      const { data: existingUsername } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("username", username)
        .maybeSingle();

      if (existingUsername) {
        return jsonResponse({ error: `Username '@${username}' is already taken.` }, 409);
      }

      const authEmail = `${username}@staff.sunnyburger.local`;

      // Create Auth user
      const { data: createdAuth, error: createAuthError } = await adminClient.auth.admin.createUser({
        email: authEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, username, role },
      });

      if (createAuthError || !createdAuth?.user) {
        return jsonResponse(
          { error: `Failed to create auth user: ${createAuthError?.message || "Unknown error"}` },
          400
        );
      }

      const newUserId = createdAuth.user.id;

      // Insert into public.profiles
      const { data: createdProfile, error: insertProfError } = await adminClient
        .from("profiles")
        .insert({
          id: newUserId,
          full_name: fullName,
          username,
          email: authEmail,
          phone,
          role,
          is_active: isActive,
        })
        .select("id, full_name, username, email, phone, role, is_active, created_at, updated_at")
        .single();

      if (insertProfError || !createdProfile) {
        // Rollback auth user to prevent orphaned account
        await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
        return jsonResponse(
          { error: `Failed to create staff profile: ${insertProfError?.message || "Unknown error"}` },
          400
        );
      }

      await adminClient.from("audit_logs").insert({
        user_id: callerProfile.id,
        action: "CREATE_STAFF",
        table_name: "profiles",
        record_id: newUserId,
        new_values: { full_name: fullName, username, role, is_active: isActive },
      });

      return jsonResponse({ staff: createdProfile }, 201);
    }

    // ─── ACTION: reset_password ───
    if (action === "reset_password") {
      const staffId = String(payload.staff_id || "").trim();
      const newPassword = String(payload.new_password || "");

      if (!staffId) return jsonResponse({ error: "staff_id is required." }, 400);
      if (newPassword.length < 8) {
        return jsonResponse({ error: "New password must be at least 8 characters long." }, 400);
      }

      // Verify target profile exists and is strictly Waiter, Chef, or Cashier (never Admin)
      const { data: targetProfile, error: targetErr } = await adminClient
        .from("profiles")
        .select("id, full_name, email, role, is_active")
        .eq("id", staffId)
        .maybeSingle();

      if (targetErr) {
        return jsonResponse({ error: `Failed to verify target staff profile: ${targetErr.message}` }, 400);
      }
      if (!targetProfile) {
        return jsonResponse({ error: "Target staff account not found." }, 404);
      }

      const ELIGIBLE_STAFF_ROLES = new Set(["waiter", "chef", "cashier"]);
      if (!ELIGIBLE_STAFF_ROLES.has(String(targetProfile.role).toLowerCase())) {
        return jsonResponse(
          { error: "Forbidden: Only Waiter, Chef, and Cashier passwords can be changed here. Administrator accounts cannot be modified." },
          403
        );
      }

      // Update only the password in Supabase Auth without modifying email, role, or profile data
      const { error: resetErr } = await adminClient.auth.admin.updateUserById(targetProfile.id, {
        password: newPassword,
      });

      if (resetErr) {
        return jsonResponse({ error: `Failed to reset password: ${resetErr.message}` }, 400);
      }

      await adminClient.from("audit_logs").insert({
        user_id: callerProfile.id,
        action: "ADMIN_RESET_STAFF_PASSWORD",
        table_name: "profiles",
        record_id: targetProfile.id,
        new_values: { target_role: targetProfile.role, target_email: targetProfile.email },
      });

      return jsonResponse({ success: true });
    }

    return jsonResponse({ error: `Unsupported action '${action}'.` }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: `Internal error: ${msg}` }, 500);
  }
});
