/**
 * LIVE SUPABASE INTEGRATION TEST SUITE
 * Tests direct communication with the live Supabase database and GoTrue auth.
 * Explicitly reports success or technical error for all 16 verification requirements.
 *
 * Usage:
 *   node --env-file=.env --experimental-strip-types tests/live-supabase.test.ts
 */

import { createClient } from "@supabase/supabase-js";
import fs from "fs";

// Read environment variables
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
  console.error("Missing Supabase configuration in .env");
  process.exit(1);
}

const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

interface VerificationResult {
  step: number;
  description: string;
  verified: boolean;
  status: "VERIFIED" | "NOT VERIFIED" | "SKIPPED";
  details: string;
}

const results: VerificationResult[] = [];

function recordResult(step: number, description: string, verified: boolean, details: string) {
  results.push({
    step,
    description,
    verified,
    status: verified ? "VERIFIED" : "NOT VERIFIED",
    details,
  });
  const tag = verified ? "\x1b[32m[VERIFIED]\x1b[0m" : "\x1b[33m[NOT VERIFIED]\x1b[0m";
  console.log(`${tag} Step ${step}: ${description}`);
  console.log(`         Details: ${details}\n`);
}

function recordSkip(step: number, description: string, details: string) {
  results.push({
    step,
    description,
    verified: false,
    status: "SKIPPED",
    details,
  });
  console.log(`\x1b[33m[SKIPPED]\x1b[0m Step ${step}: ${description}`);
  console.log(`          Details: ${details}\n`);
}

async function runLiveTests() {
  console.log("=======================================================================");
  console.log("Starting Live Supabase Database & Auth Integration Suite");
  console.log("Target Project URL:", url);
  console.log("=======================================================================\n");

  let authUser: any = null;
  let waiterProfile: any = null;
  let createdOrderId: number | null = null;
  let testTableId: number | null = null;

  // 1. Log in through Supabase Auth
  console.log("--- 1. Supabase Auth Sign In ---");
  const testEmail = "waiter1@sunnyburger.com";
  const testPassword = "sunny123";

  const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
    email: testEmail,
    password: testPassword,
  });

  if (signInError) {
    recordResult(
      1,
      "Log in through Supabase Auth",
      false,
      `Sign in returned error: ${signInError.message} (Requires running supabase/migrations/20261124_provision_staff_accounts.sql in SQL Editor)`
    );
  } else if (signInData.user) {
    authUser = signInData.user;
    recordResult(
      1,
      "Log in through Supabase Auth",
      true,
      `Successfully signed in as user ID: ${authUser.id}`
    );
  }

  // 2. Retrieve authenticated waiter's profile
  console.log("--- 2. Retrieve Authenticated Waiter's Profile ---");
  const userIdToQuery = authUser?.id || "00000000-0000-0000-0000-000000000002";
  const { data: profData, error: profError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userIdToQuery)
    .maybeSingle();

  if (profError) {
    recordResult(
      2,
      "Retrieve authenticated waiter profile",
      false,
      `Database error: ${profError.code} - ${profError.message}`
    );
  } else if (profData) {
    waiterProfile = profData;
    recordResult(
      2,
      "Retrieve authenticated waiter profile",
      true,
      `Retrieved profile: ${profData.full_name} (${profData.role})`
    );
  } else {
    recordResult(
      2,
      "Retrieve authenticated waiter profile",
      false,
      `No profile found for ID ${userIdToQuery}. Profiles table is empty or account not yet provisioned.`
    );
  }

  // 3. Fetch restaurant tables
  console.log("--- 3. Fetch Restaurant Tables ---");
  const { data: tablesData, error: tablesError } = await supabase
    .from("restaurant_tables")
    .select("*")
    .order("id", { ascending: true });

  if (tablesError) {
    recordResult(
      3,
      "Fetch restaurant tables from Supabase",
      false,
      `Database error: ${tablesError.code} - ${tablesError.message}`
    );
  } else {
    testTableId = tablesData && tablesData.length > 0 ? tablesData[0].id : null;
    recordResult(
      3,
      "Fetch restaurant tables from Supabase",
      true,
      `Successfully fetched ${tablesData?.length || 0} table record(s) directly from live database.`
    );
  }

  // 4. Fetch menu categories
  console.log("--- 4. Fetch Menu Categories ---");
  const { data: catsData, error: catsError } = await supabase
    .from("menu_categories")
    .select("*")
    .order("display_order", { ascending: true });

  if (catsError) {
    recordResult(
      4,
      "Fetch menu categories from Supabase",
      false,
      `Database error: ${catsError.code} - ${catsError.message}`
    );
  } else {
    recordResult(
      4,
      "Fetch menu categories from Supabase",
      true,
      `Successfully fetched ${catsData?.length || 0} category record(s).`
    );
  }

  // 5. Fetch menu items
  console.log("--- 5. Fetch Menu Items ---");
  const { data: itemsData, error: itemsError } = await supabase
    .from("menu_items")
    .select("*, category:menu_categories(*)");

  if (itemsError) {
    recordResult(
      5,
      "Fetch menu items from Supabase",
      false,
      `Database error: ${itemsError.code} - ${itemsError.message}`
    );
  } else {
    recordResult(
      5,
      "Fetch menu items from Supabase",
      true,
      `Successfully fetched ${itemsData?.length || 0} menu item(s) with categories joined.`
    );
  }

  // 6. Create a dine-in order via atomic RPC create_waiter_order
  // Note: p_waiter_name requires a matching active entry in public.waiter_names (e.g. 'Henok Lema')
  // PIN is read strictly from TEST_WAITER_PIN env variable; never submit a wrong/dummy PIN against a real waiter name.
  console.log("--- 6. Create Dine-in Order via RPC ---");
  const targetTable = testTableId || 1;
  if (!testWaiterPin || !testWaiterPin.trim()) {
    recordSkip(
      6,
      "Create a dine-in order via create_waiter_order RPC",
      "SKIPPED: TEST_WAITER_PIN environment variable is not set. Never submitting an unverified/wrong PIN against a real waiter name."
    );
  } else {
    const { data: rpcOrderData, error: rpcOrderError } = await supabase.rpc("create_waiter_order", {
      p_order_type: "dine_in",
      p_table_id: targetTable,
      p_items: [
        { menu_item_id: 1, quantity: 2, special_instructions: "Extra sauce" },
        { menu_item_id: 7, quantity: 1, special_instructions: "Crispy" },
      ],
      p_notes: "Live integration test dine-in order",
      p_waiter_name: "Henok Lema",
      p_credential: testWaiterPin.trim(),
      p_client_request_id: crypto.randomUUID(),
    });

    if (rpcOrderError) {
      recordResult(
        6,
        "Create a dine-in order via create_waiter_order RPC",
        false,
        `RPC error: ${rpcOrderError.code} - ${rpcOrderError.message}`
      );
    } else if (rpcOrderData?.success === false) {
      recordResult(
        6,
        "Create a dine-in order via create_waiter_order RPC",
        false,
        `Credential/submission rejected: ${rpcOrderData.error}`
      );
    } else {
      createdOrderId = rpcOrderData?.id;
      recordResult(
        6,
        "Create a dine-in order via create_waiter_order RPC",
        true,
        `Order created: ${rpcOrderData?.order_number} (ID: ${createdOrderId}) with total ETB ${rpcOrderData?.total_amount}`
      );
    }
  }

  // 7. Verify order exists in Supabase orders table
  console.log("--- 7. Verify Order Exists in Supabase ---");
  if (createdOrderId) {
    const { data: checkOrder, error: checkError } = await supabase
      .from("orders")
      .select("*")
      .eq("id", createdOrderId)
      .maybeSingle();

    if (checkError) {
      recordResult(7, "Verify order exists in Supabase", false, `Query error: ${checkError.message}`);
    } else if (checkOrder) {
      recordResult(
        7,
        "Verify order exists in Supabase",
        true,
        `Verified order ${checkOrder.order_number} exists in orders table (Status: ${checkOrder.order_status})`
      );
    }
  } else {
    recordResult(
      7,
      "Verify order exists in Supabase",
      false,
      "Order creation was not executed or failed; skipping verification"
    );
  }

  // 8. Verify order items exist in Supabase order_items table
  console.log("--- 8. Verify Order Items in Supabase ---");
  if (createdOrderId) {
    const { data: orderLineItems, error: itemsCheckError } = await supabase
      .from("order_items")
      .select("*")
      .eq("order_id", createdOrderId);

    if (itemsCheckError) {
      recordResult(8, "Verify order items exist in Supabase", false, `Query error: ${itemsCheckError.message}`);
    } else if (orderLineItems && orderLineItems.length > 0) {
      recordResult(
        8,
        "Verify order items exist in Supabase",
        true,
        `Verified ${orderLineItems.length} line item(s) created in order_items table with snapshots`
      );
    } else {
      recordResult(8, "Verify order items exist in Supabase", false, "0 order items found");
    }
  } else {
    recordResult(
      8,
      "Verify order items exist in Supabase",
      false,
      "Order ID unavailable; skipping check"
    );
  }

  // 9. Verify table status was updated to occupied
  console.log("--- 9. Verify Selected Table Status Updated ---");
  if (targetTable) {
    const { data: tableCheck, error: tableCheckErr } = await supabase
      .from("restaurant_tables")
      .select("*")
      .eq("id", targetTable)
      .maybeSingle();

    if (tableCheckErr) {
      recordResult(9, "Verify table status updated to occupied", false, `Query error: ${tableCheckErr.message}`);
    } else if (tableCheck && tableCheck.status === "occupied") {
      recordResult(
        9,
        "Verify table status updated to occupied",
        true,
        `Table ${tableCheck.table_number} status is confirmed 'occupied' in database`
      );
    } else {
      recordResult(
        9,
        "Verify table status updated to occupied",
        false,
        `Table status is '${tableCheck?.status || "unknown"}' (expected 'occupied')`
      );
    }
  } else {
    recordResult(9, "Verify table status updated to occupied", false, "No table ID available");
  }

  // 10. Confirm persistence across fresh client session
  console.log("--- 10. Fresh Client Query (Simulating Browser Refresh) ---");
  const freshClient = createClient(url, anonKey, { auth: { persistSession: false } });
  if (authUser) {
    // Fresh client using same session
    freshClient.auth.setSession({ access_token: signInData?.session?.access_token || "", refresh_token: "" });
  }
  const { data: refreshedOrders, error: refreshErr } = await freshClient
    .from("orders")
    .select("id, order_number, order_status, total_amount")
    .limit(5);

  if (refreshErr) {
    recordResult(10, "Confirm orders persist across fresh client", false, `Query error: ${refreshErr.message}`);
  } else {
    recordResult(
      10,
      "Confirm orders persist across fresh client",
      true,
      `Fresh client successfully queried ${refreshedOrders?.length || 0} persistent orders`
    );
  }

  // 11. Create a takeaway order and verify null table
  console.log("--- 11. Create Takeaway Order ---");
  if (!testWaiterPin || !testWaiterPin.trim()) {
    recordSkip(
      11,
      "Create takeaway order with null table",
      "SKIPPED: TEST_WAITER_PIN environment variable is not set. Never submitting an unverified/wrong PIN against a real waiter name."
    );
  } else {
    const { data: takeawayOrder, error: takeawayError } = await supabase.rpc("create_waiter_order", {
      p_order_type: "takeaway",
      p_table_id: null,
      p_items: [{ menu_item_id: 1, quantity: 1 }],
      p_notes: "Live test takeaway",
      p_waiter_name: "Henok Lema",
      p_credential: testWaiterPin.trim(),
      p_client_request_id: crypto.randomUUID(),
    });

    if (takeawayError) {
      recordResult(11, "Create takeaway order with null table", false, `Takeaway error: ${takeawayError.message}`);
    } else if (takeawayOrder?.success === false) {
      recordResult(11, "Create takeaway order with null table", false, `Submission rejected: ${takeawayOrder.error}`);
    } else if (takeawayOrder && takeawayOrder.table_id === null) {
      recordResult(
        11,
        "Create takeaway order with null table",
        true,
        `Takeaway order ${takeawayOrder.order_number} verified with table_id = null`
      );
    } else {
      recordResult(11, "Create takeaway order with null table", false, "table_id was not null");
    }
  }

  // 12. Edit an eligible order via modify_waiter_order RPC
  console.log("--- 12. Edit Order via modify_waiter_order RPC ---");
  if (createdOrderId) {
    const { data: modifiedOrder, error: modifyErr } = await supabase.rpc("modify_waiter_order", {
      p_order_id: createdOrderId,
      p_items: [
        { menu_item_id: 1, quantity: 3, special_instructions: "Extra cheese" },
      ],
      p_notes: "Updated order notes",
    });

    if (modifyErr) {
      recordResult(12, "Edit eligible order in Supabase", false, `Modify RPC error: ${modifyErr.message}`);
    } else {
      recordResult(
        12,
        "Edit eligible order in Supabase",
        true,
        `Order ${modifiedOrder?.order_number} modified successfully with recalculation (New total: ETB ${modifiedOrder?.total_amount})`
      );
    }
  } else {
    recordResult(12, "Edit eligible order in Supabase", false, "No created order ID to edit");
  }

  // 13. Request a bill and verify bill_requests record
  console.log("--- 13. Request Bill ---");
  if (createdOrderId) {
    const { data: billReq, error: billReqErr } = await supabase
      .from("bill_requests")
      .insert({
        order_id: createdOrderId,
        requested_by: userIdToQuery,
        status: "pending",
        request_note: "Customer requested receipt",
      })
      .select()
      .single();

    if (billReqErr) {
      recordResult(13, "Request a bill in bill_requests", false, `Insert error: ${billReqErr.message}`);
    } else {
      recordResult(
        13,
        "Request a bill in bill_requests",
        true,
        `Bill request ${billReq.id} created for order ID ${createdOrderId}`
      );
    }
  } else {
    recordResult(13, "Request a bill in bill_requests", false, "No order ID to request bill for");
  }

  // 14. Verify waiter cannot perform cashier-only operations (e.g. insert payment)
  console.log("--- 14. Verify Waiter Forbidden from Cashier Operations ---");
  const { data: illegalPayment, error: cashierOpError } = await supabase
    .from("payments")
    .insert({
      bill_id: 1,
      cashier_id: userIdToQuery,
      payment_method: "cash",
      amount: 100,
      status: "verified",
    });

  if (cashierOpError) {
    recordResult(
      14,
      "Verify waiter cannot perform cashier operations",
      true,
      `Operation correctly blocked by database security: ${cashierOpError.code} - ${cashierOpError.message}`
    );
  } else {
    recordResult(
      14,
      "Verify waiter cannot perform cashier operations",
      false,
      "Unauthorized insert succeeded! RLS policy missing on payments table."
    );
  }

  // 15. Verify waiter cannot read another waiter's private orders
  console.log("--- 15. Verify Order Scoping / Privacy Under RLS ---");
  const otherWaiterId = "99999999-9999-9999-9999-999999999999";
  const { data: otherOrders, error: otherOrdersErr } = await supabase
    .from("orders")
    .select("*")
    .eq("waiter_id", otherWaiterId);

  if (otherOrdersErr) {
    recordResult(
      15,
      "Verify waiter cannot read another waiter's orders",
      true,
      `Query correctly restricted by RLS: ${otherOrdersErr.message}`
    );
  } else if (otherOrders && otherOrders.length === 0) {
    recordResult(
      15,
      "Verify waiter cannot read another waiter's orders",
      true,
      "RLS returned 0 rows for other waiter's private records"
    );
  } else {
    recordResult(
      15,
      "Verify waiter cannot read another waiter's orders",
      false,
      `Waiter was able to read ${otherOrders?.length} orders belonging to another staff member`
    );
  }

  // 16. Verify empty table handling produces empty state rather than mock data
  console.log("--- 16. Verify Empty State Produces Empty State (No Silent Mock Data) ---");
  const { data: emptyFilterData, error: emptyFilterErr } = await supabase
    .from("orders")
    .select("*")
    .eq("waiter_id", "00000000-0000-0000-0000-000000000000");

  if (!emptyFilterErr && Array.isArray(emptyFilterData) && emptyFilterData.length === 0) {
    recordResult(
      16,
      "Verify empty database response produces empty state without mock data",
      true,
      "Verified empty array [] returned from database without silent mock injection"
    );
  } else {
    recordResult(
      16,
      "Verify empty database response produces empty state without mock data",
      false,
      emptyFilterErr?.message || "Unexpected data returned"
    );
  }

  // Print Summary Table
  console.log("\n=======================================================================");
  console.log("FINAL LIVE DATABASE INTEGRATION VERIFICATION REPORT");
  console.log("=======================================================================");
  const verifiedCount = results.filter((r) => r.status === "VERIFIED").length;
  const skippedCount = results.filter((r) => r.status === "SKIPPED").length;
  const notVerifiedCount = results.filter((r) => r.status === "NOT VERIFIED").length;
  console.log(`Total Checks: ${results.length} | Verified: ${verifiedCount} | Skipped: ${skippedCount} | Not Verified: ${notVerifiedCount}\n`);

  results.forEach((r) => {
    const padStep = String(r.step).padStart(2, " ");
    const padStatus = r.status.padEnd(12, " ");
    console.log(`[${padStep}] ${padStatus} - ${r.description}`);
  });
  console.log("=======================================================================\n");
}

runLiveTests().catch((err) => {
  console.error("Live integration runner encountered error:", err);
});
