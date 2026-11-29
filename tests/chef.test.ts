import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CHEF_HISTORY_PAGE_SIZE,
  CHEF_ITEMS_UNAVAILABLE_TEXT,
  CHEF_LIVE_PAGE_SIZE,
  CHEF_LIVE_STATUSES,
  CHEF_NO_ITEMS_TEXT,
  CHEF_RPC_MISSING_MESSAGE,
  CHEF_TABLE_UNAVAILABLE_TEXT,
  clampPageSize,
  computeTotalPages,
  elapsedMinutes,
  extractOrderIds,
  extractUniqueTableIds,
  findNewlyPlacedOrderIds,
  formatChefLocation,
  formatElapsedTime,
  formatHistoryStatusLabel,
  formatLiveStatusBadge,
  formatLocalDateTime12h,
  formatLocalTime12h,
  hydrateOrdersWithItemsAndTables,
  isHistoryRelevantStatus,
  isRpcMissingError,
  normalizeHistoryRange,
  normalizePage,
  paginateLiveOrders,
  parseChefHistoryRpcPayload,
} from "../src/utils/chefDisplay.ts";

let passed = 0;

function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log("Running Chef Display unit tests...");

test("CHEF_LIVE_STATUSES contains only placed, accepted, preparing (ready excluded)", () => {
  assert.deepEqual([...CHEF_LIVE_STATUSES], ["placed", "accepted", "preparing"]);
  assert.equal(CHEF_LIVE_PAGE_SIZE, 25);
  assert.equal(CHEF_HISTORY_PAGE_SIZE, 25);
});

test("isHistoryRelevantStatus matches ready and later statuses only", () => {
  assert.equal(isHistoryRelevantStatus("ready"), true);
  assert.equal(isHistoryRelevantStatus("served"), true);
  assert.equal(isHistoryRelevantStatus("completed"), true);
  assert.equal(isHistoryRelevantStatus("cancelled"), true);
  assert.equal(isHistoryRelevantStatus("placed"), false);
  assert.equal(isHistoryRelevantStatus("accepted"), false);
  assert.equal(isHistoryRelevantStatus("preparing"), false);
  assert.equal(isHistoryRelevantStatus(null), false);
});

test("clampPageSize and normalizePage enforce 1..100 and 0-based paging", () => {
  assert.equal(clampPageSize(0), 1);
  assert.equal(clampPageSize(25), 25);
  assert.equal(clampPageSize(250), 100);
  assert.equal(clampPageSize(Number.NaN), 25);
  assert.equal(normalizePage(-2), 0);
  assert.equal(normalizePage(0), 0);
  assert.equal(normalizePage(3.8), 3);
});

test("normalizeHistoryRange allows 7d, 30d, all and defaults to all", () => {
  assert.equal(normalizeHistoryRange("7d"), "7d");
  assert.equal(normalizeHistoryRange("30d"), "30d");
  assert.equal(normalizeHistoryRange("all"), "all");
  assert.equal(normalizeHistoryRange("invalid"), "all");
});

test("paginateLiveOrders slices 25 per page and counts orders on other pages", () => {
  const sample = Array.from({ length: 32 }, (_, idx) => idx + 1);
  const page1 = paginateLiveOrders(sample, 0, 25);
  assert.equal(page1.items.length, 25);
  assert.equal(page1.page, 0);
  assert.equal(page1.totalPages, 2);
  assert.equal(page1.otherPagesCount, 7);

  const page2 = paginateLiveOrders(sample, 1, 25);
  assert.equal(page2.items.length, 7);
  assert.equal(page2.otherPagesCount, 25);

  const clamped = paginateLiveOrders(sample, 99, 25);
  assert.equal(clamped.page, 1);
});

test("computeTotalPages calculates pages cleanly", () => {
  assert.equal(computeTotalPages(0, 25), 1);
  assert.equal(computeTotalPages(25, 25), 1);
  assert.equal(computeTotalPages(26, 25), 2);
  assert.equal(computeTotalPages(100, 25), 4);
});

test("isRpcMissingError detects PGRST202 and function-not-found messages", () => {
  assert.equal(isRpcMissingError({ code: "PGRST202", message: "Not found" }), true);
  assert.equal(
    isRpcMissingError({
      code: null,
      message: "Could not find the function public.get_chef_order_history_page in the schema cache",
    }),
    true
  );
  assert.equal(isRpcMissingError({ code: "42501", message: "permission denied" }), false);
  assert.equal(CHEF_RPC_MISSING_MESSAGE, "Database update pending, contact admin");
});

test("extractOrderIds and extractUniqueTableIds deduplicate and ignore nulls", () => {
  const orders = [
    { id: 101, table_id: 5 },
    { id: 102, table_id: null },
    { id: 101, table_id: 5 },
    { id: 103, table_id: 9 },
  ];
  assert.deepEqual(extractOrderIds(orders), [101, 102, 103]);
  assert.deepEqual(extractUniqueTableIds(orders), [5, 9]);
});

test("hydrateOrdersWithItemsAndTables merges batch items and table numbers", () => {
  const rawOrders = [
    { id: 1, table_id: 3, order_number: "ORD-1" },
    { id: 2, table_id: null, order_number: "ORD-2" },
    { id: 3, table_id: 99, order_number: "ORD-3" },
  ];
  const items = [
    { id: 10, order_id: 1, item_name: "Sunny Burger", quantity: 2, special_instructions: "No onion" },
    { id: 11, order_id: 1, item_name: "Fries", quantity: 1, special_instructions: null },
    { id: 12, order_id: 2, item_name: "Cola", quantity: 1, special_instructions: null },
  ];
  const tables = [{ id: 3, table_number: "Terrace-3" }];

  const hydrated = hydrateOrdersWithItemsAndTables(rawOrders, items, tables);
  assert.equal(hydrated[0].table_number, "Terrace-3");
  assert.equal(hydrated[0].order_items.length, 2);
  assert.equal(hydrated[1].table_number, null);
  assert.equal(hydrated[1].order_items.length, 1);
  assert.equal(hydrated[2].table_number, null);
  assert.equal(hydrated[2].order_items.length, 0);
});

test("parseChefHistoryRpcPayload parses zero-based RPC shape accurately", () => {
  const parsed = parseChefHistoryRpcPayload(
    {
      total_count: 42,
      page: 1,
      page_size: 25,
      orders: [
        {
          id: 55,
          order_number: "SB-1055",
          table_id: 4,
          order_type: "dine_in",
          order_status: "served",
          notes: "Extra napkins",
          created_at: "2026-11-28T10:00:00Z",
          updated_at: "2026-11-28T10:25:00Z",
          completion_at: "2026-11-28T10:24:00Z",
          ready_previous_status: "preparing",
        },
      ],
    },
    0,
    25
  );

  assert.equal(parsed.total_count, 42);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.page_size, 25);
  assert.equal(parsed.orders.length, 1);
  assert.equal(parsed.orders[0].completion_at, "2026-11-28T10:24:00Z");
});

test("formatChefLocation handles takeaway, dine-in, table numbers, and Table info unavailable fallback", () => {
  assert.equal(formatChefLocation("takeaway", null, null, true), "Takeaway");
  assert.equal(formatChefLocation("dine_in", null, null, true), "Dine-in");
  assert.equal(formatChefLocation("dine_in", 4, "4", true), "TABLE 4");
  assert.equal(formatChefLocation("dine_in", 4, "Patio-A", true), "TABLE Patio-A");
  assert.equal(formatChefLocation("dine_in", 4, null, false), CHEF_TABLE_UNAVAILABLE_TEXT);
  assert.equal(formatChefLocation("dine_in", 99, null, true), CHEF_TABLE_UNAVAILABLE_TEXT);
});

test("status badge & neutral history labels format cleanly", () => {
  assert.equal(formatLiveStatusBadge("placed"), "NEW ORDER");
  assert.equal(formatLiveStatusBadge("accepted"), "ACCEPTED");
  assert.equal(formatLiveStatusBadge("preparing"), "PREPARING");

  assert.equal(formatHistoryStatusLabel("ready"), "Ready");
  assert.equal(formatHistoryStatusLabel("served"), "Served");
  assert.equal(formatHistoryStatusLabel("completed"), "Completed");
  assert.equal(formatHistoryStatusLabel("cancelled"), "Cancelled");
});

test("formatElapsedTime formats minutes and hours+minutes past 60m", () => {
  assert.equal(formatElapsedTime(0), "0m");
  assert.equal(formatElapsedTime(37), "37m");
  assert.equal(formatElapsedTime(59), "59m");
  assert.equal(formatElapsedTime(60), "1h 00m");
  assert.equal(formatElapsedTime(848), "14h 08m");
});

test("time helpers & fallback constants match spec", () => {
  const now = new Date("2026-11-29T12:25:00Z").getTime();
  assert.equal(elapsedMinutes("2026-11-29T12:00:00Z", now), 25);
  assert.equal(formatLocalTime12h(null), "—");
  assert.match(formatLocalTime12h("2026-11-29T12:45:00Z"), /AM|PM/i);
  assert.match(formatLocalDateTime12h("2026-11-29T12:45:00Z"), /AM|PM/i);
  assert.equal(CHEF_ITEMS_UNAVAILABLE_TEXT, "Items could not be loaded");
  assert.equal(CHEF_NO_ITEMS_TEXT, "No items recorded");
});

test("findNewlyPlacedOrderIds suppresses sound/toast on initial mount", () => {
  const initialOrders = [
    { id: 1, order_status: "placed" },
    { id: 2, order_status: "preparing" },
  ];
  assert.deepEqual(findNewlyPlacedOrderIds(null, initialOrders), []);

  const knownPlaced = new Set<number>([1]);
  assert.deepEqual(
    findNewlyPlacedOrderIds(knownPlaced, [
      { id: 1, order_status: "accepted" },
      { id: 3, order_status: "placed" },
    ]),
    [3]
  );
});

test("chef files contain zero Supabase write calls or status mutation controls", () => {
  const root = process.cwd();
  const chefFiles = [
    "src/pages/Chef.tsx",
    "src/pages/ChefHistory.tsx",
    "src/pages/ChefTicketCard.tsx",
    "src/services/chefService.ts",
    "src/utils/chefDisplay.ts",
  ];

  for (const relPath of chefFiles) {
    const content = fs.readFileSync(path.join(root, relPath), "utf8");
    assert.equal(
      /\.(insert|update|delete|upsert)\s*\(/i.test(content),
      false,
      `${relPath} must not contain Supabase write calls`
    );
    assert.equal(
      /updateChefOrderStatus/.test(content),
      false,
      `${relPath} must not reference updateChefOrderStatus`
    );
  }

  const historyPage = fs.readFileSync(path.join(root, "src/pages/ChefHistory.tsx"), "utf8");
  assert.equal(
    /ready_previous_status/.test(historyPage),
    false,
    "ChefHistory.tsx must not display ready_previous_status"
  );
});

console.log(`All ${passed} Chef Display tests passed!`);
