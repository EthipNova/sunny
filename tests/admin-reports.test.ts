/**
 * Verification Suite for Admin Reports Panel (Real Supabase Data & Calculations)
 */
import assert from "node:assert";
import fs from "node:fs";
import { computeReports, type ReportsDataset } from "../src/services/adminReportsService.ts";
import { calculateDailyPaymentRevenue } from "../src/utils/dailyPaymentRevenue.ts";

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
    bills: [],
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

  // Test 2: Daily revenue uses verified payment amounts and Nairobi-local day bounds
  console.log("--- Test 2: Daily Payment Revenue ---");
  const dailyPayments = [
    {
      id: 5,
      payment_method: "cash" as const,
      amount: 100,
      status: "verified",
      verified_at: "2026-11-27T21:00:00.000Z",
      created_at: "2026-11-27T18:00:00.000Z",
    },
    {
      id: 6,
      payment_method: "telebirr" as const,
      amount: 75,
      status: "paid",
      verified_at: null,
      created_at: "2026-11-28T20:59:59.000Z",
    },
    {
      id: 7,
      payment_method: "cash" as const,
      amount: 200,
      status: "verified",
      verified_at: "2026-11-28T21:00:00.000Z",
      created_at: "2026-11-28T20:00:00.000Z",
    },
    {
      id: 8,
      payment_method: "cbe_birr" as const,
      amount: 300,
      status: "awaiting_verification",
      verified_at: null,
      created_at: "2026-11-28T14:00:00.000Z",
    },
    {
      id: 9,
      payment_method: "cbe_birr" as const,
      amount: 400,
      status: "rejected",
      verified_at: "2026-11-28T14:00:00.000Z",
      created_at: "2026-11-28T13:00:00.000Z",
    },
  ];
  assert.strictEqual(calculateDailyPaymentRevenue(dailyPayments, fixedNow), 175);

  const paymentRevenueReport = computeReports({
    ...sampleDataset,
    payments: dailyPayments,
    bills: [{ id: 20, order_id: 4, status: "issued", created_at: "2026-11-28T14:00:00.000Z" }],
  }, "daily", fixedNow);
  assert.strictEqual(paymentRevenueReport.sales.dailySales, 175);
  assert.strictEqual(paymentRevenueReport.sales.weeklySales, 1110);
  assert.strictEqual(paymentRevenueReport.trendBuckets[6].revenue, 750);

  const approvalOnlyReport = computeReports({
    ...sampleDataset,
    payments: [],
    bills: [{ id: 21, order_id: 4, status: "issued", created_at: "2026-11-28T14:00:00.000Z" }],
  }, "daily", fixedNow);
  assert.strictEqual(approvalOnlyReport.sales.dailySales, 0);
  console.log("✓ PASSED: Daily payment revenue uses Nairobi bounds without changing other figures.\n");

  // Test 3: Approved bills qualify once and use bill creation time for revenue periods
  console.log("--- Test 3: Approved Bill Revenue ---");
  const approvedBillDataset: ReportsDataset = {
    ...sampleDataset,
    orders: sampleDataset.orders.map((order) => order.id === 4
      ? { ...order, created_at: "2026-11-27T14:00:00.000Z" }
      : order),
    bills: [
      { id: 10, order_id: 4, status: "issued", created_at: "2026-11-28T14:00:00.000Z" },
    ],
  };
  const approvedBillReport = computeReports(approvedBillDataset, "daily", fixedNow);
  assert.strictEqual(approvedBillReport.sales.dailySales, 600);
  assert.strictEqual(approvedBillReport.sales.weeklySales, 1110);
  assert.strictEqual(approvedBillReport.sales.monthlySales, 1350);
  assert.strictEqual(approvedBillReport.sales.yearlySales, 1350);
  assert.strictEqual(approvedBillReport.sales.totalSales, 1350);
  assert.strictEqual(approvedBillReport.sales.revenueOrderCount, 4);
  assert.strictEqual(approvedBillReport.trendBuckets[6].revenue, 750);

  const paidDuplicateBillDataset: ReportsDataset = {
    ...approvedBillDataset,
    orders: approvedBillDataset.orders.map((order) => order.id === 4
      ? { ...order, payment_status: "paid" }
      : order),
    bills: [
      ...approvedBillDataset.bills,
      { id: 11, order_id: 4, status: "paid", created_at: "2026-11-28T14:30:00.000Z" },
    ],
  };
  const paidDuplicateBillReport = computeReports(paidDuplicateBillDataset, "daily", fixedNow);
  assert.strictEqual(paidDuplicateBillReport.sales.dailySales, 600);
  assert.strictEqual(paidDuplicateBillReport.sales.totalSales, 1350);
  assert.strictEqual(paidDuplicateBillReport.sales.revenueOrderCount, 4);

  const partiallyPaidBillReport = computeReports({
    ...approvedBillDataset,
    bills: [{ id: 12, order_id: 4, status: "partially_paid", created_at: "2026-11-28T14:00:00.000Z" }],
  }, "daily", fixedNow);
  assert.strictEqual(partiallyPaidBillReport.sales.dailySales, 600);

  const cancelledBillReport = computeReports({
    ...approvedBillDataset,
    bills: [{ id: 13, order_id: 4, status: "cancelled", created_at: "2026-11-28T14:00:00.000Z" }],
  }, "daily", fixedNow);
  assert.strictEqual(cancelledBillReport.sales.dailySales, 600);
  const completedOrderBillDateReport = computeReports({
    ...sampleDataset,
    bills: [{ id: 14, order_id: 1, status: "cancelled", created_at: "2026-11-27T14:00:00.000Z" }],
  }, "daily", fixedNow);
  assert.strictEqual(completedOrderBillDateReport.sales.dailySales, 600);
  assert.strictEqual(completedOrderBillDateReport.trendBuckets[6].revenue, 0);
  assert.strictEqual(completedOrderBillDateReport.sales.totalSales, 1200);
  console.log("✓ PASSED: Active bills qualify once, use bill time, and cancelled bills are excluded.\n");

  // Test 4: Order counts, period counts & status grouping
  console.log("--- Test 4: Order Counts, Period Counts & Status Grouping ---");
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

  // Test 5: Payment method totals from payments table
  console.log("--- Test 5: Payment Breakdown ---");
  assert.strictEqual(dailyReport.paymentBreakdown.cash, 600);
  assert.strictEqual(dailyReport.paymentBreakdown.telebirr, 360);
  assert.strictEqual(dailyReport.paymentBreakdown.cbe_birr, 240);
  assert.strictEqual(dailyReport.paymentBreakdown.totalVerified, 1200);
  assert.strictEqual(dailyReport.paymentBreakdown.rejectedCount, 1);
  console.log("✓ PASSED: Payment breakdown reflects verified payments only.\n");

  // Test 6: Top selling items exclude cancelled orders
  console.log("--- Test 6: Top Selling Items ---");
  assert.strictEqual(dailyReport.topItems[0].name, "Classic Sunny Burger");
  assert.strictEqual(dailyReport.topItems[0].qty, 3);
  assert.strictEqual(dailyReport.topItems[0].revenue, 700);
  console.log("✓ PASSED: Top selling items use line_total and exclude cancelled orders.\n");

  // Test 7: Timeframes & Schema verification
  console.log("--- Test 7: Timeframes & Schema Query Check ---");
  assert.strictEqual(computeReports(sampleDataset, "daily", fixedNow).trendBuckets.length, 7);
  assert.strictEqual(computeReports(sampleDataset, "weekly", fixedNow).trendBuckets.length, 4);
  assert.strictEqual(computeReports(sampleDataset, "monthly", fixedNow).trendBuckets.length, 6);
  assert.strictEqual(computeReports(sampleDataset, "yearly", fixedNow).trendBuckets.length, 3);

  const svcSrc = fs.readFileSync("src/services/adminReportsService.ts", "utf-8");
  assert.strictEqual(svcSrc.includes("line_total"), true, "Must query order_items.line_total");
  assert.strictEqual(svcSrc.includes(".range(from, to)"), true, "Must paginate orders with .range(from, to)");
  assert.strictEqual(svcSrc.includes('.from("bills")'), true, "Must fetch bills");
  assert.strictEqual(
    svcSrc.includes('.select("id, order_id, status, created_at")'),
    true,
    "Must load bill order, status, and approval time"
  );
  assert.strictEqual(
    svcSrc.includes('table: "bills"'),
    true,
    "Must subscribe to bill changes"
  );
  assert.strictEqual(svcSrc.includes("localStorage"), false, "Must not use localStorage");
  console.log("✓ PASSED: Timeframe buckets, pagination, bill fetching, and schema columns verified.\n");

  console.log("=======================================================================");
  console.log("ALL ADMIN REPORTS TESTS PASSED (7 / 7)");
  console.log("=======================================================================");
}

runTests();
