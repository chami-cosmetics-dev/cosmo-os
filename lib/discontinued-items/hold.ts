/**
 * Phase C: one-month wait before a discontinued SKU enters Purchasing Approval. Pure, client-safe.
 *
 * - Stock-out date: the last day the SKU's total stock (ERP 1 + ERP 2, every warehouse) went from
 *   above 0 to 0 or below, from the Stock Ledger (ERP posting dates are Sri Lanka dates).
 * - hold_until = stock-out date + 1 calendar month (09.12.2026 → 09.01.2027; 31.01 → 28/29.02).
 * - A held line (on_hold = yes) is hidden and never counted; the nightly job ends the hold once
 *   hold_until is reached with stock still 0, and cancels it if stock returns.
 */

export const HOLD_EVENTS = {
  started: "HOLD_STARTED",
  cancelled: "HOLD_CANCELLED",
  ended: "HOLD_ENDED",
  restarted: "HOLD_RESTARTED",
} as const;
export type HoldEvent = (typeof HOLD_EVENTS)[keyof typeof HOLD_EVENTS];

export const HOLD_EVENT_LABELS: Record<string, string> = {
  HOLD_STARTED: "Hold started",
  HOLD_CANCELLED: "Hold cancelled (stock returned)",
  HOLD_ENDED: "Hold ended (listed as Waiting)",
  HOLD_RESTARTED: "Hold restarted (out of stock again)",
};

/** One-time check of the existing Waiting lines: done once applied (needs-review SKUs kept). */
export const HOLD_BACKFILL_SETTING_KEY = "hold_backfill";

export type HoldBackfillState = { doneAt: string | null; needsReview: string[] };

export function parseHoldBackfill(value: unknown): HoldBackfillState {
  const v = (value ?? {}) as { doneAt?: unknown; needsReview?: unknown };
  return {
    doneAt: typeof v.doneAt === "string" ? v.doneAt : null,
    needsReview: Array.isArray(v.needsReview) ? v.needsReview.filter((s): s is string => typeof s === "string") : [],
  };
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD + 1 calendar month, clamped to the month's last day. */
export function addCalendarMonth(date: string): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  const year = Number(m[1]);
  const month = Number(m[2]); // 1-12
  const day = Number(m[3]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const d = Math.min(day, lastDay);
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A Sri Lanka calendar date as the instant of its midnight there (how the dates are stored). */
export function colomboMidnight(date: string): Date {
  return new Date(`${date}T00:00:00+05:30`);
}

/** Sri Lanka calendar date (YYYY-MM-DD) of a stored instant. */
export function colomboDateOf(value: Date): string {
  return new Date(value.getTime() + (5 * 60 + 30) * 60 * 1000).toISOString().slice(0, 10);
}

/** hold_until reached (on the Sri Lanka date, so the 1:00 AM run of that day releases it). */
export function isHoldReached(holdUntilDate: string, today: string): boolean {
  return today >= holdUntilDate;
}

/** One Stock Ledger movement (both directions), for the stock-out date. */
export type LedgerMove = {
  postingDate: string;
  postingAt: Date;
  creationAt: Date;
  qty: number;
};

/**
 * The stock-out date: walking back from the current total, the latest movement that took the
 * total from above 0 to 0 or below. Null when there is none (e.g. it never had stock).
 */
export function stockoutDateFrom(moves: LedgerMove[], currentTotal: number): string | null {
  const ordered = [...moves].sort(
    (a, b) => b.postingAt.getTime() - a.postingAt.getTime() || b.creationAt.getTime() - a.creationAt.getTime(),
  );
  let after = currentTotal;
  for (const move of ordered) {
    const before = after - move.qty;
    if (after <= 0 && before > 0) return move.postingDate;
    after = before;
  }
  return null;
}

/** What the nightly job does to one SKU (Phase C). */
export type HoldDecision =
  | "backfillHold"
  | "backfillStay"
  | "backfillReview"
  | "newLine"
  | "newCycle"
  | "startHold"
  | "restartHold"
  | "endHold"
  | "cancelHold";

export const HOLD_DECISION_LABELS: Record<HoldDecision, string> = {
  backfillHold: "Hold (one-time: stock-out less than a month ago)",
  backfillStay: "Stay Waiting (one-time: stock-out a month ago or more)",
  backfillReview: "Needs review (one-time: no stock-out date found)",
  newLine: "New line (first time out of stock)",
  newCycle: "New cycle (previous cycle closed, out of stock again)",
  startHold: "Hold started (out of stock again)",
  restartHold: "Hold restarted (out of stock again after a cancelled hold)",
  endHold: "Hold ended → Waiting",
  cancelHold: "Hold cancelled (stock returned)",
};

/** Decisions that need a stock-out date from the Stock Ledger. */
export const NEEDS_STOCKOUT: ReadonlySet<HoldDecision> = new Set([
  "backfillHold",
  "newLine",
  "newCycle",
  "startHold",
  "restartHold",
]);

export type HoldLineState = {
  onHold: boolean | null;
  holdUntil: Date | null;
  /** Any ERP button clicked on the line (it moved forward). */
  hasClicks: boolean;
  /** Closed already, or closed by tonight's stock check. */
  closed: boolean;
  /** The line's latest hold event. */
  lastHoldEvent: string | null;
};

/**
 * What happens to a SKU tonight, before the stock-out date is known (`backfillHold` means "one-time
 * check": hold / stay / review is settled once the date is read). Null = nothing.
 * `candidate`: Product Priority Discontinue, total stock 0, in an ERP, not on the Excluded SKUs list.
 */
export function holdDecisionOf(input: {
  line: HoldLineState | null;
  candidate: boolean;
  stock: number;
  today: string;
  backfill: HoldBackfillState;
  sku: string;
}): HoldDecision | null {
  const { line, candidate, stock, today, backfill } = input;
  if (!line) return candidate ? "newLine" : null;
  if (line.closed) return candidate ? "newCycle" : null;
  if (line.hasClicks) return null;
  if (line.onHold === true) {
    if (stock > 0) return "cancelHold";
    if (candidate && line.holdUntil && isHoldReached(colomboDateOf(line.holdUntil), today)) return "endHold";
    return null;
  }
  if (!candidate) return null;
  if (line.onHold === false) return line.lastHoldEvent === HOLD_EVENTS.cancelled ? "restartHold" : null;
  // on_hold never set: a line from before Phase C.
  if (!backfill.doneAt) return "backfillHold";
  return backfill.needsReview.includes(input.sku) ? null : "startHold";
}

/**
 * Settles a decision once the stock-out date is read. `stayed` = hold_until already reached, so
 * the line is (or stays) Waiting straight away.
 */
export function settleWithStockout(
  decision: HoldDecision,
  stockoutDate: string | null,
  today: string,
): { decision: HoldDecision; stockoutDate: string | null; holdUntil: string | null; onHold: boolean | null } {
  if (decision === "backfillHold") {
    if (!stockoutDate) return { decision: "backfillReview", stockoutDate: null, holdUntil: null, onHold: null };
    const holdUntil = addCalendarMonth(stockoutDate);
    return isHoldReached(holdUntil, today)
      ? { decision: "backfillStay", stockoutDate, holdUntil, onHold: false }
      : { decision: "backfillHold", stockoutDate, holdUntil, onHold: true };
  }
  // From now on: no stock-out date in the ledger → the day the job first saw it at 0.
  const date = stockoutDate ?? today;
  const holdUntil = addCalendarMonth(date);
  return { decision, stockoutDate: date, holdUntil, onHold: !isHoldReached(holdUntil, today) };
}
