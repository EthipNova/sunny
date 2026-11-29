/**
 * Verification Suite for Admin Reports Panel (Real Supabase Data & Calculations)
 */
import assert from "node:assert";
import fs from "node:fs";
import { computeReports, type ReportsDataset } from "../src/services/adminReportsService.ts";

console.log("=======================================================================");
console.log("SUNNY BURGER - ADMIN REPORTS VERIFICATION SUITE");
console.log("=======================================================================\n");

function runTests() {
  const fixedNow = new Date("2026-11-28T15:00:00.000Z");

  const sampleDataset: ReportsDataset = {
    orders: [
      // Today completed + paid
      {
        id: 1,
        order_number: "SB-1001",
        table_id: 1,
        order_type: "dine_in",
        order_status: "completed",
        payment_status: "paid",
        subtotal: 500,
        discount_amount: 0,
        tax_amount: 75,
        service_charge: 25,
        total_amount: 600,
        created_at: "2026-11-28T10:00:00.000Z",
        order_items: [
          { id: 1, menu_item_id: 1, item_name: "Classic Sunny Burger", quantity: 2, unit_price: 250, line_total: 500 },
        ],
      },
      // 3 days ago completed + paid
      {
        id: 2,
        order_number: "SB-1002",
        table_id: 2,
        order_type: "dine_in",
        order_status: "completed",
        payment_status: "paid",
        subtotal: 300,
        discount_amount: 0,
        tax_amount: 45,
        service_charge: 15,
        total_amount: 360,
        created_at: "2026-11-25T12:00:00.000Z",
        order_items: [
          { id: 2, menu_item_id: 2, item_name: "Crispy Fries", quantity: 3, unit_price: 100, line_total: 300 },
        ],
      },
      // Earlier this month completed + paid
      {
        id: 3,
        order_number: "SB-1003",
        table_id: null,
        order_type: "takeaway",
        order_status: "completed",
        payment_status: "paid",
        subtotal: 200,
        discount_amount: 0,
        tax_amount: 30,
        service_charge: 10,
        total_amount: 240,
        created_at: "2026-11-05T12:00:00.000Z",
        order_items: [
          { id: 3, menu_item_id: 1, item_name: "Classic Sunny Burger", quantity: 1, unit_price: 200, line_total: 200 },
        ],
      },
      // Pending order (submitted)
      {
        id: 4,
        order_number: "SB-1004",
        table_id: 3,
        order_type: "dine_in",
        order_status: "submitted",
        payment_status: "unpaid",
        subtotal: 150,
        discount_amount: 0,
        tax_amount: 0,
        service_charge: 0,
        total_amount: 150,
        created_at: "2026-11-28T14:00:00.000Z",
        order_items: [],
      },
      // Confirmed / active order (preparing) with rejected payment
      {
        id: 5,
        order_number: "SB-1005",
        table_id: 4,
        order_type: "dine_in",
        order_status: "preparing",
        payment_status: "rejected",
        subtotal: 180,
        discount_amount: 0,
        tax_amount: 0,
        service_charge: 0,
        total_amount: 180,
        created_at: "2026-11-28T14:30:00.000Z",
        order_items: [],
      },
      // Cancelled order (must be excluded from sales & top items)
      {
        id: 6,
        order_number: "SB-1006",
        table_id: 5,
        order_type: "dine_in",
        order_status: "cancelled",
        payment_status: "unpaid",
        subtotal: 999,
        discount_amount: 0,
        tax_amount: 0,
        service_charge: 0,
        total_amount: 999,
        created_at: "2026-11-28T14:45:00.000Z",
        order_items: [
          { id: 4, menu_item_id: 1, item_name: "Classic Sunny Burger", quantity: 10, unit_price: 100, line_total: 1000 },
        ],
      },
    ],
    payments: [
      { id: 1, bill_id: 1, payment_method: "cash", amount: 600, status: "verified", created_at: "2026-11-28T10:15:00.000Z" },
      { id: 2, bill_id: 2, payment_method: "telebirr", amount: 360, status: "verified", created_at: "2026-11-25T12:15:00.000Z" },
      { id: 3, bill_id: 3, payment_method: "cbe_birr", amount: 240, status: "paid", created_at: "2026-11-05T12:15:00.000Z" },
      { id: 4, bill_id: 5, payment_method: "telebirr", amount: 180, status: "rejected", created_at: "2026-11-28T14:35:00.000Z" },
    ],
    statusHistory: [],
    menuSummary: { totalDishes: 5, availableDishes: 4, unavailableDishes: 1 },
  };

  // Test 1: Sales metrics accuracy
  console.log("--- Test 1: Sales Metrics (Daily, Weekly, Monthly, Yearly, Total, Avg) ---");
  const dailyReport = computeReports(sampleDataset, "daily", fixedNow);
  assert.strictEqual(dailyReport.sales.dailySales, 600);
  assert.strictEqual(dailyReport.sales.weeklySales, 960);
  assert.strictEqual(dailyReport.sales.monthlySales, 1200);
  assert.strictEqual(dailyReport.sales.yearlySales, 1200);
  assert.strictEqual(dailyReport.sales.totalSales, 1200);
  assert.strictEqual(dailyReport.sales.avgOrderValue, 400);
  console.log("✓ PASSED: Sales metrics exclude cancelled orders and calculate periods accurately.\n");

  // Test 2: Order counts, period counts & status grouping
  console.log("--- Test 2: Order Counts, Period Counts & Status Grouping ---");
  assert.strictEqual(dailyReport.orders.totalOrders, 6);
  assert.strictEqual(dailyReport.orders.todayOrders, 4);
  assert.strictEqual(dailyReport.orders.weeklyOrders, 5);
  assert.strictEqual(dailyReport.orders.monthlyOrders, 6);
  assert.strictEqual(dailyReport.orders.yearlyOrders, 6);
  assert.strictEqual(dailyReport.orders.pendingOrders, 1);
  assert.strictEqual(dailyReport.orders.confirmedOrders, 1);
  assert.strictEqual(dailyReport.orders.completedOrders, 3);
  assert.strictEqual(dailyReport.orders.rejectedOrders, 1);
  assert.strictEqual(dailyReport.orders.cancelledOrders, 1);
  assert.strictEqual(dailyReport.orders.recentOrders.length, 6);
  console.log("✓ PASSED: Order period and status counts match real records.\n");

  // Test 3: Payment method totals from payments table
  console.log("--- Test 3: Payment Breakdown ---");
  assert.strictEqual(dailyReport.paymentBreakdown.cash, 600);
  assert.strictEqual(dailyReport.paymentBreakdown.telebirr, 360);
  assert.strictEqual(dailyReport.paymentBreakdown.cbe_birr, 240);
  assert.strictEqual(dailyReport.paymentBreakdown.totalVerified, 1200);
  assert.strictEqual(dailyReport.paymentBreakdown.rejectedCount, 1);
  console.log("✓ PASSED: Payment breakdown reflects verified payments only.\n");

  // Test 4: Top selling items exclude cancelled orders
  console.log("--- Test 4: Top Selling Items ---");
  assert.strictEqual(dailyReport.topItems[0].name, "Classic Sunny Burger");
  assert.strictEqual(dailyReport.topItems[0].qty, 3);
  assert.strictEqual(dailyReport.topItems[0].revenue, 700);
  console.log("✓ PASSED: Top selling items use line_total and exclude cancelled orders.\n");

  // Test 5: Timeframes & Schema verification
  console.log("--- Test 5: Timeframes & Schema Query Check ---");
  assert.strictEqual(computeReports(sampleDataset, "daily", fixedNow).trendBuckets.length, 7);
  assert.strictEqual(computeReports(sampleDataset, "weekly", fixedNow).trendBuckets.length, 4);
  assert.strictEqual(computeReports(sampleDataset, "monthly", fixedNow).trendBuckets.length, 6);
  assert.strictEqual(computeReports(sampleDataset, "yearly", fixedNow).trendBuckets.length, 3);

  const svcSrc = fs.readFileSync("src/services/adminReportsService.ts", "utf-8");
  assert.strictEqual(svcSrc.includes("line_total"), true, "Must query order_items.line_total");
  assert.strictEqual(svcSrc.includes(".range(from, to)"), true, "Must paginate orders with .range(from, to)");
  assert.strictEqual(svcSrc.includes("localStorage"), false, "Must not use localStorage");
  console.log("✓ PASSED: Timeframe buckets, pagination, and schema columns verified.\n");

  console.log("=======================================================================");
  console.log("ALL ADMIN REPORTS TESTS PASSED (5 / 5)");
  console.log("=======================================================================");
}

runTests();
