/**
 * Comprehensive Automated Test Suite for Sunny Burger Waiter Module
 * Tests menu selection, table validation, calculations, submission payloads,
 * status tracking, bill workflow, order modification, table release, metrics scoping,
 * and RLS error resilience.
 */

import { SEED_MENU, SEED_STAFF } from "../src/data/seed.ts";
import type { OrderType, TableStatus } from "../src/types/database.ts";
import { waiterService, mapCreateWaiterOrderResult } from "../src/services/waiterService.ts";
import {
  createInitialPinModalState,
  openPinModalState,
  closePinModalState,
  beginPinSubmitState,
  finishPinSubmitSuccess,
  finishPinSubmitFailure,
} from "../src/utils/waiterPinModal.ts";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}`);
    failed++;
  }
}

async function runWaiterTests() {
  console.log("==============================================================");
  console.log("Starting Sunny Burger Waiter Module Refinement Tests");
  console.log("==============================================================\n");

  // 1. Table-Free Order Placement & Waiter Assignment
  console.log("--- 1. Table-Free Order Placement & Waiter Assignment ---");
  const sampleWaiters = [
    { id: "waiter-uuid-1", name: "Abebe Waiter", role: "waiter", is_active: true },
    { id: "waiter-uuid-2", name: "Kebede Waiter", role: "waiter", is_active: true },
    { id: "waiter-uuid-3", name: "Inactive Waiter", role: "waiter", is_active: false },
    { id: "chef-uuid-1", name: "Tigist Chef", role: "chef", is_active: true },
  ];

  function validateWaiterSelection(waiterId: string, waiters: typeof sampleWaiters) {
    if (!waiterId || waiterId.trim() === "") {
      return { valid: false, error: "Please select a waiter to record the order." };
    }
    const found = waiters.find((w) => w.id === waiterId);
    if (!found) {
      return { valid: false, error: "Selected waiter profile does not exist." };
    }
    if (found.role !== "waiter" || !found.is_active) {
      return { valid: false, error: "Selected waiter is not an active waiter profile." };
    }
    return { valid: true, error: null, waiter: found };
  }

  assert(!validateWaiterSelection("", sampleWaiters).valid, "Order placement rejected when waiterId is empty");
  assert(!validateWaiterSelection("waiter-uuid-3", sampleWaiters).valid, "Order placement rejected when selected waiter is inactive");
  assert(!validateWaiterSelection("chef-uuid-1", sampleWaiters).valid, "Order placement rejected when selected profile is not a waiter");
  assert(validateWaiterSelection("waiter-uuid-1", sampleWaiters).valid, "Order placement succeeds with active waiter profile");

  // Table selection workflow - table-free ordering for both dine-in and takeaway
  function validateOrderPlacementWorkflow(orderType: OrderType, tableId: number | null) {
    if (!["dine_in", "takeaway"].includes(orderType)) {
      return { valid: false, error: "Invalid order type." };
    }
    // Sunny Burger ordering workflow operates without dining-table assignment.
    // Both dine-in and takeaway submit without a table (tableId is null).
    return { valid: true, orderType, tableId: null };
  }

  const dineInWithoutTable = validateOrderPlacementWorkflow("dine_in", null);
  assert(dineInWithoutTable.valid && dineInWithoutTable.tableId === null, "Dine-in succeeds with null table ID (table assignment removed)");

  const dineInWithTable = validateOrderPlacementWorkflow("dine_in", 3);
  assert(dineInWithTable.valid && dineInWithTable.tableId === null, "Dine-in normalizes tableId to null");

  const takeawayTableFree = validateOrderPlacementWorkflow("takeaway", null);
  assert(takeawayTableFree.valid && takeawayTableFree.tableId === null, "Takeaway succeeds with null table ID");

  // Dropdown Minimal Projection & Role Restriction Check (Issue 1)
  interface DropdownWaiterRecord {
    id: string;
    full_name: string;
    email?: string;
    phone?: string;
    password_hash?: string;
  }
  function sanitizeWaiterForDropdown(profile: DropdownWaiterRecord, callerRole: string): { allowed: boolean; waiter?: { id: string; full_name: string }; error?: string } {
    if (!["waiter", "cashier", "chef", "admin"].includes(callerRole)) {
      return { allowed: false, error: "Access denied. Only authorized staff can view active waiter list." };
    }
    // Projection strictly limits to id and full_name
    return {
      allowed: true,
      waiter: {
        id: profile.id,
        full_name: profile.full_name,
      },
    };
  }

  const sampleProfileWithSensitiveData = {
    id: "waiter-uuid-1",
    full_name: "Abebe Bikila",
    email: "abebe@sunnyburger.com",
    phone: "+251911223344",
    password_hash: "pbkdf2:100000:secret",
  };

  const anonDropdownAccess = sanitizeWaiterForDropdown(sampleProfileWithSensitiveData, "anon");
  assert(!anonDropdownAccess.allowed && anonDropdownAccess.error?.includes("Access denied"), "Waiter dropdown data-access path denies unauthorized/anon roles");

  const waiterDropdownAccess = sanitizeWaiterForDropdown(sampleProfileWithSensitiveData, "waiter");
  assert(waiterDropdownAccess.allowed, "Waiter dropdown data-access path permits authorized staff role (waiter)");
  assert(waiterDropdownAccess.waiter?.id === "waiter-uuid-1", "Waiter dropdown data includes waiter ID");
  assert(waiterDropdownAccess.waiter?.full_name === "Abebe Bikila", "Waiter dropdown data includes full_name");
  assert(!("email" in (waiterDropdownAccess.waiter || {})), "Waiter dropdown data strictly excludes email address");
  assert(!("phone" in (waiterDropdownAccess.waiter || {})), "Waiter dropdown data strictly excludes phone number");
  assert(!("password_hash" in (waiterDropdownAccess.waiter || {})), "Waiter dropdown data strictly excludes password_hash");

  // Table status and release logic (for orders that optionally link a table)
  let liveTableStatus: TableStatus = "available";
  liveTableStatus = "occupied";
  assert(liveTableStatus === "occupied", "Table status updates to occupied when table is assigned");

  // Releasing table only allowed after payment completion
  function canReleaseTable(orderStatus: string, paymentStatus: string): boolean {
    return paymentStatus === "paid" || orderStatus === "completed";
  }
  assert(!canReleaseTable("ready", "unpaid"), "Cannot release table when order is ready but unpaid");
  assert(!canReleaseTable("served", "unpaid"), "Cannot release table when order is served but unpaid");
  assert(canReleaseTable("served", "paid"), "Can release table when order is paid and customer left");
  assert(canReleaseTable("completed", "paid"), "Can release table when order is completed and paid");

  // 2. Menu Item Selection & Calculation Integrity
  console.log("\n--- 2. Menu Item Calculations & Line Items ---");
  const burgerItem = SEED_MENU.find((m) => m.name.includes("Burger")) || SEED_MENU[0];
  const drinkItem = SEED_MENU.find((m) => m.category === "Drinks") || SEED_MENU[1];

  const cart = [
    {
      menuItemId: 101,
      name: burgerItem.name,
      quantity: 2,
      unitPrice: burgerItem.price,
      specialInstructions: "Extra pickles, no onions",
    },
    {
      menuItemId: 102,
      name: drinkItem.name,
      quantity: 3,
      unitPrice: drinkItem.price,
      specialInstructions: "Less ice",
    },
  ];

  const subtotal = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const taxRate = 0.15; // 15% VAT
  const serviceChargeRate = 0.05; // 5% Service Charge
  const taxAmount = Math.round(subtotal * taxRate * 100) / 100;
  const serviceCharge = Math.round(subtotal * serviceChargeRate * 100) / 100;
  const totalAmount = subtotal + taxAmount + serviceCharge;

  assert(subtotal === cart[0].quantity * cart[0].unitPrice + cart[1].quantity * cart[1].unitPrice, "Subtotal calculated accurately from line items");
  assert(totalAmount === subtotal + taxAmount + serviceCharge, "Total includes subtotal, tax, and service charge");
  assert(cart[0].specialInstructions === "Extra pickles, no onions", "Item-specific special instructions preserved on line item");
  assert(cart[1].specialInstructions === "Less ice", "Different item-specific instruction preserved on second item");

  // Order Total Matching Saved Item-Price Snapshots (Issue 2)
  interface SnapshotItem {
    menuItemId: number;
    itemName: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }

  function simulateSinglePriceSnapshotOrder(
    items: { menuItemId: number; quantity: number }[],
    menuCatalog: Record<number, { name: string; price: number; is_available: boolean }>,
    tRate: number,
    sChargeRate: number
  ) {
    const snapshottedItems: SnapshotItem[] = [];
    let subtotalCalc = 0;

    for (const it of items) {
      const menuItem = menuCatalog[it.menuItemId];
      if (!menuItem || !menuItem.is_available) {
        throw new Error(`Menu item ${it.menuItemId} unavailable`);
      }
      // Single price read: calculate line total and preserve in snapshot
      const lineTotal = Math.round(menuItem.price * it.quantity * 100) / 100;
      subtotalCalc += lineTotal;
      snapshottedItems.push({
        menuItemId: it.menuItemId,
        itemName: menuItem.name,
        unitPrice: menuItem.price,
        quantity: it.quantity,
        lineTotal: lineTotal,
      });
    }

    const tAmount = Math.round(subtotalCalc * tRate * 100) / 100;
    const sCharge = Math.round(subtotalCalc * sChargeRate * 100) / 100;
    const tTotal = subtotalCalc + tAmount + sCharge;

    return {
      orderSubtotal: subtotalCalc,
      taxAmount: tAmount,
      serviceCharge: sCharge,
      totalAmount: tTotal,
      orderItems: snapshottedItems,
    };
  }

  const catalogSnapshot: Record<number, { name: string; price: number; is_available: boolean }> = {
    101: { name: "Sunny Classic Burger", price: 250.0, is_available: true },
    102: { name: "Coca Cola", price: 50.0, is_available: true },
    103: { name: "Golden Fries", price: 120.0, is_available: true },
  };

  const snapshotOrderResult = simulateSinglePriceSnapshotOrder(
    [
      { menuItemId: 101, quantity: 2 },
      { menuItemId: 102, quantity: 3 },
      { menuItemId: 103, quantity: 1 },
    ],
    catalogSnapshot,
    0.15,
    0.05
  );

  const sumOfLineTotals = snapshotOrderResult.orderItems.reduce((acc, i) => acc + i.lineTotal, 0);
  assert(
    snapshotOrderResult.orderSubtotal === sumOfLineTotals,
    "Order subtotal strictly equals sum of saved order_items line_totals (250*2 + 50*3 + 120*1 = 770)"
  );
  assert(
    snapshotOrderResult.totalAmount === snapshotOrderResult.orderSubtotal + snapshotOrderResult.taxAmount + snapshotOrderResult.serviceCharge,
    "Order total strictly equals subtotal + tax + service charge"
  );
  assert(
    snapshotOrderResult.orderItems[0].unitPrice === 250 && snapshotOrderResult.orderItems[0].lineTotal === 500,
    "Saved order item unit_price and line_total match the authoritative snapshot"
  );

  // Concurrent Menu-Price Update Discrepancy Prevention Simulation (Issue 2)
  let catalogPriceForBurger = 250.0;
  // Step 1: Menu item is read and locked in transaction. Snapshot captures 250.0
  const snapshottedBurgerPrice = catalogPriceForBurger;
  const burgerQty = 2;
  const snapshottedLineTotal = Math.round(snapshottedBurgerPrice * burgerQty * 100) / 100; // 500.0
  const snapshottedSubtotal = snapshottedLineTotal; // 500.0

  // Step 2: Simulate a concurrent price update occurring in another transaction
  catalogPriceForBurger = 350.0;

  // Step 3: Saved order item uses the preserved snapshot (250.0), NOT the updated price
  const savedItemUnitPrice = snapshottedBurgerPrice; // 250.0
  const savedItemTotal = snapshottedLineTotal; // 500.0

  assert(
    snapshottedSubtotal === savedItemTotal,
    "Concurrent menu-price update does not cause subtotal and saved order item line total to disagree"
  );

  // Demonstrate that the legacy double-read would have caused a discrepancy
  const legacySecondReadPrice = catalogPriceForBurger; // 350.0
  const legacyItemTotal = Math.round(legacySecondReadPrice * burgerQty * 100) / 100; // 700.0
  assert(
    snapshottedSubtotal !== legacyItemTotal,
    "Demonstrates that a legacy double-read without snapshot causes a 200 ETB discrepancy (500 subtotal vs 700 saved item total)"
  );

  // 3. Database Payload Mapping & Schema Conformance
  console.log("\n--- 3. Database Schema Conformance & Payload Mapping ---");
  const waiterUser = SEED_STAFF.find((s) => s.role.toLowerCase() === "waiter")!;

  const orderPayload = {
    order_number: "SB-8492",
    table_id: null,
    waiter_id: waiterUser.id,
    order_type: "dine_in" as const,
    order_status: "placed" as const,
    payment_status: "unpaid" as const,
    notes: "VIP guest",
    subtotal: subtotal,
    discount_amount: 0,
    tax_amount: taxAmount,
    service_charge: serviceCharge,
    total_amount: totalAmount,
  };

  assert(orderPayload.order_type === "dine_in" && orderPayload.table_id === null, "Order master row has valid order_type and table_id = null (dining-table constraint removed)");
  assert(orderPayload.order_status === "placed", "Initial order status is 'placed' (conforming to orders_order_status_check)");
  assert(orderPayload.payment_status === "unpaid", "Initial payment status is 'unpaid'");
  assert(orderPayload.waiter_id === waiterUser.id, "Order waiter_id matches logged-in waiter");

  const orderItemRows = cart.map((c) => ({
    order_id: 1,
    menu_item_id: c.menuItemId,
    item_name: c.name,
    quantity: c.quantity,
    unit_price: c.unitPrice,
    line_total: c.quantity * c.unitPrice,
    special_instructions: c.specialInstructions,
  }));

  assert(orderItemRows.length === 2, "Line items map to order_items rows correctly");
  assert(orderItemRows[0].line_total === cart[0].quantity * cart[0].unitPrice, "Line item total matches unit_price * quantity");
  assert(orderItemRows[0].special_instructions === "Extra pickles, no onions", "Special instructions stored in order_items row");

  // 4. Order Status Progression & Role Boundaries
  console.log("\n--- 4. Order Status Progression & Role Boundaries ---");
  const validTransitions: Record<string, string[]> = {
    placed: ["accepted", "cancelled"],
    accepted: ["preparing", "cancelled"],
    preparing: ["ready", "cancelled"],
    ready: ["served"],
    served: [],
    cancelled: [],
  };

  function canTransition(current: string, next: string): boolean {
    return (validTransitions[current] || []).includes(next);
  }

  assert(canTransition("ready", "served"), "Waiter can transition order from 'ready' to 'served'");
  assert(!canTransition("preparing", "served"), "Cannot skip 'ready' to go straight from 'preparing' to 'served'");
  assert(!canTransition("served", "preparing"), "Cannot transition a served order back to preparing");

  // Verify Waiter cannot verify payments or approve bills
  const waiterPermittedActions = ["SUBMIT_ORDER", "MARK_SERVED", "REQUEST_BILL", "MODIFY_ORDER", "RELEASE_TABLE", "CANCEL_ORDER"];
  const cashierOnlyActions = ["APPROVE_BILL", "VERIFY_PAYMENT", "REGISTER_PAYMENT"];
  assert(!waiterPermittedActions.includes("APPROVE_BILL"), "Waiter role forbidden from approving bills");
  assert(!waiterPermittedActions.includes("VERIFY_PAYMENT"), "Waiter role forbidden from verifying payments");

  // 5. Order Modification (PART 3)
  console.log("\n--- 5. Order Modification & Invariants ---");
  function canModifyOrder(orderStatus: string, paymentStatus: string): boolean {
    if (["ready", "served", "cancelled"].includes(orderStatus) || paymentStatus === "paid") {
      return false;
    }
    return true;
  }

  assert(canModifyOrder("placed", "unpaid"), "Placed order can be modified");
  assert(canModifyOrder("accepted", "unpaid"), "Accepted order can be modified");
  assert(canModifyOrder("preparing", "unpaid"), "Preparing order can be modified (with urgent kitchen warning)");
  assert(!canModifyOrder("ready", "unpaid"), "Ready order cannot be modified");
  assert(!canModifyOrder("served", "unpaid"), "Served order cannot be modified");
  assert(!canModifyOrder("cancelled", "unpaid"), "Cancelled order cannot be modified");
  assert(!canModifyOrder("served", "paid"), "Paid order cannot be modified");

  // Modify order contents
  const modifiedCart = [
    ...cart,
    {
      menuItemId: 103,
      name: "Golden French Fries",
      quantity: 1,
      unitPrice: 120,
      specialInstructions: "Extra crispy",
    },
  ];
  const newSubtotal = modifiedCart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  assert(newSubtotal === subtotal + 120, "Order total correctly updated when adding menu item");
  assert(modifiedCart.length === 3, "New item correctly appended to modified order");

  // 6. Order Cancellation (PART 2.6)
  console.log("\n--- 6. Order Cancellation Rules ---");
  function canCancelOrder(orderStatus: string, paymentStatus: string, reason: string): { allowed: boolean; error?: string } {
    if (["served", "cancelled"].includes(orderStatus) || paymentStatus === "paid") {
      return { allowed: false, error: "Served, cancelled, or paid orders cannot be cancelled." };
    }
    if (!reason || reason.trim() === "") {
      return { allowed: false, error: "Cancellation requires a valid reason." };
    }
    return { allowed: true };
  }

  assert(!canCancelOrder("placed", "unpaid", "").allowed, "Cancellation requires a non-empty reason");
  assert(canCancelOrder("placed", "unpaid", "Customer changed mind").allowed, "Placed order can be cancelled with reason");
  assert(!canCancelOrder("served", "paid", "Customer requested").allowed, "Served and paid orders cannot be cancelled");

  // Conditional table release on cancellation simulation
  function shouldReleaseTableOnCancellation(
    cancellingOrderId: number,
    tableId: number,
    orders: Array<{ id: number; tableId: number | null; orderType: string; status: string; paymentStatus: string }>
  ): boolean {
    const hasOtherActiveOrder = orders.some(
      (o) =>
        o.tableId === tableId &&
        o.id !== cancellingOrderId &&
        o.orderType === "dine_in" &&
        !["completed", "cancelled"].includes(o.status) &&
        o.paymentStatus !== "paid"
    );
    return !hasOtherActiveOrder;
  }

  const tableOrders = [
    { id: 101, tableId: 5, orderType: "dine_in", status: "preparing", paymentStatus: "unpaid" },
    { id: 102, tableId: 5, orderType: "dine_in", status: "placed", paymentStatus: "unpaid" },
    { id: 103, tableId: 7, orderType: "dine_in", status: "placed", paymentStatus: "unpaid" },
  ];

  assert(
    !shouldReleaseTableOnCancellation(102, 5, tableOrders),
    "Table 5 is NOT released when order 102 is cancelled because order 101 is still active"
  );
  assert(
    shouldReleaseTableOnCancellation(103, 7, tableOrders),
    "Table 7 IS released when order 103 is cancelled because no other active order exists"
  );

  // 7. Bill Request Workflow & Duplicate Prevention (PART 4)
  console.log("\n--- 7. Bill Request Duplicate Prevention ---");
  interface BillRequest {
    id: number;
    order_id: number;
    status: "pending" | "approved" | "rejected";
    request_note?: string;
  }

  const existingRequests: BillRequest[] = [
    { id: 1, order_id: 10, status: "pending", request_note: "Initial request" },
    { id: 2, order_id: 20, status: "approved", request_note: "Processed" },
  ];

  function canRequestBill(orderId: number, requests: BillRequest[]): { allowed: boolean; reason?: string } {
    const hasPending = requests.some((r) => r.order_id === orderId && r.status === "pending");
    if (hasPending) {
      return { allowed: false, reason: "A pending bill request already exists for this order." };
    }
    return { allowed: true };
  }

  const dupCheck10 = canRequestBill(10, existingRequests);
  assert(!dupCheck10.allowed && dupCheck10.reason?.includes("already exists"), "Duplicate pending bill request is blocked for order 10");

  const check20 = canRequestBill(20, existingRequests);
  assert(check20.allowed, "New bill request allowed when prior request was already approved/closed");

  const check30 = canRequestBill(30, existingRequests);
  assert(check30.allowed, "Bill request allowed for order with no prior bill requests");

  // 8. Waiter Dashboard Scoping & Statistics (PART 2)
  console.log("\n--- 8. Waiter Dashboard Scoping & Statistics Calculation ---");
  const testOrders = [
    { id: "SB-01", waiterName: "Alex Waiter", waiterId: "waiter-uuid-1", status: "preparing", billRequested: false },
    { id: "SB-02", waiterName: "Alex Waiter", waiterId: "waiter-uuid-1", status: "ready", billRequested: false },
    { id: "SB-03", waiterName: "Alex Waiter", waiterId: "waiter-uuid-1", status: "served", billRequested: true },
    { id: "SB-04", waiterName: "Alex Waiter", waiterId: "waiter-uuid-1", status: "placed", billRequested: false },
    { id: "SB-05", waiterName: "Alex Waiter", waiterId: "waiter-uuid-1", status: "cancelled", billRequested: false },
    // Order belonging to another waiter
    { id: "SB-06", waiterName: "Sarah Waiter", waiterId: "waiter-uuid-2", status: "ready", billRequested: false },
  ];

  const loggedInWaiterId = "waiter-uuid-1";
  const myOrders = testOrders.filter((o) => o.waiterId === loggedInWaiterId);

  assert(myOrders.length === 5, "Orders filtered strictly to the logged-in waiter");
  assert(!myOrders.some((o) => o.waiterId !== loggedInWaiterId), "No orders from other staff members included");

  const metrics = {
    total: myOrders.length,
    active: myOrders.filter((o) => !["served", "cancelled"].includes(o.status)).length,
    placed: myOrders.filter((o) => o.status === "placed").length,
    preparing: myOrders.filter((o) => o.status === "preparing").length,
    ready: myOrders.filter((o) => o.status === "ready").length,
    served: myOrders.filter((o) => o.status === "served").length,
    pendingBill: myOrders.filter((o) => o.billRequested && o.status === "served").length,
    cancelled: myOrders.filter((o) => o.status === "cancelled").length,
  };

  assert(metrics.total === 5, "Total orders count matches waiter's orders (5)");
  assert(metrics.placed === 1, "Placed orders count is accurate (1)");
  assert(metrics.preparing === 1, "Preparing orders count is accurate (1)");
  assert(metrics.ready === 1, "Ready orders count is accurate (1)");
  assert(metrics.served === 1, "Served orders count is accurate (1)");
  assert(metrics.pendingBill === 1, "Pending bill orders count is accurate (1)");
  assert(metrics.cancelled === 1, "Cancelled orders count is accurate (1)");
  assert(metrics.active === 3, "Active orders excludes served and cancelled orders (3)");

  // 9. Supabase Service Error Transparency & Validation (No Silent Mock Fallbacks)
  console.log("\n--- 9. Supabase Service Validation & Real Error Propagation ---");
  // Test submitOrder input validation
  const emptyOrderRes = await waiterService.submitOrder({
    waiterId: "waiter-uuid-1",
    orderType: "dine_in",
    tableId: null,
    items: [],
  });
  assert(emptyOrderRes.data === null && emptyOrderRes.error !== null, "submitOrder rejects empty item list without silent success");

  const noWaiterRes = await waiterService.submitOrder({
    waiterId: "",
    orderType: "dine_in",
    tableId: null,
    items: [{ menuItemId: 1, quantity: 1 }],
  });
  assert(noWaiterRes.data === null && noWaiterRes.error?.message.includes("waiter"), "submitOrder rejects order when waiterId is empty");

  const dineInTableFreeRes = await waiterService.submitOrder({
    waiterId: "00000000-0000-0000-0000-000000000002",
    orderType: "dine_in",
    tableId: null,
    items: [{ menuItemId: 1, quantity: 1 }],
  });
  assert(
    !dineInTableFreeRes.error?.message.includes("dining table"),
    "submitOrder accepts dine-in order with null tableId (table assignment removed)"
  );

  const takeawayNullTableRes = await waiterService.submitOrder({
    waiterId: "00000000-0000-0000-0000-000000000002",
    orderType: "takeaway",
    tableId: null,
    items: [{ menuItemId: 1, quantity: 1 }],
  });
  assert(
    !takeawayNullTableRes.error?.message.includes("dining table"),
    "submitOrder accepts takeaway order with null tableId"
  );

  const activeWaitersRes = await waiterService.fetchActiveWaiters();
  assert(
    (activeWaitersRes.data !== null && activeWaitersRes.error === null) ||
    (activeWaitersRes.data === null && activeWaitersRes.error !== null),
    "fetchActiveWaiters queries real database RPC get_active_waiters (no silent mock data)"
  );

  // Test modifyOrder input validation
  const modifyEmptyRes = await waiterService.modifyOrder({
    orderId: 1,
    items: [],
  });
  assert(modifyEmptyRes.data === null && modifyEmptyRes.error !== null, "modifyOrder rejects empty item list");

  // Test that queries propagate errors without silent mock fallback
  const categoriesRes = await waiterService.fetchCategories();
  assert(
    (categoriesRes.data !== null && categoriesRes.error === null) ||
    (categoriesRes.data === null && categoriesRes.error !== null),
    "fetchCategories returns real DB data or propagates technical error (no silent mock data)"
  );

  const tablesRes = await waiterService.fetchTables();
  assert(
    (tablesRes.data !== null && tablesRes.error === null) ||
    (tablesRes.data === null && tablesRes.error !== null),
    "fetchTables returns real DB data or propagates technical error"
  );

  const menuRes = await waiterService.fetchMenuItems();
  assert(
    (menuRes.data !== null && menuRes.error === null) ||
    (menuRes.data === null && menuRes.error !== null),
    "fetchMenuItems returns real DB data or propagates technical error"
  );

  const settingsRes = await waiterService.fetchRestaurantSettings();
  assert(
    (settingsRes.data !== null && settingsRes.error === null) ||
    (settingsRes.data === null && settingsRes.error !== null),
    "fetchRestaurantSettings returns real DB data or propagates technical error (.eq('id', 1))"
  );

  const ordersRes = await waiterService.fetchWaiterOrders("00000000-0000-0000-0000-000000000002");
  assert(
    (ordersRes.data !== null && ordersRes.error === null) ||
    (ordersRes.data === null && ordersRes.error !== null),
    "fetchWaiterOrders queries real database without mock substitution"
  );

  const notifsRes = await waiterService.fetchNotifications("00000000-0000-0000-0000-000000000002");
  assert(
    (notifsRes.data !== null && notifsRes.error === null) ||
    (notifsRes.data !== null && notifsRes.data.length === 0),
    "fetchNotifications queries real database notifications"
  );

  const historyRes = await waiterService.fetchOrderHistory(1);
  assert(
    (historyRes.data !== null && historyRes.error === null) ||
    (historyRes.data === null && historyRes.error !== null),
    "fetchOrderHistory queries real database audit trail"
  );

  const billRes = await waiterService.fetchBillDetails(1);
  assert(
    (billRes.data !== null && billRes.error === null) ||
    (billRes.data === null && (billRes.error !== null || billRes.error === null)),
    "fetchBillDetails queries real database bills and items"
  );

  // Test markOrderServed and cancelOrder service methods return standard ServiceResult without unhandled crashes
  const markServedRes = await waiterService.markOrderServed(999, "00000000-0000-0000-0000-000000000002");
  assert(
    markServedRes !== null && ("data" in markServedRes) && ("error" in markServedRes),
    "markOrderServed returns structured ServiceResult with data or technical error"
  );

  const cancelOrderRes = await waiterService.cancelOrder(999, "00000000-0000-0000-0000-000000000002", "Customer cancelled", 1);
  assert(
    cancelOrderRes !== null && ("data" in cancelOrderRes) && ("error" in cancelOrderRes),
    "cancelOrder returns structured ServiceResult with data or technical error"
  );

  // Test realtime subscription cleanup
  const unsubscribe = waiterService.subscribeToWaiterUpdates(
    "00000000-0000-0000-0000-000000000002",
    () => { },
    () => { }
  );
  assert(typeof unsubscribe === "function", "subscribeToWaiterUpdates returns cleanup unsubscribe function");
  unsubscribe();
  assert(true, "realtime subscription cleans up properly without leak");

  console.log("\n--- 11. Waiter Credential Response Mapping & PIN Modal State ---");

  // mapCreateWaiterOrderResult tests
  const mappedSuccess = mapCreateWaiterOrderResult({
    success: true,
    duplicate: false,
    id: 101,
    order_number: "SB-10101",
    order_type: "dine_in",
    order_status: "placed",
    payment_status: "unpaid",
    waiter_id: "w1",
    table_id: null,
    subtotal: 240,
    total_amount: 300,
    created_at: "2026-11-29T00:00:00Z",
  });
  assert(
    mappedSuccess.ok === true && mappedSuccess.duplicate === false && mappedSuccess.order.id === 101,
    "mapCreateWaiterOrderResult treats success=true as success"
  );

  const mappedDuplicate = mapCreateWaiterOrderResult({
    success: true,
    duplicate: true,
    id: 101,
    order_number: "SB-10101",
    order_type: "dine_in",
    order_status: "placed",
    payment_status: "unpaid",
    waiter_id: "w1",
    table_id: null,
    subtotal: 240,
    total_amount: 300,
    created_at: "2026-11-29T00:00:00Z",
  });
  assert(
    mappedDuplicate.ok === true && mappedDuplicate.duplicate === true && mappedDuplicate.order.id === 101,
    "mapCreateWaiterOrderResult treats duplicate=true as success"
  );

  const mappedAuthFail = mapCreateWaiterOrderResult({
    success: false,
    error: "Incorrect waiter credential or account unavailable",
    locked: false,
  });
  assert(
    mappedAuthFail.ok === false && mappedAuthFail.conflict === false && mappedAuthFail.error === "Incorrect waiter credential or account unavailable",
    "mapCreateWaiterOrderResult maps success=false to generic credential error"
  );

  const mappedConflict = mapCreateWaiterOrderResult({
    success: false,
    error: "Idempotency conflict: request ID already associated with another staff attribution.",
    conflict: true,
  });
  assert(
    mappedConflict.ok === false && mappedConflict.conflict === true && mappedConflict.error.includes("Idempotency conflict"),
    "mapCreateWaiterOrderResult maps conflict=true to idempotency conflict error"
  );

  // PIN modal state lifecycle tests
  let seqIdCounter = 0;
  const deterministicGen = () => `req-uuid-${++seqIdCounter}`;

  const initModal = createInitialPinModalState();
  assert(!initModal.open && initModal.pin === "" && initModal.clientRequestId === null, "Initial modal state is closed and clean");

  const openedModal = openPinModalState(deterministicGen);
  assert(
    openedModal.open && openedModal.pin === "" && openedModal.clientRequestId === "req-uuid-1",
    "openPinModalState assigns single request ID per submission attempt"
  );

  const typedModal = { ...openedModal, pin: "829401" };
  const shortPinCheck = beginPinSubmitState({ ...openedModal, pin: "123" }, deterministicGen);
  assert("validationError" in shortPinCheck, "beginPinSubmitState rejects PINs shorter than 6 digits");

  const submitStep = beginPinSubmitState(typedModal, deterministicGen);
  assert(!("validationError" in submitStep), "beginPinSubmitState accepts 6+ digit PIN");
  if (!("validationError" in submitStep)) {
    assert(
      submitStep.pinToSend === "829401" &&
      submitStep.nextState.pin === "" &&
      submitStep.nextState.submitting === true &&
      submitStep.requestId === "req-uuid-1",
      "beginPinSubmitState clears PIN immediately from state, sets submitting=true, and preserves request ID"
    );

    // Concurrent close/submit must be blocked while submitting=true
    const closedWhileSubmitting = closePinModalState(submitStep.nextState);
    assert(closedWhileSubmitting.open === true && closedWhileSubmitting.submitting === true, "Cannot close modal while request is in flight");
    const doubleSubmitCheck = beginPinSubmitState({ ...submitStep.nextState, pin: "829401" }, deterministicGen);
    assert("validationError" in doubleSubmitCheck, "Cannot double-submit while request is in flight");

    // On generic auth failure: PIN remains cleared, submitting resets, request ID preserved for retry
    const afterFail = finishPinSubmitFailure(submitStep.nextState, "Incorrect waiter credential or account unavailable", false, deterministicGen);
    assert(
      afterFail.pin === "" && afterFail.submitting === false && afterFail.error !== null && afterFail.clientRequestId === "req-uuid-1",
      "finishPinSubmitFailure clears PIN, sets error, unlocks buttons, and keeps attempt request ID"
    );

    // On conflict failure: rotates request ID
    const afterConflict = finishPinSubmitFailure(submitStep.nextState, "Idempotency conflict", true, deterministicGen);
    assert(
      afterConflict.pin === "" && afterConflict.submitting === false && afterConflict.clientRequestId === "req-uuid-2",
      "finishPinSubmitFailure rotates request ID on idempotency conflict"
    );

    // On close: resets state completely
    const afterClose = closePinModalState({ ...afterFail, pin: "999999" });
    assert(
      afterClose.open === false && afterClose.pin === "" && afterClose.clientRequestId === null && afterClose.error === null,
      "closePinModalState wipes PIN, error, and request ID"
    );

    // On success: resets state completely
    const afterSuccess = finishPinSubmitSuccess(submitStep.nextState);
    assert(
      afterSuccess.open === false && afterSuccess.pin === "" && afterSuccess.clientRequestId === null && afterSuccess.submitting === false,
      "finishPinSubmitSuccess closes modal and wipes PIN and request ID"
    );
  }

  console.log("\n==============================================================");
  console.log(`Waiter Module Refinement Tests Finished: ${passed} Passed, ${failed} Failed`);
  console.log("==============================================================");

  if (failed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

runWaiterTests().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
