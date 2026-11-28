/**
 * Pure Utility Functions for Waiter History Filters and Addis Ababa Calendar Timebounds
 * Timezone: Africa/Addis_Ababa (UTC+3, no DST)
 */

export interface DateRangeValidation {
  isValid: boolean;
  errorMessage: string | null;
  startUTC: string | null;
  endUTC: string | null;
}

export interface HistoryFilterState {
  waiterName: string | null;
  orderType: "dine_in" | "takeaway" | null;
  orderStatus: "preparing" | "ready" | null;
  datePreset: "all" | "today" | "yesterday" | "last7" | "custom";
  customStartDate: string;
  customEndDate: string;
  search: string;
}

export interface HistoryRpcArgs {
  p_waiter_name: string | null;
  p_order_type: string | null;
  p_order_status: string | null;
  p_start_time: string | null;
  p_end_time: string | null;
  p_search: string | null;
  p_limit: number;
  p_offset: number;
}

/**
 * Derives the calendar date in Africa/Addis_Ababa (YYYY-MM-DD) for any given instant.
 * Explicitly respects the local EAT (UTC+3) calendar day boundaries.
 */
export function getAddisCalendarDate(instant: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(instant);
}

/**
 * Given a calendar date string (YYYY-MM-DD) in Addis Ababa, computes the
 * exact UTC start time (00:00:00+03:00) and end time (24:00:00+03:00 / next midnight, exclusive).
 */
export function getAddisDayBoundsUTC(localDateStr: string): { startUTC: string; endUTC: string } {
  const trimmed = localDateStr.trim();
  const startLocal = new Date(`${trimmed}T00:00:00+03:00`);
  const endLocal = new Date(startLocal.getTime() + 86400000);
  return {
    startUTC: startLocal.toISOString(),
    endUTC: endLocal.toISOString(),
  };
}

/**
 * Computes calendar date strings for standard presets based on current instant in Addis Ababa.
 * Uses UTC-noon shifts on parsed calendar components to guarantee exact calendar day offsets.
 */
export function getAddisPresetDates(now: Date = new Date()): {
  today: string;
  yesterday: string;
  last7Start: string;
} {
  const today = getAddisCalendarDate(now);
  const [y, m, d] = today.split("-").map(Number);
  const noonUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

  const yesterdayUtc = new Date(noonUtc.getTime() - 86400000);
  const yesterday = yesterdayUtc.toISOString().slice(0, 10);

  // Last 7 Days = today and the previous 6 Addis days (start = today minus 6)
  const last7Utc = new Date(noonUtc.getTime() - 6 * 86400000);
  const last7Start = last7Utc.toISOString().slice(0, 10);

  return { today, yesterday, last7Start };
}

/**
 * Resolves UTC start and end bounds for custom date inputs.
 * - If only 'from' is set: start of that Addis day onward (end = null).
 * - If only 'to' is set: up to and including that Addis day (start = null, end = next midnight).
 * - If both are set: validates from <= to. If from > to, returns error and does not compute bounds.
 */
export function resolveCustomDateBounds(
  fromDate?: string | null,
  toDate?: string | null
): DateRangeValidation {
  const trimmedFrom = fromDate?.trim() || "";
  const trimmedTo = toDate?.trim() || "";

  if (!trimmedFrom && !trimmedTo) {
    return { isValid: true, errorMessage: null, startUTC: null, endUTC: null };
  }

  if (trimmedFrom && trimmedTo && trimmedFrom > trimmedTo) {
    return {
      isValid: false,
      errorMessage: "Start date cannot be after end date.",
      startUTC: null,
      endUTC: null,
    };
  }

  let startUTC: string | null = null;
  let endUTC: string | null = null;

  if (trimmedFrom) {
    startUTC = new Date(`${trimmedFrom}T00:00:00+03:00`).toISOString();
  }

  if (trimmedTo) {
    const toStart = new Date(`${trimmedTo}T00:00:00+03:00`);
    const nextMidnight = new Date(toStart.getTime() + 86400000);
    endUTC = nextMidnight.toISOString();
  }

  return {
    isValid: true,
    errorMessage: null,
    startUTC,
    endUTC,
  };
}

/**
 * Builds clean Supabase RPC arguments for get_waiter_order_history_page.
 * Trims strings, converts 'All', 'all', or empty strings to null.
 */
export function buildHistoryRpcArgs(params: {
  waiterName?: string | null;
  orderType?: string | null;
  orderStatus?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  search?: string | null;
  page?: number;
  limit?: number;
}): HistoryRpcArgs {
  const rawName = params.waiterName?.trim() || null;
  const p_waiter_name =
    rawName && rawName.toLowerCase() !== "all" ? rawName : null;

  const rawType = params.orderType?.trim() || null;
  const p_order_type =
    rawType === "dine_in" || rawType === "takeaway" ? rawType : null;

  const rawStatus = params.orderStatus?.trim() || null;
  const p_order_status =
    rawStatus && rawStatus.toLowerCase() !== "all" ? rawStatus : null;

  const rawSearch = params.search?.trim() || null;
  const p_search = rawSearch ? rawSearch : null;

  const page = Math.max(1, params.page || 1);
  const limit = Math.min(50, Math.max(1, params.limit || 20));
  const p_offset = (page - 1) * limit;

  return {
    p_waiter_name,
    p_order_type,
    p_order_status,
    p_start_time: params.startTime?.trim() || null,
    p_end_time: params.endTime?.trim() || null,
    p_search,
    p_limit: limit,
    p_offset,
  };
}

/**
 * Computes total pages given total count and limit.
 */
export function calculateTotalPages(totalCount: number, limit: number): number {
  return Math.max(1, Math.ceil(Math.max(0, totalCount) / Math.max(1, limit)));
}

/**
 * Clamps the requested page between 1 and totalPages.
 */
export function clampPage(page: number, totalCount: number, limit: number): number {
  const totalPages = calculateTotalPages(totalCount, limit);
  return Math.min(Math.max(1, page), totalPages);
}

// ─── Pure UI <select> Value Mapping Helpers ───

/**
 * Maps UI <select> string value to internal OrderStatus filter ('preparing' | 'ready' | null).
 * Sentinel 'all' or empty string maps strictly to null.
 */
export function statusSelectToFilter(selectValue: string): "preparing" | "ready" | null {
  const trimmed = selectValue.trim().toLowerCase();
  if (trimmed === "preparing") return "preparing";
  if (trimmed === "ready") return "ready";
  return null;
}

/**
 * Maps internal OrderStatus filter to UI <select> string value.
 * null or undefined maps strictly to 'all'.
 */
export function statusFilterToSelect(filterValue: "preparing" | "ready" | null | undefined): string {
  if (filterValue === "preparing") return "preparing";
  if (filterValue === "ready") return "ready";
  return "all";
}

/**
 * Maps UI <select> string value to internal OrderType filter ('dine_in' | 'takeaway' | null).
 * Sentinel 'all' or empty string maps strictly to null.
 */
export function typeSelectToFilter(selectValue: string): "dine_in" | "takeaway" | null {
  const trimmed = selectValue.trim().toLowerCase();
  if (trimmed === "dine_in") return "dine_in";
  if (trimmed === "takeaway") return "takeaway";
  return null;
}

/**
 * Maps internal OrderType filter to UI <select> string value.
 * null or undefined maps strictly to 'all'.
 */
export function typeFilterToSelect(filterValue: "dine_in" | "takeaway" | null | undefined): string {
  if (filterValue === "dine_in") return "dine_in";
  if (filterValue === "takeaway") return "takeaway";
  return "all";
}

/**
 * Maps UI <select> string value to internal WaiterName filter (string | null).
 * Sentinel 'all' or empty string maps strictly to null.
 */
export function waiterSelectToFilter(selectValue: string): string | null {
  const trimmed = selectValue.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") return null;
  return trimmed;
}

/**
 * Maps internal WaiterName filter to UI <select> string value.
 * null, undefined, or empty maps strictly to 'all'.
 */
export function waiterFilterToSelect(filterValue: string | null | undefined): string {
  if (!filterValue || filterValue.trim().toLowerCase() === "all") return "all";
  return filterValue.trim();
}
