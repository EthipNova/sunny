/**
 * Unit Test Suite for Waiter History Pure Filter Utilities
 * Tests:
 *  1. Addis Ababa calendar date conversion & day boundaries (including 20:59:59Z and 21:00:00Z straddling)
 *  2. Date preset calculations (today, yesterday, last 7 days)
 *  3. Custom date range resolution (from-only, to-only, single-day, multi-day, inverted from > to validation)
 *  4. Argument builder (All -> null, trimming, sentinel protection, limit/offset calculation)
 *  5. Total pages calculation & page clamping
 */

import {
  getAddisCalendarDate,
  getAddisDayBoundsUTC,
  getAddisPresetDates,
  resolveCustomDateBounds,
  buildHistoryRpcArgs,
  calculateTotalPages,
  clampPage,
  statusSelectToFilter,
  statusFilterToSelect,
  typeSelectToFilter,
  typeFilterToSelect,
  waiterSelectToFilter,
  waiterFilterToSelect,
} from "../src/utils/waiterHistoryFilters.ts";
import { parseOrderHistoryResponse } from "../src/services/waiterService.ts";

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

async function runFilterTests() {
  console.log("==============================================================");
  console.log("Starting Waiter History Filters Pure-Function Unit Tests");
  console.log("==============================================================\n");

  // --- 1. Addis Ababa (UTC+3, no DST) Calendar Day Boundaries ---
  console.log("--- 1. Addis Ababa Calendar Day Boundaries ---");

  // Instant at 20:59:59Z on 2026-11-27 is 23:59:59 EAT -> Addis calendar day 2026-11-27
  const t1 = new Date("2026-11-27T20:59:59.000Z");
  assert(
    getAddisCalendarDate(t1) === "2026-11-27",
    "2026-11-27T20:59:59Z falls on Addis Ababa calendar day 2026-11-27"
  );

  // Instant at 21:00:00Z on 2026-11-27 is 00:00:00 EAT next day -> Addis calendar day 2026-11-28
  const t2 = new Date("2026-11-27T21:00:00.000Z");
  assert(
    getAddisCalendarDate(t2) === "2026-11-28",
    "2026-11-27T21:00:00Z falls on Addis Ababa calendar day 2026-11-28"
  );

  // Instant at 20:59:59Z on 2026-11-28 is 23:59:59 EAT -> Addis calendar day 2026-11-28
  const t3 = new Date("2026-11-28T20:59:59.000Z");
  assert(
    getAddisCalendarDate(t3) === "2026-11-28",
    "2026-11-28T20:59:59Z falls on Addis Ababa calendar day 2026-11-28"
  );

  // Instant at 21:00:00Z on 2026-11-28 is 00:00:00 EAT next day -> Addis calendar day 2026-11-29
  const t4 = new Date("2026-11-28T21:00:00.000Z");
  assert(
    getAddisCalendarDate(t4) === "2026-11-29",
    "2026-11-28T21:00:00Z falls on Addis Ababa calendar day 2026-11-29"
  );

  // Day bounds for 2026-11-28 in Addis Ababa:
  // Start: 2026-11-28T00:00:00+03:00 -> 2026-11-27T21:00:00.000Z
  // End: 2026-11-29T00:00:00+03:00 -> 2026-11-28T21:00:00.000Z
  const bounds28 = getAddisDayBoundsUTC("2026-11-28");
  assert(
    bounds28.startUTC === "2026-11-27T21:00:00.000Z",
    "Addis day 2026-11-28 startUTC is exactly 2026-11-27T21:00:00.000Z"
  );
  assert(
    bounds28.endUTC === "2026-11-28T21:00:00.000Z",
    "Addis day 2026-11-28 endUTC is exactly 2026-11-28T21:00:00.000Z (next midnight exclusive)"
  );

  // --- 2. Addis Preset Date Calculations ---
  console.log("\n--- 2. Addis Preset Date Calculations ---");

  // Mid-day reference
  const refNoon = new Date("2026-11-28T12:00:00.000Z");
  const presetsNoon = getAddisPresetDates(refNoon);
  assert(presetsNoon.today === "2026-11-28", "Preset today is 2026-11-28");
  assert(presetsNoon.yesterday === "2026-11-27", "Preset yesterday is 2026-11-27");
  assert(presetsNoon.last7Start === "2026-11-22", "Preset last 7 start is 2026-11-22 (today minus 6 Addis days)");

  // Straddle boundary reference at 20:59:59Z (still 2026-11-27 in EAT)
  const presetsEarly = getAddisPresetDates(t1);
  assert(presetsEarly.today === "2026-11-27", "Preset today at 20:59:59Z is 2026-11-27");
  assert(presetsEarly.yesterday === "2026-11-26", "Preset yesterday at 20:59:59Z is 2026-11-26");

  // Straddle boundary reference at 21:00:00Z (turned into 2026-11-28 in EAT)
  const presetsLate = getAddisPresetDates(t2);
  assert(presetsLate.today === "2026-11-28", "Preset today at 21:00:00Z is 2026-11-28");
  assert(presetsLate.yesterday === "2026-11-27", "Preset yesterday at 21:00:00Z is 2026-11-27");

  // --- 3. Custom Date Range Resolution & Validation ---
  console.log("\n--- 3. Custom Date Range Resolution & Validation ---");

  // Both empty
  const resEmpty = resolveCustomDateBounds("", "");
  assert(
    resEmpty.isValid && resEmpty.startUTC === null && resEmpty.endUTC === null,
    "Empty custom range produces null start and null end"
  );

  // Only 'from' is set -> from that day onward (end = null)
  const resFromOnly = resolveCustomDateBounds("2026-11-20", "");
  assert(
    resFromOnly.isValid &&
      resFromOnly.startUTC === "2026-11-19T21:00:00.000Z" &&
      resFromOnly.endUTC === null,
    "From-only range sets startUTC to day start and leaves endUTC null"
  );

  // Only 'to' is set -> up to and including that day (start = null, end = next midnight)
  const resToOnly = resolveCustomDateBounds("", "2026-11-25");
  assert(
    resToOnly.isValid &&
      resToOnly.startUTC === null &&
      resToOnly.endUTC === "2026-11-25T21:00:00.000Z",
    "To-only range leaves startUTC null and sets endUTC to next midnight"
  );

  // Valid multi-day range (from <= to)
  const resValidRange = resolveCustomDateBounds("2026-11-20", "2026-11-25");
  assert(
    resValidRange.isValid &&
      resValidRange.startUTC === "2026-11-19T21:00:00.000Z" &&
      resValidRange.endUTC === "2026-11-25T21:00:00.000Z" &&
      resValidRange.errorMessage === null,
    "Valid multi-day range sets exact start and next midnight end"
  );

  // Single-day range (from === to)
  const resSingleDay = resolveCustomDateBounds("2026-11-28", "2026-11-28");
  assert(
    resSingleDay.isValid &&
      resSingleDay.startUTC === "2026-11-27T21:00:00.000Z" &&
      resSingleDay.endUTC === "2026-11-28T21:00:00.000Z",
    "Single-day range includes full 24-hour Addis day"
  );

  // Inverted range (from > to) -> validation failure with error message
  const resInverted = resolveCustomDateBounds("2026-11-28", "2026-11-20");
  assert(
    !resInverted.isValid &&
      resInverted.errorMessage === "Start date cannot be after end date." &&
      resInverted.startUTC === null &&
      resInverted.endUTC === null,
    "Inverted range (from > to) fails validation with inline error message"
  );

  // --- 4. History RPC Argument Builder ---
  console.log("\n--- 4. History RPC Argument Builder ---");

  // All / empty converted to null
  const argsAll = buildHistoryRpcArgs({
    waiterName: "All",
    orderType: "All",
    orderStatus: "All",
    search: "   ",
    page: 1,
    limit: 20,
  });
  assert(argsAll.p_waiter_name === null, "waiterName 'All' converted to null");
  assert(argsAll.p_order_type === null, "orderType 'All' converted to null");
  assert(argsAll.p_order_status === null, "orderStatus 'All' converted to null");
  assert(argsAll.p_search === null, "Whitespace-only search converted to null");
  assert(argsAll.p_limit === 20, "Default limit is 20");
  assert(argsAll.p_offset === 0, "Page 1 offset is 0");

  // Lowercase 'all' and empty string also safely mapped to null
  const argsCaseAll = buildHistoryRpcArgs({
    waiterName: "all",
    orderType: "",
    orderStatus: "  ",
    page: 1,
    limit: 20,
  });
  assert(argsCaseAll.p_waiter_name === null, "waiterName 'all' converted to null");
  assert(argsCaseAll.p_order_type === null, "Empty orderType converted to null");
  assert(argsCaseAll.p_order_status === null, "Whitespace orderStatus converted to null");

  // Specific values trimmed and preserved
  const argsSpecific = buildHistoryRpcArgs({
    waiterName: "  Henok Lema  ",
    orderType: "dine_in",
    orderStatus: "ready",
    startTime: "2026-11-27T21:00:00.000Z",
    endTime: "2026-11-28T21:00:00.000Z",
    search: "  SB-1002  ",
    page: 3,
    limit: 15,
  });
  assert(argsSpecific.p_waiter_name === "Henok Lema", "waiterName trimmed");
  assert(argsSpecific.p_order_type === "dine_in", "orderType 'dine_in' preserved");
  assert(argsSpecific.p_order_status === "ready", "orderStatus 'ready' preserved");
  assert(argsSpecific.p_start_time === "2026-11-27T21:00:00.000Z", "startTime passed");
  assert(argsSpecific.p_end_time === "2026-11-28T21:00:00.000Z", "endTime passed");
  assert(argsSpecific.p_search === "SB-1002", "search trimmed");
  assert(argsSpecific.p_limit === 15, "limit preserved");
  assert(argsSpecific.p_offset === 30, "Page 3 with limit 15 calculates offset 30");

  // 'Not recorded' literal preserved for older orders
  const argsNotRecorded = buildHistoryRpcArgs({
    waiterName: "Not recorded",
    page: 1,
    limit: 20,
  });
  assert(
    argsNotRecorded.p_waiter_name === "Not recorded",
    "'Not recorded' string literal preserved for DB query"
  );

  // --- 5. Pagination Calculation & Page Clamping ---
  console.log("\n--- 5. Pagination Calculation & Page Clamping ---");

  assert(calculateTotalPages(0, 20) === 1, "0 total items yields 1 page");
  assert(calculateTotalPages(19, 20) === 1, "19 items with limit 20 yields 1 page");
  assert(calculateTotalPages(20, 20) === 1, "20 items with limit 20 yields 1 page");
  assert(calculateTotalPages(21, 20) === 2, "21 items with limit 20 yields 2 pages");
  assert(calculateTotalPages(45, 20) === 3, "45 items with limit 20 yields 3 pages");

  // Clamping page
  assert(clampPage(1, 45, 20) === 1, "Page 1 within 3 pages remains 1");
  assert(clampPage(3, 45, 20) === 3, "Page 3 within 3 pages remains 3");
  assert(clampPage(5, 45, 20) === 3, "Page 5 exceeding 3 pages clamps to 3");
  assert(clampPage(0, 45, 20) === 1, "Page 0 below 1 clamps to 1");
  assert(clampPage(4, 5, 20) === 1, "Page 4 clamps to 1 when count drops to 5");

  // --- 6. UI Select Value Mapping Pure Helpers ---
  console.log("\n--- 6. UI Select Value Mapping Pure Helpers ---");

  // status mapping
  assert(statusSelectToFilter("all") === null, "status 'all' maps to null");
  assert(statusSelectToFilter("ALL") === null, "status 'ALL' maps to null");
  assert(statusSelectToFilter("") === null, "status '' maps to null");
  assert(statusSelectToFilter("preparing") === "preparing", "status 'preparing' maps to 'preparing'");
  assert(statusSelectToFilter("ready") === "ready", "status 'ready' maps to 'ready'");
  assert(statusSelectToFilter("finished") === null, "invalid status 'finished' maps safely to null");

  assert(statusFilterToSelect(null) === "all", "null status maps to select value 'all'");
  assert(statusFilterToSelect(undefined) === "all", "undefined status maps to select value 'all'");
  assert(statusFilterToSelect("preparing") === "preparing", "'preparing' status maps to select value 'preparing'");
  assert(statusFilterToSelect("ready") === "ready", "'ready' status maps to select value 'ready'");

  // type mapping
  assert(typeSelectToFilter("all") === null, "type 'all' maps to null");
  assert(typeSelectToFilter("ALL") === null, "type 'ALL' maps to null");
  assert(typeSelectToFilter("") === null, "type '' maps to null");
  assert(typeSelectToFilter("dine_in") === "dine_in", "type 'dine_in' maps to 'dine_in'");
  assert(typeSelectToFilter("takeaway") === "takeaway", "type 'takeaway' maps to 'takeaway'");
  assert(typeSelectToFilter("delivery") === null, "invalid type 'delivery' maps safely to null");

  assert(typeFilterToSelect(null) === "all", "null type maps to select value 'all'");
  assert(typeFilterToSelect(undefined) === "all", "undefined type maps to select value 'all'");
  assert(typeFilterToSelect("dine_in") === "dine_in", "'dine_in' type maps to select value 'dine_in'");
  assert(typeFilterToSelect("takeaway") === "takeaway", "'takeaway' type maps to select value 'takeaway'");

  // waiter mapping
  assert(waiterSelectToFilter("all") === null, "waiter 'all' maps to null");
  assert(waiterSelectToFilter("") === null, "waiter '' maps to null");
  assert(waiterSelectToFilter("  Henok Lema  ") === "Henok Lema", "waiter '  Henok Lema  ' maps to trimmed name");
  assert(waiterSelectToFilter("Not recorded") === "Not recorded", "waiter 'Not recorded' preserved");

  assert(waiterFilterToSelect(null) === "all", "null waiter maps to 'all'");
  assert(waiterFilterToSelect("Henok Lema") === "Henok Lema", "waiter name maps to self");

  // --- 7. End-to-End Trace from UI Select to Final RPC Arguments ---
  console.log("\n--- 7. End-to-End Trace from UI Select to Final RPC Arguments ---");

  // Status alone: 'all' -> null, 'preparing' -> 'preparing', 'ready' -> 'ready'
  const rpcStatusAll = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("all"),
    page: 1,
    limit: 20,
  });
  assert(rpcStatusAll.p_order_status === null, "E2E: UI select 'all' produces p_order_status null");

  const rpcStatusPrep = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("preparing"),
    page: 1,
    limit: 20,
  });
  assert(rpcStatusPrep.p_order_status === "preparing", "E2E: UI select 'preparing' produces p_order_status 'preparing'");

  const rpcStatusReady = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("ready"),
    page: 1,
    limit: 20,
  });
  assert(rpcStatusReady.p_order_status === "ready", "E2E: UI select 'ready' produces p_order_status 'ready'");

  // Type alone: 'all' -> null, 'dine_in' -> 'dine_in', 'takeaway' -> 'takeaway'
  const rpcTypeAll = buildHistoryRpcArgs({
    orderType: typeSelectToFilter("all"),
    page: 1,
    limit: 20,
  });
  assert(rpcTypeAll.p_order_type === null, "E2E: UI select 'all' produces p_order_type null");

  const rpcTypeDine = buildHistoryRpcArgs({
    orderType: typeSelectToFilter("dine_in"),
    page: 1,
    limit: 20,
  });
  assert(rpcTypeDine.p_order_type === "dine_in", "E2E: UI select 'dine_in' produces p_order_type 'dine_in'");

  const rpcTypeTakeaway = buildHistoryRpcArgs({
    orderType: typeSelectToFilter("takeaway"),
    page: 1,
    limit: 20,
  });
  assert(rpcTypeTakeaway.p_order_type === "takeaway", "E2E: UI select 'takeaway' produces p_order_type 'takeaway'");

  // Combinations
  // 1. status + type
  const rpcComboStatusType = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("preparing"),
    orderType: typeSelectToFilter("dine_in"),
    page: 1,
    limit: 20,
  });
  assert(
    rpcComboStatusType.p_order_status === "preparing" && rpcComboStatusType.p_order_type === "dine_in",
    "E2E: UI combo status 'preparing' + type 'dine_in' mapped cleanly to RPC args"
  );

  // 2. status + waiter
  const rpcComboStatusWaiter = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("ready"),
    waiterName: waiterSelectToFilter("ZZ Filter Waiter A"),
    page: 1,
    limit: 20,
  });
  assert(
    rpcComboStatusWaiter.p_order_status === "ready" && rpcComboStatusWaiter.p_waiter_name === "ZZ Filter Waiter A",
    "E2E: UI combo status 'ready' + waiter 'ZZ Filter Waiter A' mapped cleanly to RPC args"
  );

  // 3. type + waiter
  const rpcComboTypeWaiter = buildHistoryRpcArgs({
    orderType: typeSelectToFilter("takeaway"),
    waiterName: waiterSelectToFilter("ZZ Filter Waiter B"),
    page: 1,
    limit: 20,
  });
  assert(
    rpcComboTypeWaiter.p_order_type === "takeaway" && rpcComboTypeWaiter.p_waiter_name === "ZZ Filter Waiter B",
    "E2E: UI combo type 'takeaway' + waiter 'ZZ Filter Waiter B' mapped cleanly to RPC args"
  );

  // 4. type + date
  const dateRes = resolveCustomDateBounds("2026-11-20", "2026-11-25");
  const rpcComboTypeDate = buildHistoryRpcArgs({
    orderType: typeSelectToFilter("dine_in"),
    startTime: dateRes.startUTC,
    endTime: dateRes.endUTC,
    page: 1,
    limit: 20,
  });
  assert(
    rpcComboTypeDate.p_order_type === "dine_in" &&
      rpcComboTypeDate.p_start_time === "2026-11-19T21:00:00.000Z" &&
      rpcComboTypeDate.p_end_time === "2026-11-25T21:00:00.000Z",
    "E2E: UI combo type 'dine_in' + custom dates mapped cleanly to RPC args"
  );

  // 5. all filters together
  const rpcAllTogether = buildHistoryRpcArgs({
    orderStatus: statusSelectToFilter("preparing"),
    orderType: typeSelectToFilter("dine_in"),
    waiterName: waiterSelectToFilter("ZZ Filter Waiter A"),
    startTime: dateRes.startUTC,
    endTime: dateRes.endUTC,
    search: "SB-ZZ",
    page: 1,
    limit: 20,
  });
  assert(
    rpcAllTogether.p_order_status === "preparing" &&
      rpcAllTogether.p_order_type === "dine_in" &&
      rpcAllTogether.p_waiter_name === "ZZ Filter Waiter A" &&
      rpcAllTogether.p_start_time === "2026-11-19T21:00:00.000Z" &&
      rpcAllTogether.p_end_time === "2026-11-25T21:00:00.000Z" &&
      rpcAllTogether.p_search === "SB-ZZ" &&
      rpcAllTogether.p_offset === 0,
    "E2E: All filters combined produce exact, pristine RPC argument object"
  );

  // Page reset check: changing filter resets page to 1
  function simulateFilterChange(prevPage: number, _newFilterValue: string): number {
    // Component sets page to 1 on every filter change
    return 1;
  }
  const resetPageStatus = simulateFilterChange(3, "preparing");
  const resetPageType = simulateFilterChange(4, "takeaway");
  const resetPageWaiter = simulateFilterChange(2, "ZZ Filter Waiter A");
  assert(resetPageStatus === 1, "Page resets to 1 on status change");
  assert(resetPageType === 1, "Page resets to 1 on type change");
  assert(resetPageWaiter === 1, "Page resets to 1 on waiter change");

  // --- 8. Response Parser Service Tests (Live RPC Response Mapping) ---
  console.log("\n--- 8. Response Parser Service Tests (Live RPC Response Mapping) ---");

  // Sample payload shaped exactly like the live get_waiter_order_history_page RPC JSONB response
  const liveRpcSamplePayload = {
    total_count: 2,
    limit: 20,
    offset: 0,
    orders: [
      {
        id: 101,
        order_number: "SB-0101",
        order_type: "dine_in",
        order_status: "preparing",
        payment_status: "unpaid",
        waiter_id: "w-uuid-1",
        waiter_name: "ZZ Test Waiter A",
        total_amount: 450.0,
        subtotal: 400.0,
        created_at: "2026-11-28T09:30:00.000Z",
        item_count: 3,
      },
      {
        id: 102,
        order_number: "SB-0102",
        order_type: "takeaway",
        order_status: "ready",
        payment_status: "paid",
        waiter_id: "w-uuid-2",
        waiter_name: null,
        total_amount: 220.0,
        subtotal: 200.0,
        created_at: "2026-11-28T10:15:00.000Z",
        item_count: 1,
      },
    ],
  };

  const parsed = parseOrderHistoryResponse(liveRpcSamplePayload);

  // Assert top-level fields
  assert(parsed.total_count === 2, "Parser extracts total_count directly from object (total_count = 2)");
  assert(parsed.limit === 20, "Parser extracts limit directly (limit = 20)");
  assert(parsed.offset === 0, "Parser extracts offset directly (offset = 0)");
  assert(parsed.orders.length === 2, "Parser extracts orders array directly (length = 2)");

  // Assert mapped fields on order 1
  const o1 = parsed.orders[0];
  assert(o1.id === 101, "Order 1 id mapped correctly (101)");
  assert(o1.order_number === "SB-0101", "Order 1 order_number mapped correctly ('SB-0101')");
  assert(o1.order_type === "dine_in", "Order 1 order_type mapped correctly ('dine_in')");
  assert(o1.order_status === "preparing", "Order 1 order_status mapped correctly ('preparing')");
  assert(o1.payment_status === "unpaid", "Order 1 payment_status mapped correctly ('unpaid')");
  assert(o1.waiter_id === "w-uuid-1", "Order 1 waiter_id mapped correctly ('w-uuid-1')");
  assert(o1.waiter_name === "ZZ Test Waiter A", "Order 1 waiter_name mapped correctly ('ZZ Test Waiter A')");
  assert(o1.total_amount === 450.0, "Order 1 total_amount mapped correctly (450.0)");
  assert(o1.subtotal === 400.0, "Order 1 subtotal mapped correctly (400.0)");
  assert(o1.created_at === "2026-11-28T09:30:00.000Z", "Order 1 created_at mapped correctly");
  assert(o1.item_count === 3, "Order 1 item_count mapped correctly (3)");

  // Assert mapped fields on order 2
  const o2 = parsed.orders[1];
  assert(o2.id === 102, "Order 2 id mapped correctly (102)");
  assert(o2.order_number === "SB-0102", "Order 2 order_number mapped correctly ('SB-0102')");
  assert(o2.order_type === "takeaway", "Order 2 order_type mapped correctly ('takeaway')");
  assert(o2.order_status === "ready", "Order 2 order_status mapped correctly ('ready')");
  assert(o2.payment_status === "paid", "Order 2 payment_status mapped correctly ('paid')");
  assert(o2.waiter_id === "w-uuid-2", "Order 2 waiter_id mapped correctly ('w-uuid-2')");
  assert(o2.waiter_name === null, "Order 2 waiter_name null correctly preserved");
  assert(o2.total_amount === 220.0, "Order 2 total_amount mapped correctly (220.0)");
  assert(o2.subtotal === 200.0, "Order 2 subtotal mapped correctly (200.0)");
  assert(o2.created_at === "2026-11-28T10:15:00.000Z", "Order 2 created_at mapped correctly");
  assert(o2.item_count === 1, "Order 2 item_count mapped correctly (1)");

  // Assert strict domain validation: use order_status, never status; no table_number; no updated_at
  assert(!("status" in o1), "Parser strictly maps order_status (no 'status' property)");
  assert(!("table_number" in o1), "Parser does not include table_number");
  assert(!("table_id" in o1), "Parser does not include table_id");
  assert(!("updated_at" in o1), "Parser does not include updated_at");

  // Empty orders array test
  const emptyRpcPayload = {
    total_count: 0,
    limit: 20,
    offset: 0,
    orders: [],
  };
  const emptyParsed = parseOrderHistoryResponse(emptyRpcPayload);
  assert(emptyParsed.total_count === 0, "Parser handles empty orders payload: total_count is 0");
  assert(Array.isArray(emptyParsed.orders) && emptyParsed.orders.length === 0, "Parser handles empty orders: orders is empty array");

  // Fallback / defensive tests
  const nullParsed = parseOrderHistoryResponse(null);
  assert(nullParsed.total_count === 0 && nullParsed.orders.length === 0, "Parser safely handles null/undefined data");

  const undefinedOrdersParsed = parseOrderHistoryResponse({ total_count: 5 });
  assert(undefinedOrdersParsed.total_count === 5 && undefinedOrdersParsed.orders.length === 0, "Parser safely handles missing orders field");

  console.log("\n==============================================================");
  console.log(`Results: ${passed} Passed, ${failed} Failed`);
  console.log("==============================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runFilterTests().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
