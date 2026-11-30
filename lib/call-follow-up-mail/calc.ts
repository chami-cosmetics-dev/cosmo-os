/**
 * Call Follow-up Mail — pure rules (no DB). See lib/call-follow-up-mail/send.ts for loading.
 *
 * - Customer set: contacts whose Last purchased date is in the selected month.
 * - Call window: 1st day of the month AFTER the selected month → today (Asia/Colombo).
 *   Window starting after today → every customer is N/A.
 * - Status: Last Contacted inside the window → Current status (unknown values → N/A);
 *   otherwise N/A (not called).
 * - Each phone number counts once per merchant.
 */

import {
  CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER,
  CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED,
  CALL_FOLLOW_UP_EXCEL_STATUSES,
  CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY,
  CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY,
  CALL_FOLLOW_UP_STATUS_ORDER,
  CALL_FOLLOW_UP_SUMMARY_ROW_ERROR_NUMBER,
  CALL_FOLLOW_UP_SUMMARY_ROW_NOT_ALLOCATED,
  type CallFollowUpStatus,
} from "@/lib/call-follow-up-mail/constants";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function colomboDayStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000+05:30`);
}

export function colomboDayEnd(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999+05:30`);
}

export function isValidYmd(value: string | null | undefined): value is string {
  if (!value || !YMD_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function isValidMonth(value: string | null | undefined): value is string {
  return Boolean(value && MONTH_RE.test(value));
}

/** "2026-07" → "July 2026". */
export function formatPurchaseMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTH_NAMES[m - 1] ?? month} ${y}`;
}

function lastDayOfMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** Selected month's first and last day (YYYY-MM-DD). */
export function purchaseMonthBounds(month: string): { fromYmd: string; toYmd: string } {
  const [y, m] = month.split("-").map(Number);
  const mm = String(m).padStart(2, "0");
  return {
    fromYmd: `${y}-${mm}-01`,
    toYmd: `${y}-${mm}-${String(lastDayOfMonth(y, m)).padStart(2, "0")}`,
  };
}

export type CallWindow = {
  /** 1st day of the month after the selected month. */
  fromYmd: string;
  /** Today (Asia/Colombo). */
  toYmd: string;
  /** True when the window starts after today: every customer is N/A. */
  empty: boolean;
};

export function callWindowFor(purchaseMonth: string, todayYmd: string): CallWindow {
  const [y, m] = purchaseMonth.split("-").map(Number);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const fromYmd = `${nextY}-${String(nextM).padStart(2, "0")}-01`;
  return { fromYmd, toYmd: todayYmd, empty: fromYmd > todayYmd };
}

const STATUS_BY_LOWER = new Map<string, CallFollowUpStatus>(
  CALL_FOLLOW_UP_STATUS_ORDER.map((status) => [status.toLowerCase(), status])
);

/** Customer Insight "Current status" → mail status. Anything not in the two lists → N/A. */
export function normalizeCallFollowUpStatus(raw: string | null | undefined): CallFollowUpStatus {
  const key = (raw ?? "").trim().toLowerCase();
  return STATUS_BY_LOWER.get(key) ?? "N/A";
}

export function resolveCallFollowUpStatus(input: {
  currentStatus: string | null | undefined;
  lastContactedAt: Date | string | null | undefined;
  window: CallWindow;
}): CallFollowUpStatus {
  if (input.window.empty || !input.lastContactedAt) return "N/A";
  const at =
    input.lastContactedAt instanceof Date
      ? input.lastContactedAt
      : new Date(input.lastContactedAt);
  if (Number.isNaN(at.getTime())) return "N/A";
  if (at.getTime() < colomboDayStart(input.window.fromYmd).getTime()) return "N/A";
  if (at.getTime() > colomboDayEnd(input.window.toYmd).getTime()) return "N/A";
  return normalizeCallFollowUpStatus(input.currentStatus);
}

export type CallFollowUpPhoneRow = {
  /** Canonical phone (dedupe key). */
  phoneKey: string;
  /** Phone as shown in Customer Insight. */
  phone: string;
  status: CallFollowUpStatus;
  lastContactedAt: Date | null;
  /** Fixed-email mail only: ERROR NUMBER / Not Allocated / the unlisted merchant name. */
  category?: string;
};

/** One row per phone number. Same number twice → the one with the newest Last Contacted. */
export function dedupeByPhone(rows: CallFollowUpPhoneRow[]): CallFollowUpPhoneRow[] {
  const byKey = new Map<string, CallFollowUpPhoneRow>();
  for (const row of rows) {
    const existing = byKey.get(row.phoneKey);
    if (!existing) {
      byKey.set(row.phoneKey, row);
      continue;
    }
    const a = existing.lastContactedAt?.getTime() ?? -Infinity;
    const b = row.lastContactedAt?.getTime() ?? -Infinity;
    if (b > a) byKey.set(row.phoneKey, row);
  }
  return [...byKey.values()];
}

export type CallFollowUpSummary = {
  /** "status": merchant mail (Call Status rows). "category": fixed-email mail (why it is there). */
  kind: "status" | "category";
  counts: Array<{ status: string; count: number }>;
  grandTotal: number;
  /** Excel rows. Merchant mail: N/A, Not Responding, Busy. Fixed mail: every number + category. */
  followUpRows: Array<{ phone: string; status: string }>;
};

export function buildCallFollowUpSummary(rows: CallFollowUpPhoneRow[]): CallFollowUpSummary {
  const unique = dedupeByPhone(rows);
  const countBy = new Map<CallFollowUpStatus, number>();
  for (const row of unique) countBy.set(row.status, (countBy.get(row.status) ?? 0) + 1);

  const excelOrder = new Map(CALL_FOLLOW_UP_EXCEL_STATUSES.map((s, i) => [s, i]));
  const followUpRows = unique
    .filter((row) => excelOrder.has(row.status))
    .sort(
      (a, b) =>
        (excelOrder.get(a.status) ?? 0) - (excelOrder.get(b.status) ?? 0) ||
        a.phone.localeCompare(b.phone)
    )
    .map((row) => ({ phone: row.phone, status: row.status }));

  return {
    kind: "status",
    counts: CALL_FOLLOW_UP_STATUS_ORDER.map((status) => ({
      status,
      count: countBy.get(status) ?? 0,
    })),
    grandTotal: unique.length,
    followUpRows,
  };
}

/**
 * Fixed-email mail: no call status — a breakdown of why each number is here
 * (ERROR NUMBER, Not Allocated, then each unlisted merchant A–Z). Every number goes in the Excel.
 */
export function buildFixedCategorySummary(rows: CallFollowUpPhoneRow[]): CallFollowUpSummary {
  const unique = dedupeByPhone(rows);
  const categoryOf = (row: CallFollowUpPhoneRow) => row.category || CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED;
  const countBy = new Map<string, number>();
  for (const row of unique) {
    const category = categoryOf(row);
    countBy.set(category, (countBy.get(category) ?? 0) + 1);
  }
  const fixedOrder = [CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER, CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED];
  const others = [...countBy.keys()]
    .filter((c) => !fixedOrder.includes(c))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const order = [...fixedOrder, ...others];
  const rank = new Map(order.map((c, i) => [c, i]));

  return {
    kind: "category",
    counts: order.map((status) => ({ status, count: countBy.get(status) ?? 0 })),
    grandTotal: unique.length,
    followUpRows: unique
      .map((row) => ({ phone: row.phone, status: categoryOf(row) }))
      .sort(
        (a, b) => (rank.get(a.status) ?? 0) - (rank.get(b.status) ?? 0) || a.phone.localeCompare(b.phone)
      ),
  };
}

export type CallFollowUpOverviewRow = {
  /** Merchant key, or CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY / CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY. */
  key: string;
  name: string;
  /** Status order: Interested … N/A. */
  counts: CallFollowUpSummary["counts"];
  grandTotal: number;
};

export type CallFollowUpOverview = {
  online: CallFollowUpOverviewRow[];
  shop: CallFollowUpOverviewRow[];
  /** ERROR NUMBER, then Not allocated (everything else in the fixed-email mail). */
  notAllocated: CallFollowUpOverviewRow[];
};

function overviewRow(key: string, name: string, rows: CallFollowUpPhoneRow[]): CallFollowUpOverviewRow {
  const summary = buildCallFollowUpSummary(rows);
  return { key, name, counts: summary.counts, grandTotal: summary.grandTotal };
}

/**
 * Summary mail: one row per listed merchant (zeros when no customers) + the fixed-email bucket
 * split into ERROR NUMBER / Not allocated. Same rows and dedupe as the merchant and fixed mails,
 * so every number matches them.
 */
export function buildCallFollowUpOverview(input: {
  merchants: Array<{ key: string; name: string; group: "online" | "shop"; rows: CallFollowUpPhoneRow[] }>;
  fixedRows: CallFollowUpPhoneRow[];
}): CallFollowUpOverview {
  const fixed = dedupeByPhone(input.fixedRows);
  const isErrorNumber = (row: CallFollowUpPhoneRow) => row.category === CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER;
  return {
    online: input.merchants.filter((m) => m.group === "online").map((m) => overviewRow(m.key, m.name, m.rows)),
    shop: input.merchants.filter((m) => m.group === "shop").map((m) => overviewRow(m.key, m.name, m.rows)),
    notAllocated: [
      overviewRow(
        CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY,
        CALL_FOLLOW_UP_SUMMARY_ROW_ERROR_NUMBER,
        fixed.filter(isErrorNumber)
      ),
      overviewRow(
        CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY,
        CALL_FOLLOW_UP_SUMMARY_ROW_NOT_ALLOCATED,
        fixed.filter((row) => !isErrorNumber(row))
      ),
    ],
  };
}

/** Status counts + Grand Total of one mail (saved with the run for the follow-up comparison). */
export type CallFollowUpCountRow = { counts: CallFollowUpSummary["counts"]; grandTotal: number };

export function emptyCountRow(): CallFollowUpCountRow {
  return { counts: CALL_FOLLOW_UP_STATUS_ORDER.map((status) => ({ status, count: 0 })), grandTotal: 0 };
}

/** Sum rows status by status (fixed-email mail = ERROR NUMBER + Not allocated). */
export function sumCountRows(rows: Array<CallFollowUpCountRow | undefined>): CallFollowUpCountRow {
  const out = emptyCountRow();
  for (const row of rows) {
    if (!row) continue;
    out.grandTotal += row.grandTotal;
    for (const c of out.counts) c.count += row.counts.find((x) => x.status === c.status)?.count ?? 0;
  }
  return out;
}

/** Every overview row by key (merchants + the two NOT ALLOCATED rows). */
export function overviewRowsByKey(overview: CallFollowUpOverview): Record<string, CallFollowUpCountRow> {
  const out: Record<string, CallFollowUpCountRow> = {};
  for (const row of [...overview.online, ...overview.shop, ...overview.notAllocated]) {
    out[row.key] = { counts: row.counts, grandTotal: row.grandTotal };
  }
  return out;
}

/** Follow-up date of a run: N days after its earliest successful send (null: nothing sent yet). */
export function callFollowUpFollowUpDate(run: { firstSentDate: string | null; followUpDays: number }): string | null {
  return run.firstSentDate ? addDaysYmd(run.firstSentDate, run.followUpDays) : null;
}

/** Due: checkbox was ticked for the run, a mail of it went through, and its date (+ send time) arrived. */
export function isCallFollowUpFollowUpDue(
  run: {
    followUpEnabled: boolean;
    firstSentDate: string | null;
    followUpDays: number;
    followUpDoneAt: Date | null;
    sendTime: string;
  },
  todayYmd: string,
  timeHm: string
): boolean {
  if (!run.followUpEnabled || run.followUpDoneAt) return false;
  const due = callFollowUpFollowUpDate(run);
  if (!due) return false;
  return todayYmd > due || (todayYmd === due && timeHm >= run.sendTime);
}

/** YYYY-MM-DD + n days. */
export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Excel file name: "[merchant] - [sending date].xlsx", safe for mail clients / Windows. */
export function callFollowUpExcelFileName(merchantName: string, sendingDate: string): string {
  const safe = merchantName.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "Merchant";
  return `${safe} - ${sendingDate}.xlsx`;
}
