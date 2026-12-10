/**
 * Phase F: the History tab (same data as "Download history"). Pure, client-safe.
 *
 * - HISTORY_FIELDS / historyValues: the "Item History" columns, shared by the download and the
 *   side panel so the two never drift.
 * - historyStatusOf / checkLabelOf: the table's Status pill and Check column.
 * - buildTimeline: every dated event of one line (one SKU + cycle), oldest first.
 * - erpChangesOf: ERP disable / enable-again changes seen by the nightly check (each saved as its
 *   own dated event, including changes made directly in the ERP).
 */
import type { DiscontinuedItem, DiscontinuedItemPresence, DiscontinuedItemStage } from "@prisma/client";

import { ALREADY_DRAFTED_BY } from "@/lib/discontinued-items/already-drafted";
import { EXCLUDED_SKU_CLOSED_BY } from "@/lib/discontinued-items/excluded-close";
import { HOLD_EVENT_LABELS } from "@/lib/discontinued-items/hold";
import { PRESENT_IN_LABELS, type DiscontinueErp } from "@/lib/discontinued-items/purchasing-approval";

// ── ERP events ───────────────────────────────────────────────────────────────────────────────

/** Saved in the same event table as the hold events; `newValue` holds the ERP ("erp1" / "erp2"). */
export const ERP_EVENTS = {
  disabled: "ERP_DISABLED",
  enabled: "ERP_ENABLED",
} as const;
export type ErpEvent = (typeof ERP_EVENTS)[keyof typeof ERP_EVENTS];
export const ERP_EVENT_TYPES: string[] = Object.values(ERP_EVENTS);

export const ERP_LABELS: Record<DiscontinueErp, string> = { erp1: "ERP 1", erp2: "ERP 2" };

export const ERP_EVENT_LABELS: Record<string, string> = {
  ERP_DISABLED: "Disabled in ERP",
  ERP_ENABLED: "Enabled again in ERP",
};

export const isErpName = (value: string | null | undefined): value is DiscontinueErp =>
  value === "erp1" || value === "erp2";

type ErpStateLine = {
  erp1DisabledDate: Date | null;
  erp1DryRun: boolean;
  erp2DisabledDate: Date | null;
  erp2DryRun: boolean;
  erp1EnabledAgainDate: Date | null;
  erp2EnabledAgainDate: Date | null;
};

/**
 * ERP changes on one latest-cycle line since the last thing known about it. Known state per ERP:
 * its last ERP event, else the cycle's own dates (enabled-again date → enabled; a real, non-test
 * disable click → disabled), else unknown (nothing concluded). `undefined` in `disabledNow` = the
 * SKU is not in that ERP's Item list (nothing concluded).
 */
export function erpChangesOf(
  line: ErpStateLine,
  lastEvent: Partial<Record<DiscontinueErp, ErpEvent>>,
  disabledNow: Record<DiscontinueErp, boolean | undefined>,
): { erp: DiscontinueErp; event: ErpEvent }[] {
  const changes: { erp: DiscontinueErp; event: ErpEvent }[] = [];
  for (const erp of ["erp1", "erp2"] as const) {
    const now = disabledNow[erp];
    if (now === undefined) continue;
    let known: "disabled" | "enabled" | null = null;
    const last = lastEvent[erp];
    if (last) known = last === ERP_EVENTS.disabled ? "disabled" : "enabled";
    else if (erp === "erp1" ? line.erp1EnabledAgainDate : line.erp2EnabledAgainDate) known = "enabled";
    else if (erp === "erp1" ? line.erp1DisabledDate && !line.erp1DryRun : line.erp2DisabledDate && !line.erp2DryRun)
      known = "disabled";
    if (known === "disabled" && now === false) changes.push({ erp, event: ERP_EVENTS.enabled });
    if (known === "enabled" && now === true) changes.push({ erp, event: ERP_EVENTS.disabled });
  }
  return changes;
}

// ── Item History fields (download + side panel) ────────────────────────────────────────────

export type HistoryFieldKind = "text" | "date" | "number" | "percent" | "decimal";
export type HistoryField = { header: string; width: number; kind: HistoryFieldKind };

/** "Item History": one row per line (SKU + cycle), in this order. */
export const HISTORY_FIELDS: HistoryField[] = [
  { header: "SKU", width: 16, kind: "text" },
  { header: "Product title", width: 44, kind: "text" },
  { header: "Priority status", width: 14, kind: "text" },
  { header: "Max sale qty", width: 12, kind: "number" },
  { header: "Impressions", width: 12, kind: "number" },
  { header: "Clicks", width: 9, kind: "number" },
  { header: "CTR", width: 9, kind: "percent" },
  { header: "Avg position", width: 12, kind: "decimal" },
  { header: "Present in", width: 13, kind: "text" },
  { header: "ERP 1 / Website disabled date", width: 20, kind: "date" },
  { header: "ERP 1 / Website disabled by", width: 22, kind: "text" },
  { header: "ERP 2 disabled date", width: 20, kind: "date" },
  { header: "ERP 2 disabled by", width: 22, kind: "text" },
  { header: "Reason for disabling", width: 36, kind: "text" },
  { header: "Redirection link", width: 36, kind: "text" },
  { header: "Draft click date", width: 20, kind: "date" },
  { header: "Draft clicked by", width: 22, kind: "text" },
  { header: "Verification", width: 12, kind: "text" },
  { header: "Done date", width: 20, kind: "date" },
  { header: "Made active again", width: 12, kind: "text" },
  { header: "Active date", width: 20, kind: "date" },
  { header: "Test click", width: 18, kind: "text" },
  { header: "Cycle", width: 8, kind: "number" },
  { header: "Times disabled", width: 10, kind: "number" },
  { header: "Stockout date", width: 20, kind: "date" },
  { header: "Hold until", width: 20, kind: "date" },
  { header: "On hold", width: 9, kind: "text" },
  { header: "Stock arrived date", width: 20, kind: "date" },
  { header: "Stock arrived qty", width: 12, kind: "number" },
  { header: "ROP before", width: 11, kind: "number" },
  { header: "ROP after", width: 11, kind: "number" },
  { header: "Closed reason", width: 28, kind: "text" },
  { header: "ERP 1 enabled again date", width: 20, kind: "date" },
  { header: "ERP 2 enabled again date", width: 20, kind: "date" },
];

const num = (value: { toString(): string } | null) => (value != null ? Number(value) : null);

/** One Item History row, in HISTORY_FIELDS order. Dates stay Date (the caller formats them). */
export function historyValues(item: DiscontinuedItem, timesDisabled: number): Array<string | number | Date | null> {
  const test = [item.erp1DryRun && "ERP 1", item.erp2DryRun && "ERP 2"].filter(Boolean);
  return [
    item.sku,
    item.productTitle,
    item.priorityStatus,
    item.maxSaleQty,
    item.impressions,
    item.clicks,
    num(item.ctr),
    num(item.avgPosition),
    item.presentIn ? PRESENT_IN_LABELS[item.presentIn] : null,
    item.erp1DisabledDate,
    item.erp1DisabledBy,
    item.erp2DisabledDate,
    item.erp2DisabledBy,
    item.disableReason,
    item.redirectionLink,
    item.draftClickedDate,
    item.draftClickedBy,
    item.verification === "PASS" ? "Pass" : item.verification === "FAIL" ? "Fail" : null,
    item.doneDate,
    item.madeActiveAgain ? "Yes" : "No",
    item.activeDate,
    // Test-mode (dry-run) ERP clicks: nothing was disabled in that ERP.
    test.length ? `Yes (${test.join(" & ")})` : null,
    item.cycleNumber,
    timesDisabled,
    item.stockoutDate,
    item.holdUntil,
    item.onHold == null ? null : item.onHold ? "Yes" : "No",
    item.stockArrivedDate,
    num(item.stockArrivedQty),
    num(item.ropBefore),
    num(item.ropAfter),
    item.closedReason,
    item.erp1EnabledAgainDate,
    item.erp2EnabledAgainDate,
  ];
}

// ── The History tab rows (JSON: dates are ISO strings) ──────────────────────────────────────

export type DraftCheckResult = "AWAITING" | "PASS" | "FAIL" | "CHECK_FAILED";

export type HistoryAttempt = {
  clickedAt: string;
  clickedBy: string;
  result: DraftCheckResult;
  shopifyStatus: string | null;
  checkedAt: string | null;
  lastError: string | null;
};

export type HistoryEventRow = {
  at: string;
  event: string;
  oldValue: string | null;
  newValue: string | null;
  note: string | null;
};

/** The line fields the table, status and timeline use. */
export type HistoryLine = {
  id: string;
  sku: string;
  productTitle: string | null;
  cycleNumber: number;
  presentIn: DiscontinuedItemPresence | null;
  stage: DiscontinuedItemStage;
  createdAt: string;
  maxSaleQty: number | null;
  impressions: number | null;
  clicks: number | null;
  timesDisabled: number;
  redirectionLink: string | null;
  erp1DisabledDate: string | null;
  erp1DisabledBy: string | null;
  erp2DisabledDate: string | null;
  erp2DisabledBy: string | null;
  disableReason: string | null;
  draftClickedDate: string | null;
  draftClickedBy: string | null;
  verification: "PASS" | "FAIL" | null;
  doneDate: string | null;
  madeActiveAgain: boolean;
  activeDate: string | null;
  stockoutDate: string | null;
  holdUntil: string | null;
  onHold: boolean | null;
  stockArrivedDate: string | null;
  stockArrivedQty: number | null;
  ropBefore: number | null;
  ropAfter: number | null;
  closedReason: string | null;
  erp1EnabledAgainDate: string | null;
  erp2EnabledAgainDate: string | null;
};

export type HistoryRow = HistoryLine & {
  attempts: HistoryAttempt[];
  events: HistoryEventRow[];
};

export type HistoryData = { rows: HistoryRow[] };

// ── Status pill + Check column ─────────────────────────────────────────────────────────────

export type HistoryTone = "amber" | "violet" | "green" | "sky" | "red" | "grey";

export function historyStatusOf(
  line: Pick<HistoryLine, "stage" | "presentIn" | "draftClickedDate" | "draftClickedBy" | "closedReason" | "onHold">,
): { label: string; tone: HistoryTone } {
  if (line.closedReason) return { label: "Closed: enabled again", tone: "sky" };
  if (line.draftClickedBy === EXCLUDED_SKU_CLOSED_BY) return { label: "Closed: excluded SKU", tone: "grey" };
  if (line.onHold) return { label: "On hold", tone: "grey" };
  if (line.stage === "AWAITING_APPROVAL") return { label: "Waiting", tone: "grey" };
  if (line.stage === "PENDING") return { label: "Pending", tone: "grey" };
  if (line.stage === "DONE") {
    if (line.presentIn === "ERP2_ONLY") return { label: "Not on Website", tone: "grey" };
    return { label: "Completed", tone: "green" };
  }
  return line.draftClickedDate ? { label: "Drafted", tone: "violet" } : { label: "Awaiting Draft", tone: "amber" };
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

/** Pass / Awaiting / Mismatch, or "Pass (2nd try)" when the pass came after earlier Draft attempts. */
export function checkLabelOf(
  line: Pick<HistoryLine, "verification">,
  attempts: Pick<HistoryAttempt, "result">[],
): { label: string; tone: HistoryTone } | null {
  const last = attempts[attempts.length - 1];
  if (!last) {
    // Lines marked drafted without a Draft click (already drafted in Shopify).
    if (line.verification === "PASS") return { label: "Pass", tone: "green" };
    if (line.verification === "FAIL") return { label: "Mismatch", tone: "red" };
    return null;
  }
  if (last.result === "PASS") {
    return { label: attempts.length > 1 ? `Pass (${ordinal(attempts.length)} try)` : "Pass", tone: "green" };
  }
  if (last.result === "FAIL") return { label: "Mismatch", tone: "red" };
  return { label: "Awaiting", tone: "amber" };
}

// ── Timeline ───────────────────────────────────────────────────────────────────────────────

export type TimelineEntry = {
  at: string;
  /** Calendar-date events (stock-out, stock arrived): shown without a time. */
  dateOnly: boolean;
  title: string;
  /** Who did it (a person, or the job that found it). */
  by: string | null;
  detail: string | null;
  /** Redirection link added with the Draft click. */
  link: string | null;
  tone: HistoryTone;
};

const COLOMBO_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
/** Sri Lanka calendar date of an ISO instant (for matching the same change from two sources). */
const dayOf = (iso: string) => new Date(new Date(iso).getTime() + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);

const NIGHTLY = "Nightly ERP check";
const SHOPIFY_CHECK = "Shopify check (5:30 PM)";
const SYSTEM = "System";

/** "ERP 1 / Website" for disabling (ERP 1 drives the website), as in Download history. */
const DISABLE_LABELS: Record<DiscontinueErp, string> = { erp1: "ERP 1 / Website", erp2: "ERP 2" };

function verificationOf(a: HistoryAttempt): { title: string; detail: string | null; tone: HistoryTone } {
  const status = a.shopifyStatus ? a.shopifyStatus.charAt(0) + a.shopifyStatus.slice(1).toLowerCase() : null;
  if (a.result === "PASS") return { title: "Verification: Pass", detail: "Draft in Shopify", tone: "green" };
  if (a.result === "FAIL") {
    return {
      title: "Verification: Mismatch",
      detail: `Still ${status ?? "not Draft"} in Shopify (expected Draft): needs a re-draft`,
      tone: "red",
    };
  }
  return { title: "Verification: could not run", detail: a.lastError ?? "Retried at the next check", tone: "amber" };
}

/**
 * Every dated event of one line, oldest first (same instant: in the order they happen), each with
 * who did it. An ERP change found both in the cycle's own dates and as a saved event is shown once.
 * Test-mode clicks are shown like any click (the History tab does not show the test flag).
 */
export function buildTimeline(row: HistoryLine & { attempts: HistoryAttempt[]; events: HistoryEventRow[] }): TimelineEntry[] {
  const entries: Array<TimelineEntry & { order: number }> = [];
  const add = (
    at: string | null,
    order: number,
    entry: Partial<Omit<TimelineEntry, "at">> & Pick<TimelineEntry, "title" | "tone">,
  ) => {
    if (!at) return;
    entries.push({ at, order, dateOnly: false, by: null, detail: null, link: null, ...entry });
  };

  add(row.createdAt, 0, { title: `Listed in Item Drafting (cycle ${row.cycleNumber})`, by: SYSTEM, tone: "grey" });
  add(row.stockoutDate, 1, {
    title: "Stock-out",
    detail: "Total stock (ERP 1 + ERP 2) reached 0",
    by: NIGHTLY,
    dateOnly: true,
    tone: "grey",
  });

  // ERP disables / enables: the cycle's dates, then saved ERP events not already shown.
  const shown = new Set<string>();
  for (const erp of ["erp1", "erp2"] as const) {
    const disabled = erp === "erp1" ? row.erp1DisabledDate : row.erp2DisabledDate;
    if (disabled) {
      add(disabled, 3, {
        title: `Disabled in ${DISABLE_LABELS[erp]}`,
        by: (erp === "erp1" ? row.erp1DisabledBy : row.erp2DisabledBy) ?? null,
        detail: row.disableReason ? `Reason: ${row.disableReason}` : null,
        tone: "amber",
      });
      shown.add(`${ERP_EVENTS.disabled}:${erp}:${dayOf(disabled)}`);
    }
    const enabled = erp === "erp1" ? row.erp1EnabledAgainDate : row.erp2EnabledAgainDate;
    if (enabled) {
      add(enabled, 6, { title: `Enabled again in ${ERP_LABELS[erp]}`, by: NIGHTLY, tone: "sky" });
      shown.add(`${ERP_EVENTS.enabled}:${erp}:${dayOf(enabled)}`);
    }
  }

  for (const e of row.events) {
    if (e.event === ERP_EVENTS.disabled || e.event === ERP_EVENTS.enabled) {
      const erp = isErpName(e.newValue) ? e.newValue : null;
      const key = `${e.event}:${erp}:${dayOf(e.at)}`;
      if (shown.has(key)) continue;
      shown.add(key);
      const disabled = e.event === ERP_EVENTS.disabled;
      add(e.at, disabled ? 3 : 6, {
        title: disabled
          ? `Disabled in ${erp ? DISABLE_LABELS[erp] : "an ERP"}`
          : `Enabled again in ${erp ? ERP_LABELS[erp] : "an ERP"}`,
        by: NIGHTLY,
        detail: "Changed directly in the ERP",
        tone: disabled ? "amber" : "sky",
      });
      continue;
    }
    // Hold events (the hold history table).
    const change = e.oldValue && e.newValue ? `${e.oldValue} → ${e.newValue}` : e.newValue;
    add(e.at, 2, {
      title: HOLD_EVENT_LABELS[e.event] ?? e.event,
      by: NIGHTLY,
      detail: [change, e.note].filter(Boolean).join(" · ") || null,
      tone: "grey",
    });
  }

  // Draft attempts: every click and its check, so a re-draft shows as its own events.
  const many = row.attempts.length > 1;
  row.attempts.forEach((a, i) => {
    const n = i + 1;
    const latest = n === row.attempts.length;
    if (a.clickedBy === ALREADY_DRAFTED_BY) {
      add(a.clickedAt, 4, { title: "Already drafted in Shopify", by: SYSTEM, tone: "violet" });
    } else {
      add(a.clickedAt, 4, {
        title: n > 1 ? `Re-drafted (${ordinal(n)} try)` : "Draft clicked",
        by: a.clickedBy,
        // The line keeps one redirection link: shown with the click it went in with (the latest).
        link: latest ? row.redirectionLink : null,
        tone: "violet",
      });
    }
    if (a.checkedAt && a.result !== "AWAITING") {
      const v = verificationOf(a);
      add(a.checkedAt, 5, { ...v, title: many ? `${v.title} (${ordinal(n)} try)` : v.title, by: SHOPIFY_CHECK });
    }
  });
  if (row.attempts.length === 0 && row.draftClickedDate) {
    const by = row.draftClickedBy;
    if (by === ALREADY_DRAFTED_BY) {
      add(row.draftClickedDate, 4, { title: "Already drafted in Shopify", by: SYSTEM, tone: "violet" });
    } else if (by === EXCLUDED_SKU_CLOSED_BY) {
      add(row.draftClickedDate, 4, { title: "Closed: Excluded SKU", by: SYSTEM, tone: "grey" });
    } else {
      add(row.draftClickedDate, 4, { title: "Draft clicked", by, link: row.redirectionLink, tone: "violet" });
    }
  }

  add(row.doneDate, 7, {
    title: row.presentIn === "ERP2_ONLY" ? "Done (not on website)" : "Completed",
    by: row.attempts.length > 0 ? SHOPIFY_CHECK : SYSTEM,
    tone: "green",
  });
  if (row.madeActiveAgain) add(row.activeDate, 8, { title: "Active again in Shopify", by: "Weekly Shopify check", tone: "red" });

  if (row.stockArrivedDate) {
    const rop = row.ropAfter != null && row.ropAfter !== row.ropBefore ? `ROP ${row.ropBefore ?? "-"} → ${row.ropAfter}` : null;
    add(row.stockArrivedDate, 7, {
      title: "Stock arrived",
      by: NIGHTLY,
      detail: [row.stockArrivedQty != null ? `Qty ${row.stockArrivedQty}` : null, rop].filter(Boolean).join(" · ") || null,
      dateOnly: true,
      tone: "sky",
    });
  }

  if (row.closedReason) {
    // No closed date is stored: closed with (or right after) its last enable / stock event.
    const candidates = [row.erp1EnabledAgainDate, row.erp2EnabledAgainDate, row.stockArrivedDate].filter(
      (d): d is string => d != null,
    );
    const at = candidates.sort().at(-1) ?? entries.map((e) => e.at).sort().at(-1) ?? row.createdAt;
    add(at, 9, { title: `Closed: ${row.closedReason}`, by: NIGHTLY, tone: "sky" });
  }

  return entries
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order))
    .map((e) => ({ at: e.at, dateOnly: e.dateOnly, title: e.title, by: e.by, detail: e.detail, link: e.link, tone: e.tone }));
}

// ── Search ─────────────────────────────────────────────────────────────────────────────────

/** Rows whose SKU or item name contains the text; a matching SKU keeps all its cycles. */
export function searchHistory<T extends Pick<HistoryLine, "sku" | "productTitle">>(rows: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  const skus = new Set(
    rows
      .filter((r) => r.sku.toLowerCase().includes(q) || (r.productTitle ?? "").toLowerCase().includes(q))
      .map((r) => r.sku.toLowerCase()),
  );
  return rows.filter((r) => skus.has(r.sku.toLowerCase()));
}
