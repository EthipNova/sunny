/**
 * SUNNY BURGER OFFICIAL STAFF PROVISIONING SCRIPT (SUPABASE ADMIN API)
 * File: scripts/provision-staff.ts
 *
 * This is the PRIMARY AND SUPPORTED staff provisioning mechanism for Sunny Burger.
 * It uses the official @supabase/supabase-js Admin API (auth.admin.createUser /
 * auth.admin.updateUserById) to provision and maintain staff accounts.
 *
 * SECURITY INVARIANTS:
 * - The service role key is NEVER stored in .env and NEVER exposed to frontend code or Vite.
 * - This script must ONLY be executed in a trusted server-side / CI administrative environment.
 * - Passwords and service role credentials are NEVER logged or printed.
 * - Preserves existing staff roles and activation statuses for already-existing profiles.
 * - Guarantees 1:1 foreign-key linkage between auth.users.id and public.profiles.id.
 *
 * Usage:
 *   SUPABASE_SERVICE_ROLE_KEY="<your-secret-service-role-key>" \
 *     node --env-file=.env --experimental-strip-types scripts/provision-staff.ts
 *
 * Optional flags:
 *   --dry-run          Validate connections and list proposed changes without mutating.
 *   --force-roles      Override existing staff roles with default seed roles.
 *   --reset-passwords  Explicitly reset passwords of existing staff accounts to default seed passwords.
 */

import { createClient } from "@supabase/supabase-js";
import fs from "fs";

// Parse CLI flags
const args = process.argv.slice(2);
const isDryRun = args.includes("--dry-run");
const forceRoles = args.includes("--force-roles");
const resetPasswords = args.includes("--reset-passwords");

// Read URL from .env (only public URL, never read service role key from .env)
let url = process.env.VITE_SUPABASE_URL;
let serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url) {
  try {
    const envContent = fs.readFileSync(".env", "utf-8");
    envContent.split("\n").forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx !== -1) {
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        if (k === "VITE_SUPABASE_URL") url = v;
      }
    });
  } catch (err) {
    console.error("Failed to read .env file:", err);
  }
}

let _supabaseAdmin: ReturnType<typeof createClient> | null = null;
function getAdminClient() {
  if (_supabaseAdmin) return _supabaseAdmin;

  if (!url) {
    console.error("Error: VITE_SUPABASE_URL was not found in environment or .env file.");
    process.exit(1);
  }

  if (!serviceRoleKey) {
    console.log("=======================================================================");
    console.log("SUNNY BURGER — OFFICIAL STAFF PROVISIONING (SUPABASE ADMIN API)");
    console.log("=======================================================================");
    console.log("Status: Standby (SUPABASE_SERVICE_ROLE_KEY not set in process environment).");
    console.log("");
    console.log("Instructions for authorized administrators:");
    console.log("1. Obtain the service_role secret key from your Supabase Dashboard: ");
    console.log("   Project Settings -> API -> Project API Keys -> service_role (secret)");
    console.log("2. Run this script in a secure server-side terminal session:");
    console.log("   SUPABASE_SERVICE_ROLE_KEY=\"<service-role-key>\" node --env-file=.env --experimental-strip-types scripts/provision-staff.ts");
    console.log("");
    console.log("Security Notice:");
    console.log("- NEVER place SUPABASE_SERVICE_ROLE_KEY in frontend code or in client-side .env.");
    console.log("- Do not use raw SQL inserts into auth.users in managed Supabase production.");
    console.log("=======================================================================");
    process.exit(0);
  }

  _supabaseAdmin = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return _supabaseAdmin;
}

interface StaffSeed {
  email: string;
  fullName: string;
  defaultRole: "admin" | "waiter" | "chef" | "cashier";
  phone: string;
}

const standardStaff: StaffSeed[] = [
  {
    email: "admin@sunnyburger.com",
    fullName: "Kidus Haile",
    defaultRole: "admin",
    phone: "0911-000-001",
  },
  {
    email: "waiter1@sunnyburger.com",
    fullName: "Selam Tesfaye",
    defaultRole: "waiter",
    phone: "0911-000-002",
  },
  {
    email: "waiter2@sunnyburger.com",
    fullName: "Daniel Kebede",
    defaultRole: "waiter",
    phone: "0911-000-003",
  },
  {
    email: "chef1@sunnyburger.com",
    fullName: "Chef Dawit Bekele",
    defaultRole: "chef",
    phone: "0911-000-004",
  },
  {
    email: "cashier1@sunnyburger.com",
    fullName: "Tigist Alem",
    defaultRole: "cashier",
    phone: "0911-000-005",
  },
];

/**
 * Resolves a secure password for staff accounts without using hardcoded shared production credentials.
 * Precedence:
 * 1. Account-specific environment variable (e.g., STAFF_PASSWORD_ADMIN or STAFF_PASSWORD_WAITER1)
 * 2. Shared initial staff password environment variable (STAFF_INITIAL_PASSWORD or DEFAULT_STAFF_PASSWORD)
 * 3. In local development/testing with explicit ALLOW_DEV_DEFAULT_PASSWORD=true (strictly disabled in production): "sunny123"
 * 4. Missing configuration returns null to fail fast before mutation (no unrecoverable random passwords).
 */
export function getStaffAccountKey(staffEmail: string): string {
  return staffEmail.split("@")[0].toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

export function resolveStaffPassword(
  staffEmail: string,
  isProduction: boolean = process.env.NODE_ENV === "production"
): string | null {
  const accountKey = getStaffAccountKey(staffEmail);
  const specific = process.env[`STAFF_PASSWORD_${accountKey}`] || process.env[`${accountKey}_PASSWORD`];
  if (specific && specific.trim().length >= 8) {
    return specific.trim();
  }

  const shared = process.env.STAFF_INITIAL_PASSWORD || process.env.DEFAULT_STAFF_PASSWORD;
  if (shared && shared.trim().length >= 8) {
    return shared.trim();
  }

  // Development default: only permitted in non-production environments with explicit opt-in
  if (!isProduction && process.env.ALLOW_DEV_DEFAULT_PASSWORD === "true") {
    return "sunny123";
  }

  // In production, or when no password is explicitly configured: return null to fail before mutation
  return null;
}

export interface PreflightValidationResult {
  valid: boolean;
  missingPasswordAccounts: string[];
  newAccounts: string[];
  existingAccounts: string[];
}

/**
 * SEC-01: Validates that all proposed accounts (new creations and resets) have
 * valid password configurations before any mutation against Auth or Profiles begins.
 */
export function validateStaffProvisioningPreflight(
  allAuthUsers: any[],
  staffList: StaffSeed[] = standardStaff,
  options: { resetPasswords?: boolean; isProduction?: boolean } = {}
): PreflightValidationResult {
  const isProd = options.isProduction ?? (process.env.NODE_ENV === "production");
  const missingPasswordAccounts: string[] = [];
  const newAccounts: string[] = [];
  const existingAccounts: string[] = [];

  for (const staff of staffList) {
    const existing = allAuthUsers.find(
      (u) => u.email?.toLowerCase() === staff.email.toLowerCase()
    );
    if (existing) {
      existingAccounts.push(staff.email);
      if (options.resetPasswords) {
        const pw = resolveStaffPassword(staff.email, isProd);
        if (!pw) {
          missingPasswordAccounts.push(staff.email);
        }
      }
    } else {
      newAccounts.push(staff.email);
      const pw = resolveStaffPassword(staff.email, isProd);
      if (!pw) {
        missingPasswordAccounts.push(staff.email);
      }
    }
  }

  return {
    valid: missingPasswordAccounts.length === 0,
    missingPasswordAccounts,
    newAccounts,
    existingAccounts,
  };
}

/**
 * Reliable pagination helper to fetch all users from Supabase Auth
 * without missing existing accounts due to single-page retrieval limits.
 */
async function fetchAllAuthUsers(): Promise<any[]> {
  const supabaseAdmin = getAdminClient();
  const allUsers: any[] = [];
  const perPage = 100;
  let page = 1;
  let hasMore = true;

  while (hasMore) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage,
    });

    if (error) {
      throw new Error(`Failed to query auth.users (page ${page}): ${error.message}`);
    }

    if (!data?.users || data.users.length === 0) {
      hasMore = false;
    } else {
      allUsers.push(...data.users);
      if (data.users.length < perPage) {
        hasMore = false;
      } else {
        page++;
      }
    }
  }

  return allUsers;
}

async function provisionStaff() {
  const supabaseAdmin = getAdminClient();
  console.log("=======================================================================");
  console.log("SUNNY BURGER — EXECUTING OFFICIAL STAFF PROVISIONING");
  console.log("Mode:", isDryRun ? "DRY RUN (no database writes)" : "LIVE EXECUTION");
  console.log("Role Policy:", forceRoles ? "OVERRIDE ROLES (--force-roles enabled)" : "PRESERVE EXISTING ROLES");
  console.log("Password Policy:", resetPasswords ? "RESET EXISTING PASSWORDS (--reset-passwords enabled)" : "PRESERVE EXISTING PASSWORDS (default safe)");
  console.log("=======================================================================\n");

  const isProd = process.env.NODE_ENV === "production";

  let successCount = 0;
  let failCount = 0;

  // Pre-fetch all existing Auth users across all pages via reliable pagination
  const allAuthUsers = await fetchAllAuthUsers();
  console.log(`Discovered ${allAuthUsers.length} existing user(s) across all Auth pages.\n`);

  // SEC-01 Upfront Preflight Validation:
  // Validate that all accounts that would be created (or reset) have explicitly configured
  // valid passwords before the first Auth or Profile mutation begins.
  const preflight = validateStaffProvisioningPreflight(allAuthUsers, standardStaff, {
    resetPasswords,
    isProduction: isProd,
  });

  if (!preflight.valid) {
    const details = preflight.missingPasswordAccounts
      .map((email) => `${email} (set STAFF_INITIAL_PASSWORD or STAFF_PASSWORD_${getStaffAccountKey(email)})`)
      .join(", ");
    const errMsg =
      `[SECURITY CONFIG ERROR] Preflight validation failed: Missing required password configuration for: ${details}. ` +
      `Zero accounts were created or modified.`;

    if (isDryRun) {
      console.log(`[CONFIG REQUIRED] Preflight notice (Dry Run): Missing passwords for: ${details}\n`);
    } else {
      throw new Error(errMsg);
    }
  }

  for (const staff of standardStaff) {
    try {
      console.log(`Checking account: ${staff.email}...`);

      // 1. Check if user already exists in Supabase Auth (evaluated against complete user list)
      const existingAuthUser = allAuthUsers.find(
        (u) => u.email?.toLowerCase() === staff.email.toLowerCase()
      );

      let userId: string;

      if (existingAuthUser) {
        userId = existingAuthUser.id;
        console.log(`  Found existing Auth user ID: ${userId}`);

        // Check existing profile to preserve custom roles and statuses
        const { data: existingProfile } = await supabaseAdmin
          .from("profiles")
          .select("id, role, is_active, full_name, phone")
          .eq("id", userId)
          .maybeSingle();

        const roleToAssign = forceRoles ? staff.defaultRole : (existingProfile?.role || staff.defaultRole);
        // Invariant: Never reactivate disabled accounts; preserve existing is_active status
        const activeStatus = existingProfile ? Boolean(existingProfile.is_active) : true;

        if (existingProfile && existingProfile.is_active === false) {
          console.log(`  [SECURITY] Preserving disabled status (is_active: false) for ${staff.email}`);
        }

        if (!isDryRun) {
          // Construct update payload: preserve existing password unless --reset-passwords is explicitly passed
          const updatePayload: {
            email_confirm: boolean;
            user_metadata: { full_name: string; role: string };
            password?: string;
          } = {
            email_confirm: true,
            user_metadata: {
              full_name: existingProfile?.full_name || staff.fullName,
              role: roleToAssign,
            },
          };

          if (resetPasswords) {
            const newPassword = resolveStaffPassword(staff.email, isProd);
            if (!newPassword) {
              const accKey = getStaffAccountKey(staff.email);
              throw new Error(`[SECURITY ERROR] Missing password configuration for ${staff.email} (STAFF_PASSWORD_${accKey}).`);
            }
            updatePayload.password = newPassword;
            console.log(`  [SECURITY] Resetting password from explicit environment configuration (--reset-passwords active; password not printed)`);
          } else {
            console.log(`  [SECURITY] Preserving existing password (omitted from update; pass --reset-passwords to overwrite)`);
          }

          const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(userId, updatePayload);

          if (updateErr) {
            throw new Error(`Auth user update failed: ${updateErr.message}`);
          }

          // Upsert public.profiles linked to auth.users.id
          const { error: profErr } = await supabaseAdmin.from("profiles").upsert({
            id: userId,
            full_name: existingProfile?.full_name || staff.fullName,
            email: staff.email,
            role: roleToAssign,
            phone: existingProfile?.phone || staff.phone,
            is_active: activeStatus,
            updated_at: new Date().toISOString(),
          });

          if (profErr) {
            throw new Error(`Profile upsert failed: ${profErr.message}`);
          }
        }

        console.log(`  ✓ Account updated successfully (Role: ${roleToAssign}, Active: ${activeStatus})`);
      } else {
        console.log(`  Creating new Auth user for ${staff.email}...`);

        const initialPassword = resolveStaffPassword(staff.email, isProd);
        if (!initialPassword) {
          const accKey = getStaffAccountKey(staff.email);
          const errDetail =
            `[SECURITY CONFIG ERROR] Cannot create new staff account for ${staff.email}: ` +
            `missing required initial password configuration. ` +
            `Configure STAFF_INITIAL_PASSWORD or STAFF_PASSWORD_${accKey} (minimum 8 characters) before provisioning.`;

          if (isDryRun) {
            console.log(`  [CONFIG REQUIRED] Password missing for proposed account ${staff.email}. Set STAFF_INITIAL_PASSWORD or STAFF_PASSWORD_${accKey}.`);
          } else {
            throw new Error(errDetail);
          }
        }

        if (!isDryRun && initialPassword) {
          const { data: createData, error: createErr } = await supabaseAdmin.auth.admin.createUser({
            email: staff.email,
            password: initialPassword,
            email_confirm: true,
            user_metadata: {
              full_name: staff.fullName,
              role: staff.defaultRole,
            },
          });

          if (createErr || !createData.user) {
            throw new Error(`Auth user creation failed: ${createErr?.message || "Unknown error"}`);
          }

          userId = createData.user.id;

          // Upsert matching public.profiles
          const { error: profErr } = await supabaseAdmin.from("profiles").upsert({
            id: userId,
            full_name: staff.fullName,
            email: staff.email,
            role: staff.defaultRole,
            phone: staff.phone,
            is_active: true,
            updated_at: new Date().toISOString(),
          });

          if (profErr) {
            throw new Error(`Profile creation failed: ${profErr.message}`);
          }

          console.log(`  ✓ New account created and linked (User ID: ${userId}, Role: ${staff.defaultRole})`);
        } else {
          console.log(`  [DRY RUN] Would create user ${staff.email} with role ${staff.defaultRole}`);
        }
      }

      successCount++;
    } catch (err: unknown) {
      failCount++;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  ✗ Error provisioning ${staff.email}: ${msg}`);
      if (!isDryRun) {
        throw new Error(`[SECURITY ERROR] Provisioning halted at ${staff.email}: ${msg}`);
      }
    }
  }

  console.log("\n=======================================================================");
  console.log(`Staff Provisioning Completed: ${successCount} Succeeded, ${failCount} Failed`);
  console.log("=======================================================================\n");
}

const isMain = process.argv[1] && (
  process.argv[1].endsWith("provision-staff.ts") ||
  process.argv[1].endsWith("provision-staff.js")
);

if (isMain) {
  provisionStaff().catch((err) => {
    console.error("Fatal provisioning error:", err);
    process.exit(1);
  });
}
