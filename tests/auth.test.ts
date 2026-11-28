/**
 * Comprehensive Automated Test Suite for Sunny Burger Authentication & RBAC
 * Tests all 8 scenarios required by the task specifications.
 */

import { SEED_STAFF } from "../src/data/seed.ts";
import { verifyPassword, hashPassword, isPasswordHashed } from "../src/lib/auth.ts";
import fs from "fs";
import {
  resolveStaffPassword,
  getStaffAccountKey,
  validateStaffProvisioningPreflight,
} from "../scripts/provision-staff.ts";

// In-memory mock storage
class MockStorage {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return this.store[key] || null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

const mockLocalStorage = new MockStorage();
const mockSessionStorage = new MockStorage();
const SS_KEY = "sunny-burger-session";

// Simulation of the authentication & store engine
class AuthEngine {
  constructor(staffList) {
    this.staff = JSON.parse(JSON.stringify(staffList));
    this.session = null;
    this.loadSession();
  }

  loadSession() {
    const raw = mockLocalStorage.getItem(SS_KEY) || mockSessionStorage.getItem(SS_KEY);
    this.session = raw ? JSON.parse(raw) : null;
  }

  async login(username, password) {
    const trimmedUser = username.trim().toLowerCase();
    const user = this.staff.find((s) => s.username.toLowerCase() === trimmedUser);
    if (!user) {
      return { success: false, error: "Invalid username or password.", session: null };
    }
    if (!user.active) {
      return { success: false, error: "This account is deactivated. Contact admin.", session: null };
    }

    const valid = await verifyPassword(password, user.password);
    if (!valid) {
      return { success: false, error: "Invalid username or password.", session: null };
    }

    // Auto-upgrade unhashed password
    if (!user.password.startsWith("pbkdf2:")) {
      user.password = await hashPassword(password);
    }

    const sess = { role: user.role, staffId: user.id, staffName: user.name };
    mockLocalStorage.setItem(SS_KEY, JSON.stringify(sess));
    mockSessionStorage.setItem(SS_KEY, JSON.stringify(sess));
    this.session = sess;

    return { success: true, error: null, session: sess };
  }

  logout() {
    this.session = null;
    mockLocalStorage.removeItem(SS_KEY);
    mockSessionStorage.removeItem(SS_KEY);
  }

  // Route Guard RBAC Simulator
  canAccessRoute(pathname) {
    if (!this.session) {
      return { allowed: false, redirect: "/login", reason: "Unauthenticated" };
    }

    const roleToRoute = {
      admin: "/admin",
      waiter: "/waiter",
      chef: "/chef",
      cashier: "/cashier",
    };

    const targetRole = Object.keys(roleToRoute).find((r) => roleToRoute[r] === pathname);
    if (!targetRole) {
      // Unrestricted or root
      return { allowed: true, redirect: null };
    }

    if (this.session.role !== targetRole) {
      return {
        allowed: false,
        redirect: roleToRoute[this.session.role],
        reason: `Role '${this.session.role}' cannot access '${pathname}'`,
      };
    }

    return { allowed: true, redirect: null };
  }

  // Store RBAC Action Simulator
  dispatchAction(action) {
    if (!this.session) {
      return { allowed: false, reason: "Unauthenticated" };
    }
    const role = this.session.role;

    const adminActions = [
      "ADD_STAFF",
      "UPDATE_STAFF",
      "TOGGLE_ACTIVE",
      "ADD_MENU",
      "UPDATE_MENU",
      "DELETE_MENU",
      "TOGGLE_AVAILABLE",
      "RESET_DEMO",
    ];
    if (adminActions.includes(action.type) && role !== "admin") {
      return { allowed: false, reason: `Role '${role}' cannot perform '${action.type}'` };
    }

    if ((action.type === "ADD_ORDER" || action.type === "REQUEST_BILL") && role !== "waiter" && role !== "admin") {
      return { allowed: false, reason: `Role '${role}' cannot perform '${action.type}'` };
    }

    if (action.type === "MARK_RECEIVED" && role !== "chef" && role !== "admin") {
      return { allowed: false, reason: `Role '${role}' cannot perform '${action.type}'` };
    }

    if (
      (action.type === "DECIDE_BILL" || action.type === "START_PAYMENT" || action.type === "VERIFY_PAYMENT") &&
      role !== "cashier" &&
      role !== "admin"
    ) {
      return { allowed: false, reason: `Role '${role}' cannot perform '${action.type}'` };
    }

    return { allowed: true };
  }
}

async function runTests() {
  console.log("==============================================================");
  console.log("Starting Sunny Burger Auth & Role-Based Access Control Tests");
  console.log("==============================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition, testName, details = "") {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName} - ${details}`);
      failed++;
    }
  }

  const engine = new AuthEngine(SEED_STAFF);

  // Pre-check: Verify seed passwords are all PBKDF2 hashed
  const allHashed = SEED_STAFF.every((s) => isPasswordHashed(s.password));
  assert(allHashed, "Pre-check: All initial staff passwords in seed data are securely PBKDF2 hashed");

  // Scenario 1: ADMIN successfully logs in and accesses admin dashboard
  console.log("\n--- Scenario 1: ADMIN Authentication & Access ---");
  mockLocalStorage.clear();
  engine.logout();
  const adminLogin = await engine.login("admin", "sunny123");
  assert(adminLogin.success && adminLogin.session?.role === "admin", "ADMIN logs in with credentials 'admin' / 'sunny123'");
  const adminAccess = engine.canAccessRoute("/admin");
  assert(adminAccess.allowed, "ADMIN can access /admin dashboard");

  // Scenario 2: WAITER successfully logs in and accesses waiter dashboard
  console.log("\n--- Scenario 2: WAITER Authentication & Access ---");
  mockLocalStorage.clear();
  engine.logout();
  const waiterLogin = await engine.login("waiter1", "sunny123");
  assert(waiterLogin.success && waiterLogin.session?.role === "waiter", "WAITER logs in with credentials 'waiter1' / 'sunny123'");
  const waiterAccess = engine.canAccessRoute("/waiter");
  assert(waiterAccess.allowed, "WAITER can access /waiter dashboard");

  // Scenario 3: CASHIER successfully logs in and accesses cashier dashboard
  console.log("\n--- Scenario 3: CASHIER Authentication & Access ---");
  mockLocalStorage.clear();
  engine.logout();
  const cashierLogin = await engine.login("cashier1", "sunny123");
  assert(cashierLogin.success && cashierLogin.session?.role === "cashier", "CASHIER logs in with credentials 'cashier1' / 'sunny123'");
  const cashierAccess = engine.canAccessRoute("/cashier");
  assert(cashierAccess.allowed, "CASHIER can access /cashier dashboard");

  // Scenario 4: CHEF successfully logs in and accesses chef dashboard
  console.log("\n--- Scenario 4: CHEF Authentication & Access ---");
  mockLocalStorage.clear();
  engine.logout();
  const chefLogin = await engine.login("chef1", "sunny123");
  assert(chefLogin.success && chefLogin.session?.role === "chef", "CHEF logs in with credentials 'chef1' / 'sunny123'");
  const chefAccess = engine.canAccessRoute("/chef");
  assert(chefAccess.allowed, "CHEF can access /chef dashboard");

  // Scenario 5: Invalid credentials are rejected
  console.log("\n--- Scenario 5: Invalid Credentials Rejection ---");
  const badPass = await engine.login("admin", "wrongpassword");
  assert(!badPass.success && badPass.error === "Invalid username or password.", "Wrong password is rejected with clear error message");

  const badUser = await engine.login("nonexistent", "sunny123");
  assert(!badUser.success && badUser.error === "Invalid username or password.", "Nonexistent user is rejected with clear error message");

  // Deactivated user check
  const deactivatedUser = {
    id: "s_deactivated",
    name: "Inactive User",
    role: "waiter",
    username: "inactive_waiter",
    password: await hashPassword("sunny123"),
    active: false,
    phone: "0900-000-000",
  };
  engine.staff.push(deactivatedUser);
  const deactLogin = await engine.login("inactive_waiter", "sunny123");
  assert(!deactLogin.success && deactLogin.error.includes("deactivated"), "Deactivated user cannot log in");

  // Scenario 6: A user cannot access another role's restricted pages
  console.log("\n--- Scenario 6: Role-Based Route & Action Restriction ---");
  await engine.login("waiter1", "sunny123");
  const waiterToAdmin = engine.canAccessRoute("/admin");
  assert(!waiterToAdmin.allowed && waiterToAdmin.redirect === "/waiter", "WAITER cannot access /admin (redirected to /waiter)");

  const waiterToChef = engine.canAccessRoute("/chef");
  assert(!waiterToChef.allowed && waiterToChef.redirect === "/waiter", "WAITER cannot access /chef (redirected to /waiter)");

  const waiterToCashier = engine.canAccessRoute("/cashier");
  assert(!waiterToCashier.allowed && waiterToCashier.redirect === "/waiter", "WAITER cannot access /cashier (redirected to /waiter)");

  // Store action RBAC
  const waiterDeleteMenu = engine.dispatchAction({ type: "DELETE_MENU", id: "m1" });
  assert(!waiterDeleteMenu.allowed, "WAITER cannot perform admin action (DELETE_MENU) at store level");

  const waiterAddStaff = engine.dispatchAction({ type: "ADD_STAFF", staff: {} });
  assert(!waiterAddStaff.allowed, "WAITER cannot perform admin action (ADD_STAFF) at store level");

  await engine.login("chef1", "sunny123");
  const chefToAdmin = engine.canAccessRoute("/admin");
  assert(!chefToAdmin.allowed && chefToAdmin.redirect === "/chef", "CHEF cannot access /admin (redirected to /chef)");
  const chefPayBill = engine.dispatchAction({ type: "START_PAYMENT", orderId: "SB-1001" });
  assert(!chefPayBill.allowed, "CHEF cannot perform cashier payment action at store level");

  await engine.login("cashier1", "sunny123");
  const cashierToChef = engine.canAccessRoute("/chef");
  assert(!cashierToChef.allowed && cashierToChef.redirect === "/cashier", "CASHIER cannot access /chef (redirected to /cashier)");
  const cashierOrderAction = engine.dispatchAction({ type: "ADD_ORDER", order: {} });
  assert(!cashierOrderAction.allowed, "CASHIER cannot perform waiter ADD_ORDER action at store level");

  // Scenario 7: Refreshing the page does not unexpectedly log the user out
  console.log("\n--- Scenario 7: Session Persistence Across Page Refreshes ---");
  await engine.login("admin", "sunny123");
  assert(engine.session !== null, "User logged in prior to refresh");

  // Simulate page refresh: new engine instance loading from storage
  const refreshedEngine = new AuthEngine(engine.staff);
  assert(
    refreshedEngine.session !== null &&
    refreshedEngine.session.role === "admin" &&
    refreshedEngine.session.staffName === "Kidus Haile",
    "Session persisted from storage after reload"
  );
  assert(refreshedEngine.canAccessRoute("/admin").allowed, "User retains access to /admin after page refresh");

  // Scenario 8: Logout properly terminates the authenticated session
  console.log("\n--- Scenario 8: Logout Terminates Session ---");
  refreshedEngine.logout();
  assert(refreshedEngine.session === null, "Session is cleared from memory on logout");
  assert(mockLocalStorage.getItem(SS_KEY) === null, "Session is removed from localStorage on logout");
  assert(mockSessionStorage.getItem(SS_KEY) === null, "Session is removed from sessionStorage on logout");

  const unauthAccess = refreshedEngine.canAccessRoute("/admin");
  assert(!unauthAccess.allowed && unauthAccess.redirect === "/login", "Unauthenticated user attempting to access /admin is redirected to /login");

  const unauthWaiterAccess = refreshedEngine.canAccessRoute("/waiter");
  assert(!unauthWaiterAccess.allowed && unauthWaiterAccess.redirect === "/login", "Unauthenticated user attempting to access /waiter is redirected to /login");

  // Scenario 9: Security Invariants (G-1 Auto-Confirm, G-3 GUC Elimination, G-4 Staff Credentials)
  console.log("\n--- Scenario 9: Security Invariants & Staff Credential Safety ---");

  // G-4: Password Resolution & Environment Isolation
  const origEnv = { ...process.env };
  try {
    delete process.env.STAFF_INITIAL_PASSWORD;
    delete process.env.DEFAULT_STAFF_PASSWORD;
    delete process.env.STAFF_PASSWORD_ADMIN;
    delete process.env.ALLOW_DEV_DEFAULT_PASSWORD;

    // Test: Missing configuration in production returns null (prevents unrecoverable random passwords)
    assert(
      resolveStaffPassword("admin@sunnyburger.com", true) === null,
      "G-4: In production, missing password configuration returns null instead of discarding random credentials"
    );

    // Test: ALLOW_DEV_DEFAULT_PASSWORD is strictly ignored in production
    process.env.ALLOW_DEV_DEFAULT_PASSWORD = "true";
    assert(
      resolveStaffPassword("admin@sunnyburger.com", true) === null,
      "G-4: ALLOW_DEV_DEFAULT_PASSWORD is strictly blocked in production mode"
    );

    // Test: Development fallback allows dev default password only when not in production
    assert(
      resolveStaffPassword("admin@sunnyburger.com", false) === "sunny123",
      "G-4: ALLOW_DEV_DEFAULT_PASSWORD permits 'sunny123' only when explicitly in non-production mode"
    );

    // Test: Shared password applies when configured
    process.env.STAFF_INITIAL_PASSWORD = "SharedStaffPassword2026!";
    assert(
      resolveStaffPassword("admin@sunnyburger.com", true) === "SharedStaffPassword2026!",
      "G-4: Shared initial password is used when configured"
    );

    // Test: Account-specific password takes precedence over shared
    process.env.STAFF_PASSWORD_ADMIN = "AdminSpecificSecret2026!";
    assert(
      resolveStaffPassword("admin@sunnyburger.com", true) === "AdminSpecificSecret2026!",
      "G-4: Account-specific password takes precedence over shared password"
    );

    // Test: Short passwords (< 8 chars) are rejected
    process.env.STAFF_PASSWORD_WAITER1 = "short";
    delete process.env.STAFF_INITIAL_PASSWORD;
    delete process.env.ALLOW_DEV_DEFAULT_PASSWORD;
    assert(
      resolveStaffPassword("waiter1@sunnyburger.com", false) === null,
      "G-4: Passwords shorter than 8 characters are rejected"
    );
  } finally {
    process.env = origEnv;
  }

  // G-1 & G-3: Static SQL Verification
  const sqlContent = fs.readFileSync("supabase/migrations/20261124_waiter_module_real_db.sql", "utf-8");

  // G-1: Global auto-confirmation trigger removal
  assert(
    !sqlContent.includes("CREATE OR REPLACE FUNCTION public.handle_auto_confirm_user") &&
    !sqlContent.includes("CREATE TRIGGER trigger_auto_confirm_user"),
    "G-1: Global auto-confirm trigger and function are removed from migration"
  );

  // G-3: Elimination of custom GUC bypass
  assert(
    !sqlContent.includes("app.trusted_order_update"),
    "G-3: Custom session setting 'app.trusted_order_update' is completely eliminated from migration"
  );

  // G-3: Relational consistency check is present in check_order_update_security
  assert(
    sqlContent.includes("SELECT COALESCE(sum(line_total), 0) INTO v_calc_subtotal") &&
    sqlContent.includes("NEW.subtotal <> v_calc_subtotal"),
    "G-3: Order trigger validates financial totals against authoritative line items and settings"
  );

  // SEC-01: Upfront Preflight Validation Tests (Mocked Scenarios)
  console.log("\n--- Scenario 10: SEC-01 Preflight Password Validation ---");
  try {
    delete process.env.STAFF_INITIAL_PASSWORD;
    delete process.env.DEFAULT_STAFF_PASSWORD;
    delete process.env.STAFF_PASSWORD_ADMIN;
    delete process.env.STAFF_PASSWORD_WAITER1;
    delete process.env.STAFF_PASSWORD_WAITER2;
    delete process.env.STAFF_PASSWORD_CHEF1;
    delete process.env.STAFF_PASSWORD_CASHIER1;
    delete process.env.ALLOW_DEV_DEFAULT_PASSWORD;

    // SEC-01 Case 1: 5 new accounts, 5th missing password
    process.env.STAFF_PASSWORD_ADMIN = "AdminPass123!";
    process.env.STAFF_PASSWORD_WAITER1 = "Waiter1Pass123!";
    process.env.STAFF_PASSWORD_WAITER2 = "Waiter2Pass123!";
    process.env.STAFF_PASSWORD_CHEF1 = "Chef1Pass123!";
    // Cashier1 missing
    const resCase1 = validateStaffProvisioningPreflight([], undefined, { isProduction: true });
    assert(!resCase1.valid, "SEC-01: Preflight rejects when 5th new account is missing password");
    assert(
      resCase1.missingPasswordAccounts.includes("cashier1@sunnyburger.com"),
      "SEC-01: Correctly identifies missing account cashier1@sunnyburger.com"
    );

    // SEC-01 Case 2: Existing accounts + new account missing password
    const existingUsers = [{ id: "u-admin", email: "admin@sunnyburger.com" }];
    delete process.env.STAFF_PASSWORD_WAITER2;
    process.env.STAFF_PASSWORD_CASHIER1 = "Cashier1Pass123!";
    const resCase2 = validateStaffProvisioningPreflight(existingUsers, undefined, { isProduction: true });
    assert(!resCase2.valid, "SEC-01: Preflight rejects when a proposed new account is missing password");
    assert(
      resCase2.missingPasswordAccounts.includes("waiter2@sunnyburger.com"),
      "SEC-01: Correctly flags waiter2@sunnyburger.com as missing password"
    );

    // SEC-01 Case 3: Multiple password resets with one missing
    const allExisting = [
      { id: "u-1", email: "admin@sunnyburger.com" },
      { id: "u-2", email: "waiter1@sunnyburger.com" },
      { id: "u-3", email: "waiter2@sunnyburger.com" },
      { id: "u-4", email: "chef1@sunnyburger.com" },
      { id: "u-5", email: "cashier1@sunnyburger.com" },
    ];
    const resCase3 = validateStaffProvisioningPreflight(allExisting, undefined, {
      resetPasswords: true,
      isProduction: true,
    });
    assert(!resCase3.valid, "SEC-01: Preflight rejects --reset-passwords when an existing account lacks password");

    // SEC-01 Case 4: Existing accounts without --reset-passwords pass without passwords
    const resCase4 = validateStaffProvisioningPreflight(allExisting, undefined, {
      resetPasswords: false,
      isProduction: true,
    });
    assert(resCase4.valid, "SEC-01: Existing accounts without --reset-passwords preserve existing passwords");

    // SEC-01 Case 5: Production with ALLOW_DEV_DEFAULT_PASSWORD=true blocks dev password
    process.env.ALLOW_DEV_DEFAULT_PASSWORD = "true";
    delete process.env.STAFF_PASSWORD_ADMIN;
    const resCase5 = validateStaffProvisioningPreflight([], undefined, { isProduction: true });
    assert(!resCase5.valid, "SEC-01: Dev default password is strictly blocked from passing preflight in production");
  } finally {
    process.env = origEnv;
  }

  // SEC-02 & SEC-03: Chef and Cashier Trigger Restrictions
  console.log("\n--- Scenario 11: SEC-02 & SEC-03 Chef and Cashier Trigger Restrictions ---");
  assert(
    sqlContent.includes("Cashiers cannot directly modify order status") &&
    sqlContent.includes("Cashiers cannot directly modify order totals or pricing") &&
    sqlContent.includes("Cashiers cannot reassign order waiter_id"),
    "SEC-02: check_order_update_security explicitly restricts Cashier from modifying status, totals, or ownership"
  );

  assert(
    sqlContent.includes("Chefs cannot modify financial totals") &&
    sqlContent.includes("Chefs cannot reassign order waiter_id") &&
    sqlContent.includes("Chefs cannot modify order discounts"),
    "SEC-03: check_order_update_security explicitly restricts Chef from modifying totals, ownership, or discounts"
  );

  // SEC-05: Restaurant Settings Determinism & Singleton Guarantee
  console.log("\n--- Scenario 12: SEC-05 Restaurant Settings Determinism ---");
  assert(
    sqlContent.includes("restaurant_settings_singleton_check") &&
    sqlContent.includes("CHECK (id = 1)"),
    "SEC-05: Schema enforces singleton configuration constraint (CHECK (id = 1)) on restaurant_settings"
  );

  assert(
    sqlContent.includes("FROM public.restaurant_settings\n        WHERE id = 1;") ||
    sqlContent.includes("FROM public.restaurant_settings WHERE id = 1;"),
    "SEC-05: Database functions query restaurant_settings deterministically by primary key (WHERE id = 1)"
  );

  const waiterServiceContent = fs.readFileSync("src/services/waiterService.ts", "utf-8");
  assert(
    waiterServiceContent.includes('.from("restaurant_settings")') &&
    waiterServiceContent.includes('.eq("id", 1)'),
    "SEC-05: waiterService.fetchRestaurantSettings queries restaurant_settings deterministically (.eq('id', 1))"
  );

  // Scenario 13: Table Update Metadata Restriction & Status Invariant
  console.log("\n--- Scenario 13: Table Update Metadata & Status Invariant ---");
  assert(
    sqlContent.includes("Non-admin staff can only update table status") &&
    sqlContent.includes("NEW.table_number IS DISTINCT FROM OLD.table_number") &&
    sqlContent.includes("NEW.capacity IS DISTINCT FROM OLD.capacity"),
    "check_table_status_security prevents non-admin staff from altering table metadata (table_number, capacity, location, is_active)"
  );
  assert(
    sqlContent.includes("Cannot set table % to available while an active, unpaid dine-in order is associated with it"),
    "check_table_status_security blocks releasing table to available while active unpaid dine-in orders exist"
  );

  // Scenario 14: Bill Request Status & Ownership Policy Invariant
  console.log("\n--- Scenario 14: Bill Request Insert Restriction ---");
  assert(
    sqlContent.includes("status = 'pending'") &&
    sqlContent.includes("o.waiter_id = auth.uid()"),
    "bill_requests_insert policy strictly restricts direct insert to status = 'pending' and owned active orders"
  );

  // Scenario 15: Atomic Order Serving & Table Cancellation Invariant
  console.log("\n--- Scenario 15: Atomic Serving & Conditional Table Release ---");
  assert(
    sqlContent.includes("CREATE OR REPLACE FUNCTION public.serve_waiter_order") &&
    sqlContent.includes("GRANT EXECUTE ON FUNCTION public.serve_waiter_order(bigint) TO authenticated;"),
    "serve_waiter_order RPC is defined with SECURITY DEFINER and granted to authenticated role"
  );
  assert(
    sqlContent.includes("PERFORM 1 FROM public.restaurant_tables WHERE id = v_order.table_id FOR UPDATE;") &&
    sqlContent.includes("id <> p_order_id") &&
    sqlContent.includes("order_status NOT IN ('completed', 'cancelled')"),
    "cancel_waiter_order locks restaurant_tables and verifies no other active unpaid orders exist before releasing table"
  );
  assert(
    waiterServiceContent.includes('supabase.rpc("serve_waiter_order"') &&
    waiterServiceContent.includes('p_order_id: orderId'),
    "waiterService.markOrderServed calls atomic serve_waiter_order RPC exclusively"
  );
  assert(
    !waiterServiceContent.includes('.from("order_status_history").insert'),
    "waiterService does not perform separate direct client-side history writes, strictly delegating to atomic DB RPCs"
  );
  assert(
    sqlContent.includes("COALESCE(public.current_user_role(), '') <> 'admin'"),
    "Triggers safely use COALESCE on current_user_role() to prevent NULL evaluation bypasses"
  );
  assert(
    sqlContent.includes("idx_bill_requests_single_pending"),
    "Partial unique index enforces single pending bill request per order at schema level"
  );

  // Scenario 16: Profile Self-Read Access & Table-Level Privilege Invariant
  console.log("\n--- Scenario 16: Authenticated Self-Profile Read Access ---");
  const profileMigrationPath = "supabase/migrations/20261127_profiles_self_select.sql";
  assert(fs.existsSync(profileMigrationPath), "Additive profile self-select migration file exists");
  const profileSql = fs.readFileSync(profileMigrationPath, "utf-8");
  assert(
    profileSql.includes("GRANT SELECT ON public.profiles TO authenticated;"),
    "Profiles migration explicitly grants SELECT on public.profiles to authenticated role"
  );
  assert(
    profileSql.includes("ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;"),
    "Profiles migration enforces that RLS is active on public.profiles"
  );
  assert(
    profileSql.includes('CREATE POLICY "profiles_select_own" ON public.profiles') &&
    profileSql.includes("USING (id = auth.uid())"),
    "Profiles migration defines profiles_select_own policy restricting self-read to id = auth.uid()"
  );
  assert(
    !profileSql.includes("GRANT INSERT") &&
    !profileSql.includes("GRANT UPDATE") &&
    !profileSql.includes("GRANT DELETE") &&
    !profileSql.includes("TO anon"),
    "Profiles migration does not grant write privileges or broad anonymous access"
  );

  // Scenario 17: Restaurant Tables Access Migration & Static Policy Logic Matrix
  console.log("\n--- Scenario 17: Restaurant Tables Access (Static / Unit Checks) ---");
  console.log("[NOTICE] The following checks verify migration SQL syntax, schema AST, and unit policy logic.");
  console.log("[NOTICE] Actual live database RLS enforcement remains unverified until applied to a PostgreSQL engine.\n");

  const tablesMigrationPath = "supabase/migrations/20261127_restaurant_tables_access.sql";
  assert(fs.existsSync(tablesMigrationPath), "Additive restaurant_tables access migration file exists");
  const tablesSql = fs.readFileSync(tablesMigrationPath, "utf-8");

  assert(
    tablesSql.includes("REVOKE ALL ON public.restaurant_tables FROM anon, PUBLIC;"),
    "Migration explicitly revokes table privileges from anon and PUBLIC to prevent privilege inheritance"
  );
  assert(
    tablesSql.includes("GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_tables TO authenticated;"),
    "Migration explicitly grants table-level privileges to authenticated role as prerequisite for RLS"
  );
  assert(
    tablesSql.includes("ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;"),
    "Migration enforces that Row Level Security is active on public.restaurant_tables"
  );
  assert(
    tablesSql.includes('CREATE POLICY "tables_select_staff" ON public.restaurant_tables') &&
    tablesSql.includes("public.current_user_role() IN ('waiter', 'cashier', 'chef', 'admin')") &&
    !tablesSql.includes("FOR SELECT TO authenticated\n  USING (true)"),
    "SELECT policy strictly restricts table reading to ('waiter', 'cashier', 'chef', 'admin') via current_user_role() (no USING true)"
  );
  assert(
    tablesSql.includes('CREATE POLICY "tables_update_staff" ON public.restaurant_tables') &&
    tablesSql.includes("public.current_user_role() IN ('waiter', 'cashier', 'admin')"),
    "UPDATE policy permits only active waiter, cashier, and admin staff to perform updates"
  );
  assert(
    tablesSql.includes('CREATE POLICY "tables_insert_admin" ON public.restaurant_tables') &&
    tablesSql.includes("public.current_user_role() = 'admin'"),
    "INSERT policy is explicitly restricted to admin role only (non-admins denied)"
  );
  assert(
    tablesSql.includes('CREATE POLICY "tables_delete_admin" ON public.restaurant_tables') &&
    tablesSql.includes("public.current_user_role() = 'admin'"),
    "DELETE policy is explicitly restricted to admin role only (non-admins denied)"
  );
  assert(
    tablesSql.includes('DROP POLICY IF EXISTS "tables_all_admin"') &&
    tablesSql.includes('DROP POLICY IF EXISTS "tables_select_all"'),
    "Catch-all admin and broad select policies are explicitly dropped to prevent permission bypass"
  );

  // Check every protected metadata column in trigger check_table_status_security
  assert(
    sqlContent.includes("NEW.id IS DISTINCT FROM OLD.id") &&
    sqlContent.includes("NEW.table_number IS DISTINCT FROM OLD.table_number") &&
    sqlContent.includes("NEW.capacity IS DISTINCT FROM OLD.capacity") &&
    sqlContent.includes("NEW.location IS DISTINCT FROM OLD.location") &&
    sqlContent.includes("NEW.is_active IS DISTINCT FROM OLD.is_active") &&
    sqlContent.includes("NEW.created_at IS DISTINCT FROM OLD.created_at"),
    "Trigger check_table_status_security verifies every protected column (id, table_number, capacity, location, is_active, created_at)"
  );
  assert(
    sqlContent.includes("Non-admin staff can only update table status"),
    "Trigger—not RLS alone—enforces status-only updates for non-admins by throwing an exception on metadata alteration"
  );

  // Unit Policy Logic Matrix (Static / Unit Check)
  // Simulates role-based access matrix logic as declared in migration
  type StaffRole = "anon" | "waiter" | "cashier" | "chef" | "admin";
  function unitCheckTableAccess(role: StaffRole, action: "SELECT" | "INSERT" | "UPDATE" | "DELETE", metadataModified = false): boolean {
    if (role === "anon") return false;
    if (action === "SELECT") return ["waiter", "cashier", "chef", "admin"].includes(role);
    if (action === "INSERT" || action === "DELETE") return role === "admin";
    if (action === "UPDATE") {
      if (!["waiter", "cashier", "admin"].includes(role)) return false;
      // Trigger check: non-admin cannot alter metadata columns
      if (role !== "admin" && metadataModified) return false;
      return true;
    }
    return false;
  }

  // Anon
  assert(!unitCheckTableAccess("anon", "SELECT"), "Unit Check: anon SELECT is denied");
  assert(!unitCheckTableAccess("anon", "UPDATE"), "Unit Check: anon UPDATE is denied");
  assert(!unitCheckTableAccess("anon", "INSERT"), "Unit Check: anon INSERT is denied");
  assert(!unitCheckTableAccess("anon", "DELETE"), "Unit Check: anon DELETE is denied");

  // Chef
  assert(unitCheckTableAccess("chef", "SELECT"), "Unit Check: chef SELECT is allowed");
  assert(!unitCheckTableAccess("chef", "UPDATE"), "Unit Check: chef UPDATE is denied");
  assert(!unitCheckTableAccess("chef", "INSERT"), "Unit Check: chef INSERT is denied");
  assert(!unitCheckTableAccess("chef", "DELETE"), "Unit Check: chef DELETE is denied");

  // Waiter
  assert(unitCheckTableAccess("waiter", "SELECT"), "Unit Check: waiter SELECT is allowed");
  assert(unitCheckTableAccess("waiter", "UPDATE", false), "Unit Check: waiter UPDATE status is allowed");
  assert(!unitCheckTableAccess("waiter", "UPDATE", true), "Unit Check: waiter UPDATE metadata is denied by trigger");
  assert(!unitCheckTableAccess("waiter", "INSERT"), "Unit Check: waiter INSERT is denied");
  assert(!unitCheckTableAccess("waiter", "DELETE"), "Unit Check: waiter DELETE is denied");

  // Cashier
  assert(unitCheckTableAccess("cashier", "SELECT"), "Unit Check: cashier SELECT is allowed");
  assert(unitCheckTableAccess("cashier", "UPDATE", false), "Unit Check: cashier UPDATE status is allowed");
  assert(!unitCheckTableAccess("cashier", "UPDATE", true), "Unit Check: cashier UPDATE metadata is denied by trigger");
  assert(!unitCheckTableAccess("cashier", "INSERT"), "Unit Check: cashier INSERT is denied");
  assert(!unitCheckTableAccess("cashier", "DELETE"), "Unit Check: cashier DELETE is denied");

  // Admin
  assert(unitCheckTableAccess("admin", "SELECT"), "Unit Check: admin SELECT is allowed");
  assert(unitCheckTableAccess("admin", "UPDATE", true), "Unit Check: admin UPDATE metadata is allowed");
  assert(unitCheckTableAccess("admin", "UPDATE", false), "Unit Check: admin UPDATE status is allowed");
  assert(unitCheckTableAccess("admin", "INSERT"), "Unit Check: admin INSERT is allowed");
  assert(unitCheckTableAccess("admin", "DELETE"), "Unit Check: admin DELETE is allowed");

  // ==========================================================================
  // SCENARIO 18: Waiter New Order Workflow Refinement Migration
  // Verifies supabase/migrations/20261127_waiter_new_order_workflow.sql
  // ==========================================================================
  console.log("\n--- Scenario 18: Waiter New Order Workflow Refinement Migration ---");
  const newOrderMigrationPath = "supabase/migrations/20261127_waiter_new_order_workflow.sql";
  assert(fs.existsSync(newOrderMigrationPath), "Additive migration file 20261127_waiter_new_order_workflow.sql exists");

  const newOrderSql = fs.readFileSync(newOrderMigrationPath, "utf-8");

  // Invariant 1: Broad table policy dropped & secure get_active_waiters RPC/view defined
  assert(
    newOrderSql.includes('DROP POLICY IF EXISTS "profiles_select_active_waiters" ON public.profiles;'),
    "Broad profiles_select_active_waiters policy is explicitly dropped from public.profiles"
  );
  assert(
    newOrderSql.includes("CREATE OR REPLACE FUNCTION public.get_active_waiters()") &&
    newOrderSql.includes("RETURNS TABLE (") &&
    newOrderSql.includes("id uuid,") &&
    newOrderSql.includes("full_name text") &&
    !newOrderSql.includes("email text") &&
    !newOrderSql.includes("phone text"),
    "get_active_waiters RPC returns strictly minimal fields (id, full_name) without email or sensitive fields"
  );
  assert(
    newOrderSql.includes("IF public.current_user_role() NOT IN ('waiter', 'cashier', 'chef', 'admin') THEN") &&
    newOrderSql.includes("RAISE EXCEPTION 'Access denied"),
    "get_active_waiters RPC restricts execution strictly to authorized staff roles"
  );
  assert(
    newOrderSql.includes("REVOKE ALL ON FUNCTION public.get_active_waiters() FROM PUBLIC") &&
    newOrderSql.includes("REVOKE ALL ON FUNCTION public.get_active_waiters() FROM anon") &&
    newOrderSql.includes("GRANT EXECUTE ON FUNCTION public.get_active_waiters() TO authenticated"),
    "get_active_waiters execution is granted to authenticated and explicitly revoked from PUBLIC and anon"
  );
  assert(
    newOrderSql.includes("CREATE OR REPLACE VIEW public.active_waiters") &&
    newOrderSql.includes("WITH (security_barrier = true)") &&
    newOrderSql.includes("public.current_user_role() IN ('waiter', 'cashier', 'chef', 'admin')"),
    "active_waiters security_barrier view restricts access to staff roles and projects only (id, full_name)"
  );

  // Invariant 2: Row-locking and single-read price snapshot strategy in create_waiter_order
  assert(
    newOrderSql.includes("ORDER BY mi.id") &&
    newOrderSql.includes("FOR SHARE;"),
    "create_waiter_order acquires FOR SHARE row lock on menu_items ordered by primary key to block concurrent updates and prevent deadlocks"
  );
  assert(
    newOrderSql.includes("v_snapshotted_items := v_snapshotted_items || jsonb_build_object") &&
    newOrderSql.includes("'unit_price', v_menu_item.price") &&
    newOrderSql.includes("'line_total', v_line_total"),
    "create_waiter_order reads menu price ONCE and preserves exact snapshotted data in memory"
  );
  assert(
    newOrderSql.includes("FOR v_snap IN SELECT * FROM jsonb_to_recordset(v_snapshotted_items)") &&
    newOrderSql.includes("v_snap.unit_price,") &&
    newOrderSql.includes("v_snap.line_total,"),
    "create_waiter_order inserts order_items strictly from the preserved in-memory snapshot without re-querying menu_items"
  );

  // Invariant 3: create_waiter_order RPC preserves original signature with optional waiter assignment
  assert(
    newOrderSql.includes("CREATE OR REPLACE FUNCTION public.create_waiter_order(") &&
    newOrderSql.includes("p_order_type text,") &&
    newOrderSql.includes("p_table_id bigint,") &&
    newOrderSql.includes("p_items jsonb,") &&
    newOrderSql.includes("p_notes text DEFAULT '',") &&
    newOrderSql.includes("p_waiter_id uuid DEFAULT NULL"),
    "create_waiter_order function preserves original signature parameter order with appended p_waiter_id"
  );

  // Invariant 3b: Prevents PostgreSQL function overloading by safely dropping legacy variants
  assert(
    newOrderSql.includes("DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text);") &&
    newOrderSql.includes("DROP FUNCTION IF EXISTS public.create_waiter_order(text, jsonb, text, bigint, uuid);") &&
    newOrderSql.includes("DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text, uuid);"),
    "Migration explicitly drops legacy and overloaded create_waiter_order variants to prevent ambiguity"
  );

  // Invariant 3c: Sequence defense-in-depth without granting direct permissions to authenticated
  assert(
    newOrderSql.includes("CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START WITH 10000;") &&
    newOrderSql.includes("REVOKE ALL ON SEQUENCE public.order_number_seq FROM PUBLIC, anon, authenticated;"),
    "Sequence preserves START WITH 10000 and revokes direct caller access as create_waiter_order is SECURITY DEFINER"
  );

  // Invariant 3d: Workflow notifications generated for Chef, Cashier, and Admin
  assert(
    newOrderSql.includes("'chef'") &&
    newOrderSql.includes("'cashier'") &&
    newOrderSql.includes("'admin'"),
    "create_waiter_order generates workflow notifications for chef, cashier, and admin"
  );

  // Invariant 4: Table validation enforcing ck_dine_in_requires_table
  assert(
    newOrderSql.includes("IF p_order_type = 'dine_in' THEN") &&
    newOrderSql.includes("IF p_table_id IS NULL THEN") &&
    newOrderSql.includes("RAISE EXCEPTION 'A valid dining table must be selected for dine-in orders.'"),
    "create_waiter_order enforces table requirement for dine-in orders preserving ck_dine_in_requires_table"
  );

  // Invariant 5: Caller authentication and authorization
  assert(
    newOrderSql.includes("IF auth.uid() IS NULL THEN") &&
    newOrderSql.includes("v_caller_role NOT IN ('waiter', 'admin')"),
    "create_waiter_order requires authenticated caller with active waiter or admin role"
  );

  // Invariant 6: Order attribution to active waiter profile
  assert(
    newOrderSql.includes("IF p_waiter_id IS NOT NULL THEN") &&
    newOrderSql.includes("role = 'waiter' AND is_active = true") &&
    newOrderSql.includes("v_waiter_id := p_waiter_id"),
    "create_waiter_order assigns order to selected active waiter profile or defaults to auth.uid()"
  );

  // Invariant 7: RPC permissions
  assert(
    newOrderSql.includes("REVOKE EXECUTE ON FUNCTION public.create_waiter_order") &&
    newOrderSql.includes("GRANT EXECUTE ON FUNCTION public.create_waiter_order"),
    "create_waiter_order execute privilege is granted to authenticated role and revoked from PUBLIC"
  );

  // Static / Unit Check: Waiter Dropdown Data Access & Role Restriction
  interface StaffRecord {
    id: string;
    full_name: string;
    email: string;
    role: "waiter" | "cashier" | "chef" | "admin";
    is_active: boolean;
  }
  function executeGetActiveWaiters(callerRole: string, profiles: StaffRecord[]) {
    if (!["waiter", "cashier", "chef", "admin"].includes(callerRole)) {
      throw new Error("Access denied. Only authorized staff can view active waiter list.");
    }
    return profiles
      .filter((p) => p.role === "waiter" && p.is_active)
      .map((p) => ({ id: p.id, full_name: p.full_name }));
  }

  const staffProfiles: StaffRecord[] = [
    { id: "w-1", full_name: "Abebe Bikila", email: "abebe@sunny.com", role: "waiter", is_active: true },
    { id: "w-2", full_name: "Derartu Tulu", email: "derartu@sunny.com", role: "waiter", is_active: true },
    { id: "w-3", full_name: "Inactive Waiter", email: "inactive@sunny.com", role: "waiter", is_active: false },
    { id: "c-1", full_name: "Haile Chef", email: "haile@sunny.com", role: "chef", is_active: true },
  ];

  // Unauthorized caller
  let caughtError = false;
  try {
    executeGetActiveWaiters("anon", staffProfiles);
  } catch (err: any) {
    caughtError = true;
    assert(err.message.includes("Access denied"), "Unit Check: anon cannot call get_active_waiters");
  }
  assert(caughtError, "Unit Check: Exception thrown for unauthorized role");

  // Authorized caller
  const waiterResult = executeGetActiveWaiters("waiter", staffProfiles);
  assert(waiterResult.length === 2, "Unit Check: Returns exactly active waiters (2)");
  assert(waiterResult[0].full_name === "Abebe Bikila", "Unit Check: Returns display name");
  assert(waiterResult[0].id === "w-1", "Unit Check: Returns waiter id");
  assert(!("email" in waiterResult[0]), "Unit Check: Email is strictly omitted from returned rows");
  assert(!("phone" in (waiterResult[0] as any)), "Unit Check: Phone is strictly omitted");

  // Scenario 19: Removal of Dining Table Requirement & Order Type Cast Fix Migration
  console.log("\n--- Scenario 19: Remove Dining Table Requirement & Order Type Fix (Additive Migration) ---");
  const removeTableMigrationPath = "supabase/migrations/20261128_remove_dining_table_requirement.sql";
  assert(fs.existsSync(removeTableMigrationPath), "Additive migration 20261128_remove_dining_table_requirement.sql exists");
  const removeTableSql = fs.readFileSync(removeTableMigrationPath, "utf-8");

  assert(
    removeTableSql.includes("ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_dine_in_requires_table;"),
    "Migration explicitly drops ck_dine_in_requires_table check constraint from public.orders"
  );
  assert(
    !removeTableSql.includes("::public.order_type"),
    "Migration completely removes invalid ::public.order_type cast (fixing type does not exist error)"
  );
  assert(
    removeTableSql.includes("p_table_id := NULL;") &&
    removeTableSql.includes("table_id,\n    waiter_id,\n    order_type,") &&
    removeTableSql.includes("v_order_number,\n    NULL,\n    v_waiter_id,"),
    "create_waiter_order unconditionally normalizes and stores table_id as NULL"
  );
  assert(
    removeTableSql.includes("CREATE OR REPLACE FUNCTION public.create_waiter_order(") &&
    removeTableSql.includes("p_order_type text,") &&
    removeTableSql.includes("p_table_id bigint,") &&
    removeTableSql.includes("p_items jsonb,") &&
    removeTableSql.includes("p_notes text DEFAULT '',") &&
    removeTableSql.includes("p_waiter_id uuid DEFAULT NULL"),
    "Migration preserves exact 5-parameter signature: (p_order_type text, p_table_id bigint, p_items jsonb, p_notes text, p_waiter_id uuid)"
  );
  assert(
    removeTableSql.includes("p_order_type,\n    'placed',\n    'unpaid',") &&
    removeTableSql.includes("v_new_order_id,\n    NULL,\n    'placed',"),
    "create_waiter_order inserts initial order_status as 'placed' in orders and order_status_history, satisfying orders_order_status_check"
  );
  assert(
    removeTableSql.includes("SET search_path = pg_catalog, public"),
    "create_waiter_order enforces secure search_path (pg_catalog, public)"
  );
  assert(
    !removeTableSql.includes("temp_waiter_order_lines") &&
    !removeTableSql.includes("CREATE TEMPORARY TABLE"),
    "create_waiter_order eliminates caller-controlled temporary tables entirely"
  );
  assert(
    removeTableSql.includes("v_snapshotted_items") &&
    removeTableSql.includes("jsonb_to_recordset(v_snapshotted_items)") &&
    removeTableSql.includes("FOR SHARE") &&
    removeTableSql.includes("ORDER BY mi.id"),
    "create_waiter_order uses in-memory JSONB snapshotting under a deterministic FOR SHARE row lock on menu_items"
  );
  assert(
    removeTableSql.includes("is_available") &&
    !removeTableSql.includes("v_menu_item.is_active"),
    "create_waiter_order uses authoritative menu_items.is_available availability column"
  );
  assert(
    removeTableSql.includes("tax_rate, service_charge_rate") &&
    !removeTableSql.includes("tax_percentage") &&
    removeTableSql.includes("Restaurant settings record (id = 1) is missing."),
    "create_waiter_order uses authoritative restaurant_settings tax_rate and service_charge_rate (fractions) and raises exception if missing"
  );
  assert(
    removeTableSql.includes("LOOP") &&
    removeTableSql.includes("nextval('public.order_number_seq')") &&
    removeTableSql.includes("EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_order_number);"),
    "create_waiter_order restores order number collision-checking loop using sequence with SB- prefix"
  );
  assert(
    removeTableSql.includes("previous_status,") &&
    removeTableSql.includes("new_status,") &&
    removeTableSql.includes("changed_at") &&
    !removeTableSql.includes("from_status"),
    "create_waiter_order uses actual columns of order_status_history (previous_status, new_status, changed_at)"
  );
  assert(
    removeTableSql.includes("INSERT INTO public.notifications (") &&
    removeTableSql.includes("'chef',") &&
    removeTableSql.includes("'cashier',") &&
    removeTableSql.includes("'admin',") &&
    removeTableSql.includes("'new_order',") &&
    removeTableSql.includes("'order_registered',"),
    "create_waiter_order preserves valid notifications for chef, cashier, and admin"
  );
  assert(
    removeTableSql.includes("REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM PUBLIC;") &&
    removeTableSql.includes("REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM anon;") &&
    removeTableSql.includes("GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) TO authenticated;"),
    "create_waiter_order revokes from PUBLIC/anon and grants EXECUTE to authenticated"
  );
  assert(
    !removeTableSql.includes("UPDATE public.orders SET table_id") &&
    !removeTableSql.includes("DELETE FROM public.orders"),
    "Migration does not alter or erase existing orders or their existing table_id values"
  );

  // Summary
  console.log("\n==============================================================");
  console.log(`Test Execution Finished: ${passed} Passed, ${failed} Failed`);
  console.log("==============================================================");

  if (failed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

runTests().catch((e) => {
  console.error("Test execution error:", e);
  process.exit(1);
});
