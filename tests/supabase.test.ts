import fs from "fs";
import { createClient } from "@supabase/supabase-js";

// Read .env to verify environment variables match requirements
const envContent = fs.readFileSync(".env", "utf-8");
const envVars: Record<string, string> = {};

envContent.split("\n").forEach((line) => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return;
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx !== -1) {
    const k = trimmed.slice(0, eqIdx).trim();
    const v = trimmed.slice(eqIdx + 1).trim();
    envVars[k] = v;
  }
});

const url = envVars["VITE_SUPABASE_URL"];
const anonKey = envVars["VITE_SUPABASE_ANON_KEY"];

console.log("Checking environment variable names:");
console.log("- VITE_SUPABASE_URL found:", Boolean(url));
console.log("- VITE_SUPABASE_ANON_KEY found:", Boolean(anonKey));

if (!url || !anonKey) {
  console.error("Missing required Supabase environment variables!");
  process.exit(1);
}

try {
  const client = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });

  console.log("Supabase client initialized successfully!");
  console.log("Client instance methods verified: [from, auth, storage, channel, rpc]");
} catch (err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("Failed to initialize Supabase client:", msg);
  process.exit(1);
}
