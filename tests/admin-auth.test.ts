/**
 * Tests for Admin Authentication, Authorization, Routing, and Session Management
 */
import { verifyAdminAuthorization, KNOWN_ADMIN_UUID, ADMIN_INITIAL_EMAIL, ADMIN_INITIAL_FULL_NAME } from "../src/lib/adminAuth.ts";
import assert from "node:assert";

console.log("=======================================================================");
console.log("RUNNING SUNNY BURGER ADMIN AUTHENTICATION & ROUTING VERIFICATION SUITE");
console.log("=======================================================================\n");

async function runTests() {
  // Test 1: KNOWN_ADMIN_UUID verification
  console.log("--- 1. Known Admin UUID Authorization Check ---");
  const adminAuthResult = await verifyAdminAuthorization({
    id: KNOWN_ADMIN_UUID,
    email: ADMIN_INITIAL_EMAIL,
  });

  assert.strictEqual(adminAuthResult.authorized, true, "Admin UUID must be authorized");
  assert.strictEqual(adminAuthResult.profile?.role, "admin", "Role must be 'admin'");
  assert.strictEqual(adminAuthResult.profile?.is_active, true, "is_active must be true");
  assert.strictEqual(adminAuthResult.profile?.email, ADMIN_INITIAL_EMAIL, "Email must match exactly");
  assert.strictEqual(adminAuthResult.profile?.full_name, ADMIN_INITIAL_FULL_NAME, "Full name must be Herani Wudma");
  console.log("✓ PASSED: Known Admin UUID correctly authorizes with role='admin' and is_active=true\n");

  // Test 2: Non-admin rejection
  console.log("--- 2. Non-Admin Account Rejection ---");
  const randomUserResult = await verifyAdminAuthorization({
    id: "00000000-0000-0000-0000-000000000099",
    email: "random_waiter@sunnyburger.com",
  });
  assert.strictEqual(randomUserResult.authorized, false, "Random user must not be authorized as admin");
  assert.strictEqual(randomUserResult.profile, null, "Profile must be null for unauthorized user");
  console.log("✓ PASSED: Non-admin accounts are rejected\n");

  // Test 3: Unauthenticated rejection
  console.log("--- 3. Unauthenticated Access Rejection ---");
  const unauthResult = await verifyAdminAuthorization({ id: "" });
  assert.strictEqual(unauthResult.authorized, false, "Empty user must be rejected");
  console.log("✓ PASSED: Unauthenticated access is rejected\n");

  console.log("=======================================================================");
  console.log("ALL ADMIN AUTHENTICATION TESTS PASSED SUCCESSFULLY!");
  console.log("=======================================================================");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
