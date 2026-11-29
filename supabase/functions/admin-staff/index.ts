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
      const rawEmail = payload.email ? String(payload.email).trim().toLowerCase() : "";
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
      if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        return jsonResponse({ error: "Please enter a valid email address." }, 400);
      }
      if (password.length < 8) {
        return jsonResponse({ error: "Password must be at least 8 characters long." }, 400);
      }
      if (!VALID_ROLES.has(role)) {
        return jsonResponse({ error: `Invalid role '${role}'.` }, 400);
      }

      const authEmail = rawEmail || `${username}@gmail.com`;

      // Check duplicate username in public.profiles
      const { data: existingUsername, error: usernameCheckErr } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("username", username)
        .maybeSingle();

      if (usernameCheckErr) {
        return jsonResponse(
          { error: `Failed to verify username availability: ${usernameCheckErr.message}` },
          500
        );
      }
      if (existingUsername) {
        return jsonResponse({ error: `Username '@${username}' is already taken.` }, 409);
      }

      // Check duplicate email in public.profiles
      const { data: existingEmail, error: emailCheckErr } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("email", authEmail)
        .maybeSingle();

      if (emailCheckErr) {
        return jsonResponse(
          { error: `Failed to verify email availability: ${emailCheckErr.message}` },
          500
        );
      }
      if (existingEmail) {
        return jsonResponse({ error: `Email '${authEmail}' is already registered.` }, 409);
      }

      // Create Auth user via Supabase Admin API (manages password hashing securely)
      const { data: createdAuth, error: createAuthError } = await adminClient.auth.admin.createUser({
        email: authEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, username, role },
      });

      if (createAuthError || !createdAuth?.user) {
        const authErrMsg = createAuthError?.message || "Unknown error";
        const isDuplicate =
          /already\s+(been\s+)?registered|already\s+exists|duplicate/i.test(authErrMsg);
        return jsonResponse(
          {
            error: isDuplicate
              ? `Email '${authEmail}' is already registered in authentication.`
              : `Failed to create auth user: ${authErrMsg}`,
          },
          isDuplicate ? 409 : 400
        );
      }

      const newUserId = createdAuth.user.id;
      const nowIso = new Date().toISOString();

      // Upsert into public.profiles using the exact Auth UUID (handles auth triggers safely).
      // Never write plaintext passwords or password_hash into public.profiles.
      const { data: createdProfile, error: insertProfError } = await adminClient
        .from("profiles")
        .upsert(
          {
            id: newUserId,
            full_name: fullName,
            username,
            email: authEmail,
            phone,
            role,
            is_active: isActive,
            created_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: "id" }
        )
        .select("id, full_name, username, email, phone, role, is_active, created_at, updated_at")
        .single();

      if (insertProfError || !createdProfile || createdProfile.id !== newUserId) {
        // Rollback auth user to prevent orphaned account
        await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
        return jsonResponse(
          { error: `Failed to create staff profile: ${insertProfError?.message || "UUID mismatch or empty profile"}` },
          400
        );
      }

      // For Waiters, also store the waiter record in public.waiter_names
      let waiterNameRecord: Record<string, unknown> | null = null;
      if (role === "waiter") {
        const { data: existingWaiterName, error: wnLookupErr } = await adminClient
          .from("waiter_names")
          .select("id, full_name, is_active, created_at")
          .ilike("full_name", fullName)
          .maybeSingle();

        if (wnLookupErr) {
          await adminClient.from("profiles").delete().eq("id", newUserId).catch(() => {});
          await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
          return jsonResponse(
            { error: `Failed to verify waiter_names record: ${wnLookupErr.message}` },
            500
          );
        }

        if (existingWaiterName) {
          const { data: updatedWn, error: wnUpdateErr } = await adminClient
            .from("waiter_names")
            .update({ is_active: isActive })
            .eq("id", existingWaiterName.id)
            .select("id, full_name, is_active, created_at")
            .single();

          if (wnUpdateErr || !updatedWn) {
            await adminClient.from("profiles").delete().eq("id", newUserId).catch(() => {});
            await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
            return jsonResponse(
              { error: `Failed to update waiter_names record: ${wnUpdateErr?.message || "Unknown error"}` },
              400
            );
          }
          waiterNameRecord = updatedWn;
        } else {
          const { data: insertedWn, error: wnInsertErr } = await adminClient
            .from("waiter_names")
            .insert({
              full_name: fullName,
              is_active: isActive,
              created_at: nowIso,
            })
            .select("id, full_name, is_active, created_at")
            .single();

          if (wnInsertErr || !insertedWn) {
            // Rollback both public.profiles and auth.users to prevent incomplete waiter accounts
            await adminClient.from("profiles").delete().eq("id", newUserId).catch(() => {});
            await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
            return jsonResponse(
              { error: `Failed to insert into waiter_names: ${wnInsertErr?.message || "Unknown error"}` },
              400
            );
          }
          waiterNameRecord = insertedWn;
        }
      }

      await adminClient.from("audit_logs").insert({
        user_id: callerProfile.id,
        action: "CREATE_STAFF",
        table_name: "profiles",
        record_id: newUserId,
        new_values: {
          full_name: fullName,
          username,
          email: authEmail,
          role,
          is_active: isActive,
          ...(waiterNameRecord ? { waiter_names_id: waiterNameRecord.id } : {}),
        },
      });

      return jsonResponse({ staff: createdProfile, waiter_name: waiterNameRecord }, 201);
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

    // ─── ACTION: remove_staff ───
    if (action === "remove_staff") {
      const staffId = String(payload.staff_id || "").trim();
      if (!staffId) return jsonResponse({ error: "staff_id is required." }, 400);

      if (staffId === callerId) {
        return jsonResponse(
          { error: "Forbidden: You cannot remove your own active administrator account." },
          400
        );
      }

      // 1. Fetch target profile by unique ID
      const { data: targetProfile, error: targetErr } = await adminClient
        .from("profiles")
        .select("id, full_name, username, email, role, is_active")
        .eq("id", staffId)
        .maybeSingle();

      if (targetErr) {
        return jsonResponse(
          { error: `Failed to verify target staff profile: ${targetErr.message}` },
          500
        );
      }
      if (!targetProfile) {
        return jsonResponse({ error: "Staff account not found." }, 404);
      }

      // Prevent removing the last active administrator
      if (String(targetProfile.role).toLowerCase() === "admin" && targetProfile.is_active) {
        const { count: otherActiveAdmins, error: adminCountErr } = await adminClient
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin")
          .eq("is_active", true)
          .neq("id", staffId);

        if (adminCountErr) {
          return jsonResponse(
            { error: `Failed to verify remaining administrators: ${adminCountErr.message}` },
            500
          );
        }
        if (!otherActiveAdmins || otherActiveAdmins < 1) {
          return jsonResponse(
            { error: "Cannot remove the last active administrator account." },
            409
          );
        }
      }

      // 2. Data integrity check: preserve historical orders, payments, bills, and status history
      const [ordersRes, paymentsRes, billsRes, billReqRes, historyRes] = await Promise.all([
        adminClient.from("orders").select("id", { count: "exact", head: true }).eq("waiter_id", staffId),
        adminClient
          .from("payments")
          .select("id", { count: "exact", head: true })
          .or(`cashier_id.eq.${staffId},verified_by.eq.${staffId}`),
        adminClient.from("bills").select("id", { count: "exact", head: true }).eq("prepared_by", staffId),
        adminClient
          .from("bill_requests")
          .select("id", { count: "exact", head: true })
          .or(`requested_by.eq.${staffId},reviewed_by.eq.${staffId}`),
        adminClient
          .from("order_status_history")
          .select("id", { count: "exact", head: true })
          .eq("changed_by", staffId),
      ]);

      const refs: string[] = [];
      if ((ordersRes.count || 0) > 0) refs.push(`${ordersRes.count} order(s)`);
      if ((paymentsRes.count || 0) > 0) refs.push(`${paymentsRes.count} payment(s)`);
      if ((billsRes.count || 0) > 0) refs.push(`${billsRes.count} bill(s)`);
      if ((billReqRes.count || 0) > 0) refs.push(`${billReqRes.count} bill request(s)`);
      if ((historyRes.count || 0) > 0) refs.push(`${historyRes.count} status history record(s)`);

      if (refs.length > 0) {
        return jsonResponse(
          {
            error: `Cannot permanently remove ${targetProfile.full_name} because they have existing historical records (${refs.join(", ")}). Deactivate the account instead to preserve order and payment history.`,
          },
          409
        );
      }

      // 3. Delete profile row by unique ID first (preserves Auth user if FK constraint blocks)
      const { error: deleteProfErr } = await adminClient
        .from("profiles")
        .delete()
        .eq("id", staffId);

      if (deleteProfErr) {
        const isFk = deleteProfErr.code === "23503" || /foreign key/i.test(deleteProfErr.message);
        return jsonResponse(
          {
            error: isFk
              ? `Cannot permanently remove ${targetProfile.full_name} because other database records reference this account. Deactivate the account instead.`
              : `Failed to delete staff profile: ${deleteProfErr.message}`,
          },
          isFk ? 409 : 400
        );
      }

      // 4. For Waiters, remove from public.waiter_names if no other profile shares the same name
      if (String(targetProfile.role).toLowerCase() === "waiter" && targetProfile.full_name) {
        const { count: sameNameWaiters } = await adminClient
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "waiter")
          .ilike("full_name", targetProfile.full_name);

        if (!sameNameWaiters || sameNameWaiters === 0) {
          await adminClient
            .from("waiter_names")
            .delete()
            .ilike("full_name", targetProfile.full_name);
        }
      }

      // 5. Delete associated Supabase Auth user
      const { error: deleteAuthErr } = await adminClient.auth.admin.deleteUser(staffId);
      if (deleteAuthErr && !/not found/i.test(deleteAuthErr.message)) {
        return jsonResponse(
          {
            error: `Profile deleted, but failed to remove Auth user: ${deleteAuthErr.message}`,
          },
          500
        );
      }

      await adminClient.from("audit_logs").insert({
        user_id: callerProfile.id,
        action: "REMOVE_STAFF",
        table_name: "profiles",
        record_id: staffId,
        old_values: {
          full_name: targetProfile.full_name,
          username: targetProfile.username,
          email: targetProfile.email,
          role: targetProfile.role,
          is_active: targetProfile.is_active,
        },
      });

      return jsonResponse({ success: true, removed_id: staffId });
    }

    return jsonResponse({ error: `Unsupported action '${action}'.` }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: `Internal error: ${msg}` }, 500);
  }
});
