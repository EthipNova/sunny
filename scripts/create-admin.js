#!/usr/bin/env node
/**
 * CLI Utility to generate or register an Admin Account with a secure PBKDF2 hash.
 * Usage:
 *   node scripts/create-admin.js <username> <password> [fullName] [phoneNumber]
 * Example:
 *   node scripts/create-admin.js superadmin MySecurePassword123 "System Admin" "0911-000-000"
 */

const cryptoObj = globalThis.crypto;

function toHex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password) {
  const enc = new TextEncoder();
  const salt = cryptoObj.getRandomValues(new Uint8Array(16));

  const keyMaterial = await cryptoObj.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derived = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );

  return `pbkdf2:100000:${toHex(salt)}:${toHex(derived)}`;
}

async function main() {
  const args = process.argv.slice(2);
  const username = args[0] || "admin";
  const password = args[1] || "sunny123";
  const name = args[2] || "Kidus Haile";
  const phone = args[3] || "0917-890-123";

  console.log("Generating secure PBKDF2 hash for admin account...");
  const hashedPassword = await hashPassword(password);

  const staffRecord = {
    id: `s_admin_${Date.now()}`,
    name,
    role: "admin",
    username,
    password: hashedPassword,
    active: true,
    phone,
  };

  console.log("\n=======================================================");
  console.log("Sunny Burger Management System - Secure Admin Account");
  console.log("=======================================================");
  console.log("Username:      ", username);
  console.log("Password:      ", "[PROTECTED]");
  console.log("Full Name:     ", name);
  console.log("Phone:         ", phone);
  console.log("Role:          ", "admin");
  console.log("PBKDF2 Hash:   ", hashedPassword);
  console.log("=======================================================\n");
  console.log("To add this account into src/data/seed.ts (SEED_STAFF), use:");
  console.log(JSON.stringify(staffRecord, null, 2));
}

main().catch(console.error);
