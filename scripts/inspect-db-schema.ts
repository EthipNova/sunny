import fs from "fs";
import { createClient } from "@supabase/supabase-js";

// Read environment variables from .env
const envContent = fs.readFileSync(".env", "utf-8");
const envVars: Record<string, string> = {};

envContent.split("\n").forEach((line) => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return;
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx !== -1) {
    envVars[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
  }
});

const url = envVars["VITE_SUPABASE_URL"];
const anonKey = envVars["VITE_SUPABASE_ANON_KEY"];

if (!url || !anonKey) {
  console.error("Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY");
  process.exit(1);
}

const supabase = createClient(url, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ALL_15_TABLES = [
  "profiles",
  "restaurant_tables",
  "menu_categories",
  "menu_items",
  "orders",
  "order_items",
  "order_status_history",
  "bill_requests",
  "bills",
  "bill_items",
  "payments",
  "payment_proofs",
  "notifications",
  "audit_logs",
  "restaurant_settings",
];

const RPCS_TO_CHECK = [
  "current_user_role",
  "create_waiter_order",
  "modify_waiter_order",
  "release_dining_table",
  "update_my_profile",
];

const TEST_ACCOUNTS = [
  { email: "admin@sunnyburger.com", role: "admin" },
  { email: "waiter1@sunnyburger.com", role: "waiter" },
  { email: "waiter2@sunnyburger.com", role: "waiter" },
  { email: "chef1@sunnyburger.com", role: "chef" },
  { email: "cashier1@sunnyburger.com", role: "cashier" },
];

async function inspectMainDb() {
  console.log("=======================================================================");
  console.log("SUNNY BURGER MAIN DATABASE SCHEMA & SECURITY INSPECTION");
  console.log("URL:", url);
  console.log("Mode: READ-ONLY INSPECTION");
  console.log("=======================================================================\n");

  // 1. Inspect Anon Read Permissions on all 15 tables
  console.log("--- 1. Anonymous Role Table Accessibility Check ---");
  for (const table of ALL_15_TABLES) {
    const { data, error, status } = await supabase.from(table).select("*").limit(1);
    if (error) {
      console.log(`  Table: ${table.padEnd(22)} | Status: ${status} | Code: ${error.code.padEnd(6)} | Msg: ${error.message} ${error.hint ? `(Hint: ${error.hint})` : ""}`);
    } else {
      console.log(`  Table: ${table.padEnd(22)} | Status: ${status} | OK: Accessible | Rows: ${data?.length || 0}`);
    }
  }

  // 2. Check Auth Status for Test Accounts
  console.log("\n--- 2. Supabase Auth Account Existence & Sign-in Check ---");
  let activeWaiterClient: any = null;
  let loggedInUser: any = null;

  for (const acc of TEST_ACCOUNTS) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: acc.email,
      password: "sunny123",
    });
    if (error) {
      console.log(`  Account: ${acc.email.padEnd(26)} | Role: ${acc.role.padEnd(8)} | Status: REJECTED (${error.message})`);
    } else if (data.user) {
      console.log(`  Account: ${acc.email.padEnd(26)} | Role: ${acc.role.padEnd(8)} | Status: AUTHENTICATED | UID: ${data.user.id}`);
      if (acc.role === "waiter" && !activeWaiterClient) {
        activeWaiterClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        await activeWaiterClient.auth.setSession({ access_token: data.session?.access_token, refresh_token: "" });
        loggedInUser = data.user;
      }
    }
  }

  // 3. Inspect Authenticated Waiter Permissions on all 15 tables (if waiter signed in)
  if (activeWaiterClient) {
    console.log(`\n--- 3. Authenticated Waiter (${loggedInUser.email}) Table Accessibility Check ---`);
    for (const table of ALL_15_TABLES) {
      const { data, error, status } = await activeWaiterClient.from(table).select("*").limit(1);
      if (error) {
        console.log(`  Table: ${table.padEnd(22)} | Status: ${status} | Code: ${error.code.padEnd(6)} | Msg: ${error.message}`);
      } else {
        console.log(`  Table: ${table.padEnd(22)} | Status: ${status} | OK: Accessible | Rows: ${data?.length || 0}`);
      }
    }
  } else {
    console.log("\n--- 3. Authenticated Table Accessibility Check: SKIPPED (No account could authenticate) ---");
  }

  // 4. Check RPC Function Existence
  console.log("\n--- 4. RPC Function Existence Check ---");
  for (const rpc of RPCS_TO_CHECK) {
    // Calling RPC with empty/dummy params to observe response (PGRST202 function not found vs 42501 permission vs 400 parameter)
    const { data, error, status } = await supabase.rpc(rpc, {});
    if (error) {
      console.log(`  RPC: ${rpc.padEnd(22)} | Status: ${status} | Code: ${error.code.padEnd(8)} | Msg: ${error.message}`);
    } else {
      console.log(`  RPC: ${rpc.padEnd(22)} | Status: ${status} | Response: Exists`);
    }
  }

  console.log("\n=======================================================================");
  console.log("INSPECTION COMPLETE");
  console.log("=======================================================================\n");
}

inspectMainDb().catch((err) => {
  console.error("Inspection error:", err);
});
