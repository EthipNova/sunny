/**
 * Verification Suite for Staff Management, Username Auth, and RBAC
 */
import assert from "node:assert";
import fs from "node:fs";
import {
  AdminStaffService,
  validateUsername,
  validateStaffPassword,
  validateStaffEmail,
  generateStaffEmail,
} from "../src/services/adminStaffService.ts";

console.log("=======================================================================");
console.log("SUNNY BURGER - STAFF MANAGEMENT & RBAC VERIFICATION SUITE");
console.log("=======================================================================\n");

async function runTests() {
  // Test 1: Username & Password validation
  console.log("--- Test 1: Username & Password Validation ---");
  assert.notStrictEqual(validateUsername(""), null);
  assert.notStrictEqual(validateUsername("ab"), null);
  assert.notStrictEqual(validateUsername("bad user!"), null);
  assert.strictEqual(validateUsername("cashier_selam"), null);
  assert.strictEqual(validateUsername("waiter.1"), null);

  assert.notStrictEqual(validateStaffPassword(""), null);
  assert.notStrictEqual(validateStaffPassword("1234567"), null);
  assert.strictEqual(validateStaffPassword("StrongPass123"), null);

  assert.strictEqual(validateStaffEmail(""), null);
  assert.strictEqual(validateStaffEmail("waiter3@sunnyburger.com"), null);
  assert.notStrictEqual(validateStaffEmail("not-an-email"), null);

  assert.strictEqual(generateStaffEmail("abenu"), "abenu@gmail.com");
  assert.strictEqual(generateStaffEmail("  Henok  "), "henok@gmail.com");
  assert.strictEqual(generateStaffEmail("waiter01"), "waiter01@gmail.com");
  assert.strictEqual(generateStaffEmail("chef01"), "chef01@gmail.com");
  assert.strictEqual(generateStaffEmail("cashier01"), "cashier01@gmail.com");
  console.log("✓ PASSED: Username, email, and password validation rules enforced.\n");

  // Test 2: AdminStaffService validation rejects invalid inputs
  console.log("--- Test 2: AdminStaffService Rejects Invalid Inputs ---");
  let err1 = "";
  try {
    await AdminStaffService.createStaff({
      full_name: "",
      username: "cashier1",
      password: "Password123",
      role: "cashier",
      is_active: true,
    });
  } catch (e: any) {
    err1 = e.message;
  }
  assert.match(err1, /Full name is required/i);

  let err2 = "";
  try {
    await AdminStaffService.createStaff({
      full_name: "Selam",
      username: "waiter_selam",
      password: "123",
      role: "waiter",
      is_active: true,
    });
  } catch (e: any) {
    err2 = e.message;
  }
  assert.match(err2, /at least 8 characters/i);

  let err3 = "";
  try {
    await AdminStaffService.createStaff({
      full_name: "Selam",
      username: "waiter_selam",
      email: "invalid-email",
      password: "Password123",
      role: "waiter",
      is_active: true,
    });
  } catch (e: any) {
    err3 = e.message;
  }
  assert.match(err3, /valid email address/i);
  console.log("✓ PASSED: Invalid staff creation inputs rejected.\n");

  // Test 3: No SEED_STAFF / localStorage / fake login in auth or staff management
  console.log("--- Test 3: No Fake Login, Demo Buttons, or localStorage Staff Fallbacks ---");
  const storeSrc = fs.readFileSync("src/store/store.tsx", "utf-8");
  const loginSrc = fs.readFileSync("src/components/Login.tsx", "utf-8");
  const staffSvcSrc = fs.readFileSync("src/services/adminStaffService.ts", "utf-8");
  const staffPageSrc = fs.readFileSync("src/pages/AdminStaff.tsx", "utf-8");

  assert.strictEqual(storeSrc.includes("state.staff.find"), false, "store.tsx must not fall back to SEED_STAFF login");
  assert.strictEqual(loginSrc.includes("Quick Demo Access"), false, "Login.tsx must not have Quick Demo Access buttons");
  assert.strictEqual(loginSrc.includes("sunny123"), false, "Login.tsx must not contain demo passwords");
  assert.strictEqual(staffSvcSrc.includes("localStorage"), false, "adminStaffService must not use localStorage");
  assert.strictEqual(staffPageSrc.includes("SEED_STAFF"), false, "AdminStaff.tsx must not use SEED_STAFF");
  console.log("✓ PASSED: Real Supabase Auth and profiles enforced without mock fallbacks.\n");

  // Test 4: Edge Function & SQL Migration Security Invariants
  console.log("--- Test 4: Edge Function & Migration Security Invariants ---");
  const edgeFnSrc = fs.readFileSync("supabase/functions/admin-staff/index.ts", "utf-8");
  const migrationSrc = fs.readFileSync("supabase/migrations/20261128_staff_management_auth.sql", "utf-8");

  assert.strictEqual(edgeFnSrc.includes('String(callerProfile.role).toLowerCase() !== "admin"'), true, "Edge function must verify admin role");
  assert.strictEqual(edgeFnSrc.includes("callerProfile.is_active !== true"), true, "Edge function must verify active admin");
  assert.strictEqual(edgeFnSrc.includes("callerProfile.id !== callerId"), true, "Edge function must verify profile ID matches auth user ID");
  assert.strictEqual(edgeFnSrc.includes("userClient.auth.getUser(jwt)"), true, "Edge function must validate explicit JWT");
  assert.strictEqual(edgeFnSrc.includes("No profile record found in public.profiles"), true, "Edge function must report missing profile clearly");
  assert.strictEqual(edgeFnSrc.includes("deleteUser(newUserId)"), true, "Edge function must rollback auth user if profile insert fails");
  assert.strictEqual(edgeFnSrc.includes('.upsert('), true, "Edge function must upsert profile by Auth UUID");
  assert.strictEqual(edgeFnSrc.includes('.ilike("email", authEmail)'), true, "Edge function must reject duplicate emails");
  assert.strictEqual(edgeFnSrc.includes("password_hash:"), false, "Edge function must never store password_hash");
  assert.strictEqual(edgeFnSrc.includes("@gmail.com"), true, "Edge function must generate @gmail.com staff emails");
  assert.strictEqual(edgeFnSrc.includes("staff.sunnyburger.local"), false, "Edge function must not generate @staff.sunnyburger.local");
  assert.strictEqual(storeSrc.includes("staff.sunnyburger.local"), false, "store.tsx must not fall back to @staff.sunnyburger.local");
  assert.strictEqual(staffSvcSrc.includes("staff.sunnyburger.local"), false, "adminStaffService.ts must not reference @staff.sunnyburger.local");
  assert.strictEqual(staffPageSrc.includes("staff.sunnyburger.local"), false, "AdminStaff.tsx must not reference @staff.sunnyburger.local");
  assert.strictEqual(edgeFnSrc.includes("reset_password"), true, "Edge function must support admin password reset");
  assert.strictEqual(staffSvcSrc.includes("getAuthHeaders()"), true, "adminStaffService must attach current session Bearer JWT");
  assert.strictEqual(staffPageSrc.includes("staff-email"), true, "AdminStaff.tsx must provide email input");
  assert.strictEqual(staffPageSrc.includes("s.email"), true, "AdminStaff.tsx must display staff email");
  assert.strictEqual(migrationSrc.includes("uq_profiles_username_lower"), true, "Migration must enforce unique case-insensitive username");
  assert.strictEqual(migrationSrc.includes("resolve_staff_login_email"), true, "Migration must provide resolve_staff_login_email RPC");

  const consistencyMigSrc = fs.readFileSync("supabase/migrations/20261129_waiter_creation_consistency.sql", "utf-8");
  assert.strictEqual(consistencyMigSrc.includes("DROP NOT NULL"), true, "Consistency migration must ensure password_hash is nullable");
  assert.strictEqual(consistencyMigSrc.includes("uq_profiles_email_lower"), true, "Consistency migration must enforce unique email");
  assert.strictEqual(consistencyMigSrc.includes("GRANT SELECT, INSERT, UPDATE, DELETE ON public.waiter_names TO service_role"), true, "Consistency migration must grant service_role access to waiter_names");
  assert.strictEqual(consistencyMigSrc.includes("waiter_names_id_seq"), true, "Consistency migration must ensure waiter_names.id sequence default");

  assert.strictEqual(edgeFnSrc.includes('.from("waiter_names")'), true, "Edge function must insert waiter records into public.waiter_names");
  assert.strictEqual(edgeFnSrc.includes('role === "waiter"'), true, "Edge function must handle waiter-specific waiter_names storage");
  assert.strictEqual(edgeFnSrc.includes('.from("profiles").delete().eq("id", newUserId)'), true, "Edge function must rollback profiles row if waiter_names insert fails");
  assert.strictEqual(edgeFnSrc.includes('action === "remove_staff"'), true, "Edge function must support remove_staff action");
  assert.strictEqual(edgeFnSrc.includes("staffId === callerId"), true, "Edge function must prevent admin self-removal");
  assert.strictEqual(edgeFnSrc.includes("Cannot remove the last active administrator"), true, "Edge function must protect last active admin");
  assert.strictEqual(edgeFnSrc.includes("adminClient.auth.admin.deleteUser(staffId)"), true, "Edge function must remove Auth user on staff removal");
  assert.strictEqual(staffPageSrc.includes("Remove Staff Member"), true, "AdminStaff.tsx must render Remove Staff confirmation modal");
  assert.strictEqual(staffPageSrc.includes("Confirm Remove"), true, "AdminStaff.tsx must require explicit confirmation before removal");
  console.log("✓ PASSED: Edge Function and SQL migration security invariants verified.\n");

  // Test 5: Old "Change Password" panel removed from Shell & new Admin Staff Passwords panel enforced
  console.log("--- Test 5: Old Change Password Panel Removed & Staff Password Management Enforced ---");
  const shellSrc = fs.readFileSync("src/components/Shell.tsx", "utf-8");
  assert.strictEqual(shellSrc.includes("Change Password"), false, "Old Change Password button must be removed from Shell.tsx");
  assert.strictEqual(shellSrc.includes("AccountSettings"), false, "Old AccountSettings modal must be removed from Shell.tsx");

  const staffPwPageSrc = fs.readFileSync("src/pages/AdminStaffPasswords.tsx", "utf-8");
  const adminPageSrc = fs.readFileSync("src/pages/Admin.tsx", "utf-8");
  assert.strictEqual(adminPageSrc.includes("AdminStaffPasswords"), true, "Admin.tsx must include AdminStaffPasswords");
  assert.strictEqual(staffPwPageSrc.includes("Staff Password Management"), true, "AdminStaffPasswords must render Staff Password Management");
  assert.strictEqual(staffPwPageSrc.includes("Confirm Password Change"), true, "AdminStaffPasswords must require confirmation before submitting");
  assert.strictEqual(edgeFnSrc.includes('new Set(["waiter", "chef", "cashier"])'), true, "Edge function reset_password must restrict to waiter, chef, cashier");

  let mismatchErr = "";
  try {
    await AdminStaffService.resetStaffPassword("some-staff-id", "StrongPass123", "Mismatch123");
  } catch (e: any) {
    mismatchErr = e.message;
  }
  assert.match(mismatchErr, /do not match/i, "Mismatched password confirmation must be rejected");

  let emptyRemoveErr = "";
  try {
    await AdminStaffService.removeStaff("");
  } catch (e: any) {
    emptyRemoveErr = e.message;
  }
  assert.match(emptyRemoveErr, /Staff ID is required/i, "Empty staff ID must be rejected on removeStaff");
  console.log("✓ PASSED: Old Change Password panel removed and Admin Staff Password Management verified.\n");

  console.log("=======================================================================");
  console.log("ALL STAFF MANAGEMENT & RBAC TESTS PASSED (5 / 5)");
  console.log("=======================================================================");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
