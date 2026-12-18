/**
 * Nightly ERP stock check (Phase B), pure part: which latest-cycle lines were found enabled again
 * in an ERP, what happens to each, and which incoming stock entry counts as "stock arrived".
 * Client-safe (no server imports).
 *
 * Rules (from the spec):
 * - Only lines disabled for real in ≥1 ERP (a test / dry-run click never touched the ERP).
 * - An ERP that disabled the item and now shows it enabled → that ERP's enabled-again date.
 * - Enabled again → the cycle closes ("Enabled again in ERP"), except Awaiting Check (Draft
 *   clicked, Shopify check not done yet): it waits for the 5:30 PM check, then closes.
 * - For 30 days after the first enabled-again date, the first incoming stock entry (any ERP) is
 *   recorded: date, qty, and the ROP if it changed; the reason becomes "(stock arrived)".
 */

import type { DiscontinuedItemStage } from "@prisma/client";

import { HOLD_DAYS, type HoldDecision } from "@/lib/discontinued-items/hold";
import type { DiscontinueErp } from "@/lib/discontinued-items/purchasing-approval";

export const STOCK_CHECK_REPORT_KEY = "stock_check_report";

export const CLOSED_ENABLED_AGAIN = "Enabled again in ERP";
export const CLOSED_ENABLED_AGAIN_STOCK = "Enabled again in ERP (stock arrived)";

/** Days after the (first) enabled-again date during which incoming stock is looked for. */
export const STOCK_LOOKUP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** One saved line, as the check needs it. */
export type StockCheckLine = {
  sku: string;
  stage: DiscontinuedItemStage;
  draftClickedDate: Date | null;
  erp1DisabledDate: Date | null;
  erp1DryRun: boolean;
  erp2DisabledDate: Date | null;
  erp2DryRun: boolean;
  erp1EnabledAgainDate: Date | null;
  erp2EnabledAgainDate: Date | null;
  closedReason: string | null;
  stockArrivedDate: Date | null;
};

/** The ERPs this line really disabled (test clicks left out). */
export function reallyDisabledErps(line: StockCheckLine): DiscontinueErp[] {
  const erps: DiscontinueErp[] = [];
  if (line.erp1DisabledDate && !line.erp1DryRun) erps.push("erp1");
  if (line.erp2DisabledDate && !line.erp2DryRun) erps.push("erp2");
  return erps;
}

const enabledDateOf = (line: StockCheckLine, erp: DiscontinueErp) =>
  erp === "erp1" ? line.erp1EnabledAgainDate : line.erp2EnabledAgainDate;

/**
 * ERPs newly found enabled again: the line disabled it there, no date is recorded yet, and the
 * ERP's Item now shows Disabled unticked. `undefined` = the SKU is not in that ERP's Item list
 * (nothing is concluded).
 */
export function newlyEnabledErps(
  line: StockCheckLine,
  disabledNow: { erp1: boolean | undefined; erp2: boolean | undefined },
): DiscontinueErp[] {
  return reallyDisabledErps(line).filter((erp) => !enabledDateOf(line, erp) && disabledNow[erp] === false);
}

/** The earliest recorded enabled-again date (null = never found enabled again). */
export function firstEnabledAgainDate(
  line: Pick<StockCheckLine, "erp1EnabledAgainDate" | "erp2EnabledAgainDate">,
): Date | null {
  const dates = [line.erp1EnabledAgainDate, line.erp2EnabledAgainDate].filter((d): d is Date => d != null);
  if (dates.length === 0) return null;
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}

/** Awaiting Check: Draft clicked, the Shopify check has not settled it yet. */
export function isAwaitingCheck(line: Pick<StockCheckLine, "stage" | "draftClickedDate">): boolean {
  return line.stage === "SHOPIFY_DRAFT" && line.draftClickedDate != null;
}

/** Still looking for incoming stock: enabled again, none found, within the 30 days. */
export function isInStockWindow(
  line: Pick<StockCheckLine, "erp1EnabledAgainDate" | "erp2EnabledAgainDate" | "stockArrivedDate">,
  now: Date,
): boolean {
  const first = firstEnabledAgainDate(line);
  if (!first || line.stockArrivedDate) return false;
  return now.getTime() - first.getTime() <= STOCK_LOOKUP_DAYS * DAY_MS;
}

/** The closed reason for a line that is (or is being) closed. */
export function closedReasonFor(stockArrived: boolean): string {
  return stockArrived ? CLOSED_ENABLED_AGAIN_STOCK : CLOSED_ENABLED_AGAIN;
}

/** A positive (incoming) Stock Ledger Entry. `postingDate` is the ERP's date (YYYY-MM-DD). */
export type IncomingStockEntry = {
  sku: string;
  erp: DiscontinueErp;
  postingDate: string;
  /** posting_date + posting_time, for ordering only. */
  postingAt: Date;
  creationAt: Date;
  qty: number;
  voucherType: string;
  voucherNo: string;
  warehouse: string;
};

/** Sri Lanka calendar date (YYYY-MM-DD) of an instant — the date the ERPs post in. */
export function colomboDate(value: Date): string {
  return new Date(value.getTime() + (5 * 60 + 30) * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The first incoming entry on or after `fromDate` (Sri Lanka date of the first enabled-again
 * date) — ordered by posting date / time, then creation. Its own qty is the "stock arrived qty".
 */
export function firstIncomingEntry(
  entries: IncomingStockEntry[],
  fromDate: string,
): IncomingStockEntry | null {
  let first: IncomingStockEntry | null = null;
  for (const entry of entries) {
    if (entry.qty <= 0 || entry.postingDate < fromDate) continue;
    if (
      !first ||
      entry.postingAt.getTime() < first.postingAt.getTime() ||
      (entry.postingAt.getTime() === first.postingAt.getTime() &&
        entry.creationAt.getTime() < first.creationAt.getTime())
    ) {
      first = entry;
    }
  }
  return first;
}

/** ROP after: saved only when a ROP before exists and the current ROP differs from it. */
export function ropAfterFor(ropBefore: number | null, ropNow: number | null): number | null {
  if (ropBefore == null || ropNow == null) return null;
  return Math.abs(ropNow - ropBefore) > 1e-9 ? ropNow : null;
}

/** What the check does (or, with the switch off, would do) to one line. */
export type StockCheckAction =
  | "close"
  | "waitForCheck"
  | "recordEnabledAgain"
  | "recordStock"
  | "recordStockAndUpgrade";

export const STOCK_CHECK_ACTION_LABELS: Record<StockCheckAction, string> = {
  close: "Close cycle (enabled again in ERP)",
  waitForCheck: "Record date; close after the 5:30 PM Shopify check",
  recordEnabledAgain: "Record the other ERP's enabled-again date (already closed)",
  recordStock: "Record stock arrived",
  recordStockAndUpgrade: "Record stock arrived; reason → (stock arrived)",
};

export type StockCheckReportRow = {
  sku: string;
  productTitle: string | null;
  cycleNumber: number;
  /** Status label at the time of the check (e.g. "Pending", "Awaiting Check"). */
  status: string;
  action: StockCheckAction;
  /** ERPs found enabled again in this run. */
  enabledAgainIn: DiscontinueErp[];
  currentStock: number | null;
  ropBefore: number | null;
  ropNow: number | null;
  stockArrivedDate: string | null;
  stockArrivedQty: number | null;
  stockVoucher: string | null;
};

export type StockCheckReport = {
  ranAt: string;
  /** True = nothing was changed (a preview run), the rows are what would happen. */
  dryRun: boolean;
  /** False = the last run could not read an ERP (nothing changed); the rows are from the last good run. */
  ok: boolean;
  error: string | null;
  /** When the last failed run happened (null after a good run). */
  failedAt: string | null;
  /** Latest-cycle lines disabled for real in ≥1 ERP that were checked. */
  checked: number;
  rows: StockCheckReportRow[];
  /** Applied runs: lines closed by this run (incl. ones settled by the Shopify check). */
  closed: number;
  /** Phase C (4-day wait), after the stock check. Missing on reports from before Phase C. */
  holdRows?: HoldReportRow[];
  /** The hold length (days) this run used; a deploy that changes it makes the catch-up run once straight away. */
  holdDays?: number;
  /** Closed lines with priority Discontinue and stock 0 but no stock-out since enabled again (no new cycle). */
  closedNoNewStockout?: number;
  /** Phase F: ERP disable / enable-again changes seen on latest-cycle lines (each saved as an event). */
  erpChanges?: ErpChangeRow[];
};

/** One ERP change seen by the nightly check (including changes made directly in the ERP). */
export type ErpChangeRow = {
  sku: string;
  productTitle: string | null;
  cycleNumber: number;
  erp: DiscontinueErp;
  event: "ERP_DISABLED" | "ERP_ENABLED";
};

/** One Phase C decision in the report. Dates are Sri Lanka dates (YYYY-MM-DD). */
export type HoldReportRow = {
  sku: string;
  productTitle: string | null;
  /** The line's cycle (for a new cycle: the new number). */
  cycleNumber: number;
  decision: HoldDecision;
  stockoutDate: string | null;
  holdUntil: string | null;
  currentStock: number;
  note: string | null;
};

/** Status shown in the report, from the saved line. */
export function stockCheckStatusOf(
  line: Pick<StockCheckLine, "stage" | "draftClickedDate" | "closedReason"> & {
    presentIn: string | null;
    verification: string | null;
    draftClickedBy: string | null;
  },
  labels: { alreadyDraftedBy: string; excludedBy: string },
): string {
  if (line.closedReason) return `Closed · ${line.closedReason}`;
  if (line.stage === "PENDING") return "Pending";
  if (line.stage === "AWAITING_APPROVAL") return "Awaiting approval";
  if (line.stage === "DONE") {
    if (line.presentIn === "ERP2_ONLY") return "Not on website (ERP 2 only)";
    if (line.draftClickedBy === labels.alreadyDraftedBy) return "Already drafted in Shopify";
    if (line.draftClickedBy === labels.excludedBy) return "Closed · Excluded SKU";
    return "Completed";
  }
  if (line.draftClickedDate) return "Awaiting Check";
  return line.verification === "FAIL" ? "Mismatch" : "Awaiting Draft";
}

/** Same set of planned changes as last time (the dry-run alert is sent only when it changes). */
export function reportSignature(rows: StockCheckReportRow[], holdRows: HoldReportRow[] = []): string {
  return [
    ...rows.map((r) => `${r.sku}#${r.cycleNumber}:${r.action}:${r.enabledAgainIn.join("+")}:${r.stockArrivedDate ?? ""}`),
    ...holdRows.map((r) => `H:${r.sku}#${r.cycleNumber}:${r.decision}:${r.stockoutDate ?? ""}`),
  ]
    .sort()
    .join("|");
}

/**
 * Catch-up run (every 10 minutes, normally does nothing): the check runs straight away instead of
 * waiting for 1:00 AM when it has never run (the first run after the deploy) or its last saved run
 * was only a preview, or when the last applied run used another hold length (a deploy that changes
 * HOLD_DAYS applies it at once: lines whose new hold-until date has passed move to Waiting within
 * minutes of the deploy). A failed run is not retried here: nothing was changed, and the 1:00 AM
 * run tries again.
 */
export function isCatchUpDue(
  last: Pick<StockCheckReport, "dryRun" | "ok" | "holdDays"> | null,
): "firstRun" | "notApplied" | "holdPeriodChanged" | null {
  if (!last) return "firstRun";
  if (last.ok && last.dryRun) return "notApplied";
  if (last.ok && !last.dryRun && last.holdDays !== HOLD_DAYS) return "holdPeriodChanged";
  return null;
}
