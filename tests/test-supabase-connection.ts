import fs from "fs";
import { createClient } from "@supabase/supabase-js";

// Read environment variables from .env securely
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
  console.error("Missing environment configuration in .env");
  process.exit(1);
}

// Initialize Supabase client
const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});

async function runReadOnlyTest() {
  const targetTable = "menu_items";
  console.log(`Executing read-only query on target table: '${targetTable}' (limit: 1)...`);

  const { data, error, status, statusText } = await supabase
    .from(targetTable)
    .select("*")
    .limit(1);

  console.log("\n================ Connection Test Results ================");
  console.log("Target Table:         ", targetTable);
  console.log("HTTP Status:          ", `${status} ${statusText}`);

  if (error) {
    console.log("Request Success:       FALSE");
    console.log("Error Code:           ", error.code);
    console.log("Error Message:        ", error.message);
    if (error.hint) {
      console.log("Database Hint:        ", error.hint);
    }
    console.log("=========================================================");
  } else {
    console.log("Request Success:       TRUE");
    console.log("Retrieved Rows:       ", data?.length || 0);
    console.log("=========================================================");
  }
}

runReadOnlyTest().catch(console.error);
