/**
 * Verification Suite for Real Supabase Admin Menu Management
 * Verifies validation rules, real Supabase error propagation (no fake localStorage fallback),
 * and removal of all demo dishes from the codebase.
 */
import assert from "node:assert";
import fs from "node:fs";
import { AdminMenuService } from "../src/services/adminMenuService.ts";
import { SEED_STATE } from "../src/data/seed.ts";

console.log("=======================================================================");
console.log("SUNNY BURGER - REAL SUPABASE MENU MANAGEMENT VERIFICATION SUITE");
console.log("=======================================================================\n");

async function runTestSuite() {
  const adminId = "315cc137-3e12-4eeb-9f0f-2f7dff179704";

  // Test 1: Verify SEED_STATE has zero demo menu items
  console.log("--- Test 1: No demo dishes in SEED_STATE ---");
  assert.strictEqual(SEED_STATE.menu.length, 0, "SEED_STATE.menu must be empty (no demo dishes)");
  const seedFile = fs.readFileSync("src/data/seed.ts", "utf-8");
  assert.strictEqual(seedFile.includes("SEED_MENU"), false, "SEED_MENU must be removed from seed.ts");
  console.log("✓ PASSED: All demo dishes removed from seed data.\n");

  // Test 2: Verify no localStorage menu fallback exists in adminMenuService or waiterService
  console.log("--- Test 2: No localStorage or memoryStorage menu fallback ---");
  const adminSvcSrc = fs.readFileSync("src/services/adminMenuService.ts", "utf-8");
  const waiterSvcSrc = fs.readFileSync("src/services/waiterService.ts", "utf-8");
  assert.strictEqual(adminSvcSrc.includes("localStorage"), false, "adminMenuService must not use localStorage");
  assert.strictEqual(adminSvcSrc.includes("memoryStorage"), false, "adminMenuService must not use memoryStorage");
  assert.strictEqual(waiterSvcSrc.includes("sunny_burger_admin_dishes"), false, "waiterService must not use localStorage menu fallback");
  console.log("✓ PASSED: Services rely exclusively on real Supabase.\n");

  // Test 3: Refuse saving a dish without an image
  console.log("--- Test 3: Refuse dish creation without image ---");
  let failedMissingImage = false;
  try {
    await AdminMenuService.createDish(
      {
        name: "Test Burger",
        category_id: 1,
        price: 250,
        image_url: "",
      },
      adminId
    );
  } catch (err: any) {
    failedMissingImage = true;
    assert.match(err.message, /image is mandatory/i, "Error message must mention mandatory image");
  }
  assert.strictEqual(failedMissingImage, true, "Must throw an error when image is missing");
  console.log("✓ PASSED: System refuses to save a dish without an image.\n");

  // Test 4: Refuse invalid price (<= 0)
  console.log("--- Test 4: Refuse invalid price ---");
  let failedInvalidPrice = false;
  try {
    await AdminMenuService.createDish(
      {
        name: "Test Burger",
        category_id: 1,
        price: 0,
        image_url: "https://example.com/test.jpg",
      },
      adminId
    );
  } catch (err: any) {
    failedInvalidPrice = true;
    assert.match(err.message, /greater than 0 ETB/i, "Error message must validate price > 0");
  }
  assert.strictEqual(failedInvalidPrice, true, "Must throw an error when price is <= 0");
  console.log("✓ PASSED: System refuses to save a dish with invalid price.\n");

  // Test 5: Refuse empty dish name
  console.log("--- Test 5: Refuse missing dish name ---");
  let failedMissingName = false;
  try {
    await AdminMenuService.createDish(
      {
        name: "   ",
        category_id: 1,
        price: 180,
        image_url: "https://example.com/test.jpg",
      },
      adminId
    );
  } catch (err: any) {
    failedMissingName = true;
    assert.match(err.message, /name is required/i, "Error message must indicate name is required");
  }
  assert.strictEqual(failedMissingName, true, "Must throw an error when dish name is empty");
  console.log("✓ PASSED: System refuses to save a dish without a name.\n");

  // Test 6: Unauthenticated DB write to Supabase must fail with real error (no silent fake success)
  console.log("--- Test 6: Unauthenticated DB write fails loudly (no fake success) ---");
  let failedUnauthWrite = false;
  try {
    await AdminMenuService.createDish(
      {
        name: "Unauthorized Dish",
        category_id: 1,
        price: 200,
        image_url: "https://example.com/test.jpg",
      },
      adminId
    );
  } catch (err: any) {
    failedUnauthWrite = true;
    assert.match(err.message, /Failed to save dish to database/i);
  }
  assert.strictEqual(failedUnauthWrite, true, "Unauthenticated Supabase insert must throw real error");
  console.log("✓ PASSED: Unauthenticated writes are rejected by Supabase without faking success.\n");

  // Test 7: Unauthenticated dish deletion is rejected
  console.log("--- Test 7: Unauthenticated dish deletion is rejected ---");
  let failedUnauthDelete = false;
  try {
    await AdminMenuService.deleteDish(99999, adminId);
  } catch (err: any) {
    failedUnauthDelete = true;
    assert.match(err.message, /Authentication required|Unauthorized/i);
  }
  assert.strictEqual(failedUnauthDelete, true, "Unauthenticated deleteDish must throw authentication error");
  console.log("✓ PASSED: Unauthenticated dish deletion is rejected.\n");

  // Test 8: External URLs are skipped gracefully during Storage cleanup
  console.log("--- Test 8: External URLs skipped gracefully during Storage cleanup ---");
  const extCleanup = await AdminMenuService.removeStorageImageIfUnused("https://example.com/burger.jpg", 1);
  assert.strictEqual(extCleanup.removed, false);
  assert.strictEqual(extCleanup.skipped, true);
  assert.strictEqual(extCleanup.error, undefined);
  console.log("✓ PASSED: External image URLs do not fail or error during cleanup.\n");

  // Test 9: AdminMenu UI has permanent Delete confirmation modal & warning for image cleanup failures
  console.log("--- Test 9: AdminMenu UI delete confirmation & cleanup reporting ---");
  const adminMenuSrc = fs.readFileSync("src/pages/AdminMenu.tsx", "utf-8");
  assert.strictEqual(adminMenuSrc.includes("Delete Dish Permanently"), true, "Confirmation modal title must state permanent deletion");
  assert.strictEqual(adminMenuSrc.includes("Confirm Delete"), true, "Confirm Delete button must be present");
  assert.strictEqual(adminMenuSrc.includes("res.imageCleanupError"), true, "Must report imageCleanupError via warning toast");
  assert.strictEqual(adminSvcSrc.includes('profile.role !== "admin"') || adminSvcSrc.includes('adminProfile.role !== "admin"'), true, "Service must check admin role");
  console.log("✓ PASSED: AdminMenu UI and service deletion invariants verified.\n");

  console.log("=======================================================================");
  console.log("ALL REAL SUPABASE MENU MANAGEMENT TESTS PASSED (9 / 9)");
  console.log("=======================================================================");
}

runTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
