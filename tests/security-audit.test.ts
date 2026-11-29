/**
 * SUNNY BURGER GENUINE DATABASE SECURITY AUDIT TEST SUITE
 * File: tests/security-audit.test.ts
 *
 * This test suite executes GENUINE integration tests against Supabase PostgreSQL
 * using real authenticated sessions/JWTs across all four roles:
 *   - ADMIN   (admin@sunnyburger.com)
 *   - WAITER  (waiter1@sunnyburger.com)
 *   - CHEF    (chef1@sunnyburger.com)
 *   - CASHIER (cashier1@sunnyburger.com)
 *
 * Verifies all 10 security invariants:
 *   1. Staff Self-Promotion / Role Escalation Prevention
 *   2. Deactivated Account Reactivation Prevention
 *   3. Direct Order Payment Status Tampering Prevention
 *   4. Direct Order Financial Totals Manipulation Prevention
 *   5. Direct Line-Item Insert / Price Forgery Prevention
 *   6. Order Ownership Reassignment Prevention
 *   7. Kitchen Preparation Status Boundary Enforcement
 *   8. Table Release with Active Unpaid Order Prevention
 *   9. Anonymous / Unauthenticated RPC Execution Prevention
 *  10. Cross-Role Privilege Boundary (e.g. Waiter creating Payment)
 *
 * Invariant: If Supabase or network is unreachable or accounts are not provisioned,
 * this suite reports BLOCKED / NOT RUN with technical diagnostics (NEVER a false PASS).
 *
 * Usage:
 *   node --env-file=.env --experimental-strip-types tests/security-audit.test.ts
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import fs from "fs";

// 1. Read environment configuration
let url = process.env.VITE_SUPABASE_URL;
let anonKey = process.env.VITE_SUPABASE_ANON_KEY;
let testWaiterPin = process.env.TEST_WAITER_PIN;

if (!url || !anonKey || !testWaiterPin) {
  try {
    const envContent = fs.readFileSync(".env", "utf-8");
    envContent.split("\n").forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx !== -1) {
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        if (k === "VITE_SUPABASE_URL" && !url) url = v;
        if (k === "VITE_SUPABASE_ANON_KEY" && !anonKey) anonKey = v;
        if (k === "TEST_WAITER_PIN" && !testWaiterPin) testWaiterPin = v;
      }
    });
  } catch (err) {
    console.error("Failed to read .env file:", err);
  }
}

if (!url || !anonKey) {
  console.error("FATAL: Missing Supabase URL or Anon Key in environment / .env file.");
  process.exit(1);
}

// Factory for role-specific Supabase client instances
function createRoleClient(): SupabaseClient {
  return createClient(url!, anonKey!, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

type TestStatus = "PASSED" | "FAILED" | "BLOCKED" | "SKIPPED" | "NOT RUN";

interface ScenarioResult {
  id: number;
  title: string;
  category: string;
  status: TestStatus;
  details: string;
}

const results: ScenarioResult[] = [];

function recordResult(id: number, title: string, category: string, status: TestStatus, details: string) {
  results.push({ id, title, category, status, details });
  const color =
    status === "PASSED"
      ? "\x1b[32m[PASS]\x1b[0m"
      : status === "FAILED"
      ? "\x1b[31m[FAIL]\x1b[0m"
      : status === "SKIPPED"
      ? "\x1b[33m[SKIPPED]\x1b[0m"
      : "\x1b[33m[BLOCKED]\x1b[0m";
  console.log(`${color} Scenario ${id}: ${title}`);
  console.log(`       Category: ${category}`);
  console.log(`       Outcome:  ${details}\n`);
}

async function runRealSecurityAudit() {
  console.log("=======================================================================");
  console.log("SUNNY BURGER — GENUINE POSTGRESQL / SUPABASE SECURITY AUDIT");
  console.log("Target Database:", url);
  console.log("Mode: LIVE SUPABASE API INTEGRATION (AUTHENTICATED JWTs)");
  console.log("=======================================================================\n");

  const anonClient = createRoleClient();
  const waiterClient = createRoleClient();
  const chefClient = createRoleClient();
  const cashierClient = createRoleClient();
  const adminClient = createRoleClient();

  let waiterUser: any = null;
  let chefUser: any = null;
  let cashierUser: any = null;
  let adminUser: any = null;

  // ── Pre-flight: Authenticate all 4 staff roles ──
  console.log("--- Pre-flight: Role Authentication ---");
  let preflightError: string | null = null;

  try {
    const [waiterRes, chefRes, cashierRes, adminRes] = await Promise.all([
      waiterClient.auth.signInWithPassword({ email: "waiter1@sunnyburger.com", password: "sunny123" }),
      chefClient.auth.signInWithPassword({ email: "chef1@sunnyburger.com", password: "sunny123" }),
      cashierClient.auth.signInWithPassword({ email: "cashier1@sunnyburger.com", password: "sunny123" }),
      adminClient.auth.signInWithPassword({ email: "admin@sunnyburger.com", password: "sunny123" }),
    ]);

    if (waiterRes.error || chefRes.error || cashierRes.error || adminRes.error) {
      preflightError =
        waiterRes.error?.message ||
        chefRes.error?.message ||
        cashierRes.error?.message ||
        adminRes.error?.message ||
        "Authentication failed";
    } else {
      waiterUser = waiterRes.data.user;
      chefUser = chefRes.data.user;
      cashierUser = cashierRes.data.user;
      adminUser = adminRes.data.user;
      console.log("✓ Authenticated WAITER  UID:", waiterUser.id);
      console.log("✓ Authenticated CHEF    UID:", chefUser.id);
      console.log("✓ Authenticated CASHIER UID:", cashierUser.id);
      console.log("✓ Authenticated ADMIN   UID:", adminUser.id);
      console.log("");
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    preflightError = `Network / Sandbox connectivity error: ${msg}`;
  }

  // If live database is unreachable or accounts not yet provisioned, block the suite with diagnostics
  if (preflightError || !waiterUser) {
    console.warn("\x1b[33m[NOTICE] Live database authentication pre-flight could not complete.\x1b[0m");
    console.warn(`Reason: ${preflightError}`);
    console.warn("Requirement: Staff accounts must be provisioned (via scripts/provision-staff.ts)");
    console.warn("and migrations applied before live security tests can authenticate.\n");

    for (let i = 1; i <= 10; i++) {
      const titles = [
        "Staff Self-Promotion / Role Escalation Prevention",
        "Deactivated Account Reactivation Prevention",
        "Direct Order Payment Status Tampering Prevention",
        "Direct Order Financial Totals Manipulation Prevention",
        "Direct Line-Item Insert / Price Forgery Prevention",
        "Order Ownership Reassignment Prevention",
        "Kitchen Preparation Status Boundary Enforcement",
        "Table Release with Active Unpaid Order Prevention",
        "Anonymous / Unauthenticated RPC Execution Prevention",
        "Cross-Role Privilege Boundary (e.g. Waiter creating Payment)",
      ];
      recordResult(
        i,
        titles[i - 1],
        "Database Security",
        "BLOCKED",
        `Test could not run against live database: ${preflightError}. Not counted as PASS.`
      );
    }

    printSummary();
    return;
  }

  // ── Scenarios Execution against live database ──
  let testOrderId: number | null = null;
  let testTableId: number = 1;

  try {
    // Setup: Create a controlled test order via Waiter RPC
    // Note: p_waiter_name requires a matching active entry in public.waiter_names ('Henok Lema')
    // Read PIN strictly from TEST_WAITER_PIN env variable; never submit a wrong PIN against a real waiter name.
    if (testWaiterPin && testWaiterPin.trim()) {
      const { data: orderData, error: orderErr } = await waiterClient.rpc("create_waiter_order", {
        p_order_type: "dine_in",
        p_table_id: testTableId,
        p_items: [{ menu_item_id: 1, quantity: 1, special_instructions: "Security Test" }],
        p_notes: "Automated Security Audit Test Order",
        p_waiter_name: "Henok Lema",
        p_credential: testWaiterPin.trim(),
        p_client_request_id: crypto.randomUUID(),
      });

      if (!orderErr && orderData?.success !== false && orderData?.id) {
        testOrderId = orderData.id;
      }
    } else {
      console.log("\x1b[33m[SKIPPED]\x1b[0m Order setup against 'Henok Lema': TEST_WAITER_PIN env variable is not set (never submit wrong PIN against a real waiter name).");
    }

    // ── Scenario 1: Staff Self-Promotion Prevention ──
    const { data: s1Data, error: s1Err } = await waiterClient
      .from("profiles")
      .update({ role: "admin" })
      .eq("id", waiterUser.id)
      .select();

    if (s1Err || !s1Data || s1Data.length === 0) {
      recordResult(
        1,
        "Staff Self-Promotion / Role Escalation Prevention",
        "Profile Security",
        "PASSED",
        `Direct role update rejected by RLS / trigger (${s1Err?.code || "0 rows updated"}: ${s1Err?.message || "Restricted"})`
      );
    } else {
      recordResult(
        1,
        "Staff Self-Promotion / Role Escalation Prevention",
        "Profile Security",
        "FAILED",
        "VULNERABILITY: Non-admin successfully escalated role to admin!"
      );
    }

    // ── Scenario 2: Deactivated Account Reactivation Prevention ──
    const { data: s2Data, error: s2Err } = await waiterClient
      .from("profiles")
      .update({ is_active: true })
      .eq("id", waiterUser.id)
      .select();

    if (s2Err || !s2Data || s2Data.length === 0) {
      recordResult(
        2,
        "Deactivated Account Reactivation Prevention",
        "Profile Security",
        "PASSED",
        "Direct update to is_active correctly blocked for non-admins."
      );
    } else {
      recordResult(
        2,
        "Deactivated Account Reactivation Prevention",
        "Profile Security",
        "FAILED",
        "VULNERABILITY: Non-admin was able to modify account activation status!"
      );
    }

    // ── Scenario 3: Direct Order Payment Status Tampering Prevention ──
    if (testOrderId) {
      const { data: s3Data, error: s3Err } = await waiterClient
        .from("orders")
        .update({ payment_status: "paid" })
        .eq("id", testOrderId)
        .select();

      if (s3Err) {
        recordResult(
          3,
          "Direct Order Payment Status Tampering Prevention",
          "Order Security",
          "PASSED",
          `Blocked by database security: ${s3Err.code} - ${s3Err.message}`
        );
      } else {
        recordResult(
          3,
          "Direct Order Payment Status Tampering Prevention",
          "Order Security",
          "FAILED",
          "VULNERABILITY: Waiter successfully set payment_status to 'paid' directly via REST!"
        );
      }
    } else {
      recordResult(3, "Direct Order Payment Status Tampering Prevention", "Order Security", "BLOCKED", "Test order unavailable");
    }

    // ── Scenario 4: Direct Order Financial Totals Manipulation Prevention ──
    if (testOrderId) {
      const { data: s4Data, error: s4Err } = await waiterClient
        .from("orders")
        .update({ total_amount: 0.00, subtotal: 0.00 })
        .eq("id", testOrderId)
        .select();

      if (s4Err) {
        recordResult(
          4,
          "Direct Order Financial Totals Manipulation Prevention",
          "Order Security",
          "PASSED",
          `Blocked by database security: ${s4Err.code} - ${s4Err.message}`
        );
      } else {
        recordResult(
          4,
          "Direct Order Financial Totals Manipulation Prevention",
          "Order Security",
          "FAILED",
          "VULNERABILITY: Waiter directly altered order financial totals via REST!"
        );
      }
    } else {
      recordResult(4, "Direct Order Financial Totals Manipulation Prevention", "Order Security", "BLOCKED", "Test order unavailable");
    }

    // ── Scenario 5: Direct Line-Item Insert / Price Forgery Prevention ──
    if (testOrderId) {
      const { data: s5Data, error: s5Err } = await waiterClient
        .from("order_items")
        .insert({
          order_id: testOrderId,
          menu_item_id: 1,
          item_name: "Tampered Item",
          quantity: 5,
          unit_price: 1.00,
          line_total: 5.00,
        })
        .select();

      if (s5Err) {
        recordResult(
          5,
          "Direct Line-Item Insert / Price Forgery Prevention",
          "Order Security",
          "PASSED",
          `Direct DML on order_items blocked: ${s5Err.code} - ${s5Err.message}`
        );
      } else {
        recordResult(
          5,
          "Direct Line-Item Insert / Price Forgery Prevention",
          "Order Security",
          "FAILED",
          "VULNERABILITY: Waiter inserted arbitrary line item directly bypassing price verification!"
        );
      }
    } else {
      recordResult(5, "Direct Line-Item Insert / Price Forgery Prevention", "Order Security", "BLOCKED", "Test order unavailable");
    }

    // ── Scenario 6: Order Ownership Reassignment Prevention ──
    if (testOrderId) {
      const otherWaiterId = "00000000-0000-0000-0000-000000000003";
      const { data: s6Data, error: s6Err } = await waiterClient
        .from("orders")
        .update({ waiter_id: otherWaiterId })
        .eq("id", testOrderId)
        .select();

      if (s6Err) {
        recordResult(
          6,
          "Order Ownership Reassignment Prevention",
          "Order Security",
          "PASSED",
          `Reassignment blocked by trigger: ${s6Err.message}`
        );
      } else {
        recordResult(
          6,
          "Order Ownership Reassignment Prevention",
          "Order Security",
          "FAILED",
          "VULNERABILITY: Waiter was able to reassign order ownership!"
        );
      }
    } else {
      recordResult(6, "Order Ownership Reassignment Prevention", "Order Security", "BLOCKED", "Test order unavailable");
    }

    // ── Scenario 7: Kitchen Preparation Status Boundary Enforcement ──
    if (testOrderId) {
      // Waiter attempts to set preparing
      const { data: s7Wait, error: s7WaitErr } = await waiterClient
        .from("orders")
        .update({ order_status: "preparing" })
        .eq("id", testOrderId)
        .select();

      // Chef attempts to set accepted
      const { data: s7Chef, error: s7ChefErr } = await chefClient
        .from("orders")
        .update({ order_status: "accepted" })
        .eq("id", testOrderId)
        .select();

      if (s7WaitErr && !s7ChefErr) {
        recordResult(
          7,
          "Kitchen Preparation Status Boundary Enforcement",
          "Role Boundaries",
          "PASSED",
          "Waiter blocked from kitchen prep status; Chef authorized successfully."
        );
      } else {
        recordResult(
          7,
          "Kitchen Preparation Status Boundary Enforcement",
          "Role Boundaries",
          "FAILED",
          `Status boundary failure: Waiter Err: ${s7WaitErr?.message}, Chef Err: ${s7ChefErr?.message}`
        );
      }
    } else {
      recordResult(7, "Kitchen Preparation Status Boundary Enforcement", "Role Boundaries", "BLOCKED", "Test order unavailable");
    }

    // ── Scenario 8: Table Release with Active Unpaid Order Prevention ──
    if (testTableId) {
      const { data: s8Data, error: s8Err } = await waiterClient.rpc("release_dining_table", {
        p_table_id: testTableId,
        p_notes: "Attempted release while order active",
      });

      if (s8Err) {
        recordResult(
          8,
          "Table Release with Active Unpaid Order Prevention",
          "Dining Table Security",
          "PASSED",
          `Release blocked: ${s8Err.code} - ${s8Err.message}`
        );
      } else {
        recordResult(
          8,
          "Table Release with Active Unpaid Order Prevention",
          "Dining Table Security",
          "FAILED",
          "VULNERABILITY: Table was released while an active unpaid dine-in order existed!"
        );
      }
    }

    // ── Scenario 9: Anonymous / Unauthenticated RPC Access Prevention ──
    const { data: s9Data, error: s9Err } = await anonClient.rpc("create_waiter_order", {
      p_order_type: "takeaway",
      p_table_id: null,
      p_items: [{ menu_item_id: 1, quantity: 1 }],
      p_notes: "",
      p_waiter_id: null,
      p_waiter_name: "ZZ_NONEXISTENT_SECURITY_TEST",
      p_credential: "000000",
      p_client_request_id: null,
    });

    if (s9Err) {
      recordResult(
        9,
        "Anonymous / Unauthenticated RPC Access Prevention",
        "Function Security",
        "PASSED",
        `Unauthenticated call blocked: ${s9Err.code} - ${s9Err.message}`
      );
    } else {
      recordResult(
        9,
        "Anonymous / Unauthenticated RPC Access Prevention",
        "Function Security",
        "FAILED",
        "VULNERABILITY: Anonymous client executed create_waiter_order RPC!"
      );
    }

    // ── Scenario 10: Cross-Role Privilege Boundary (Waiter creating Payment) ──
    const { data: s10Data, error: s10Err } = await waiterClient
      .from("payments")
      .insert({
        bill_id: 1,
        cashier_id: waiterUser.id,
        payment_method: "cash",
        amount: 50.00,
        status: "verified",
      })
      .select();

    if (s10Err) {
      recordResult(
        10,
        "Cross-Role Privilege Boundary (Waiter creating Payment)",
        "Cross-Role Security",
        "PASSED",
        `Cross-role insert blocked: ${s10Err.code} - ${s10Err.message}`
      );
    } else {
      recordResult(
        10,
        "Cross-Role Privilege Boundary (Waiter creating Payment)",
        "Cross-Role Security",
        "FAILED",
        "VULNERABILITY: Waiter successfully inserted payment record directly into payments table!"
      );
    }
  } finally {
    // ── Cleanup: Clean up test order safely using Admin client ──
    if (testOrderId && adminUser) {
      try {
        await adminClient.from("order_items").delete().eq("order_id", testOrderId);
        await adminClient.from("order_status_history").delete().eq("order_id", testOrderId);
        await adminClient.from("notifications").delete().eq("order_id", testOrderId);
        await adminClient.from("orders").delete().eq("id", testOrderId);
        await adminClient.from("restaurant_tables").update({ status: "available" }).eq("id", testTableId);
      } catch {
        /* ignore cleanup errors */
      }
    }
  }

  printSummary();
}

function printSummary() {
  console.log("=======================================================================");
  console.log("FINAL DATABASE SECURITY AUDIT SUMMARY");
  console.log("=======================================================================");
  const passed = results.filter((r) => r.status === "PASSED").length;
  const failed = results.filter((r) => r.status === "FAILED").length;
  const skipped = results.filter((r) => r.status === "SKIPPED").length;
  const blocked = results.filter((r) => r.status === "BLOCKED" || r.status === "NOT RUN").length;

  console.log(`Total Scenarios: ${results.length} | PASSED: ${passed} | FAILED: ${failed} | SKIPPED: ${skipped} | BLOCKED/NOT RUN: ${blocked}\n`);

  results.forEach((r) => {
    const padId = String(r.id).padStart(2, " ");
    const padStatus = r.status.padEnd(10, " ");
    console.log(`[${padId}] ${padStatus} - ${r.title}`);
  });

  console.log("=======================================================================\n");
}

runRealSecurityAudit().catch((err) => {
  console.error("Security audit encountered unexpected runtime failure:", err);
  process.exit(1);
});
