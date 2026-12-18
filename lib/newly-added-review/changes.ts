/**
 * The follow-up's "what changed since the first mail". Pure, client-safe; loading is in
 * lib/newly-added-review/changes.server.ts.
 */
import { durationMonths, monthLabel, NEEDS_CHECK_MIN_MONTHS } from "@/lib/newly-added-review/calc";
import { STOCK_HEALTH_STATUSES, type StockHealthStatus } from "@/lib/stock-health/config";

/** An item of the first mail that is no longer in the website catalog (archived / SKU removed). */
export const NO_LONGER_LISTED = "Archived / removed";
export type ChangedTo = Exclude<StockHealthStatus, "Newly Added"> | typeof NO_LONGER_LISTED;

export type NewlyAddedChange = { sku: string; productTitle: string | null; now: ChangedTo };

export type NewlyAddedChanges = {
  /** "YYYY-MM-DD" (Asia/Colombo) the first mail went out. */
  firstMailDate: string;
  /** Items Newly Added in the first mail that are not any more; by new priority, then SKU. */
  items: NewlyAddedChange[];
};

const ORDER: readonly string[] = [...STOCK_HEALTH_STATUSES, NO_LONGER_LISTED];

/** How a new priority is written ("Blank" = the ERP priority was cleared). */
export function changedToLabel(now: ChangedTo): string {
  return now === "Blank" ? "No priority" : now;
}

/** "2026-12-01" → "1 December 2026". */
export function dayLabel(ymd: string): string {
  return `${Number(ymd.slice(8, 10))} ${monthLabel(ymd.slice(0, 7))}`;
}

/**
 * `before`: the first mail's Newly Added items. `statusNow`: each one's status today, null when
 * it is no longer listed, undefined to leave it out (unknown).
 */
export function compareNewlyAdded(
  before: Array<{ sku: string; productTitle: string | null }>,
  statusNow: (sku: string) => StockHealthStatus | null | undefined,
): NewlyAddedChange[] {
  const items: NewlyAddedChange[] = [];
  for (const item of before) {
    const status = statusNow(item.sku);
    if (status === undefined || status === "Newly Added") continue;
    items.push({ ...item, now: status ?? NO_LONGER_LISTED });
  }
  return items.sort((a, b) => ORDER.indexOf(a.now) - ORDER.indexOf(b.now) || a.sku.localeCompare(b.sku));
}

/** Items per new priority, in list order. */
export function countByNewPriority(items: NewlyAddedChange[]): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const { now } of items) counts.set(changedToLabel(now), (counts.get(changedToLabel(now)) ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count }));
}

/**
 * Keeps only the changes to items the first mail actually asked a decision on (its Sheet 1:
 * created M-4 or earlier, `mailMonth` being the month of that mail). Items Newly Added more
 * recently were only listed for information, so their changes are not follow-up material.
 * `createdDates`: each item's created date; an item without one was never in Sheet 1.
 */
export function keepFirstMailDecisionItems(
  changes: NewlyAddedChanges | null,
  createdDates: ReadonlyMap<string, string | null>,
  mailMonth: string,
): NewlyAddedChanges | null {
  if (!changes) return null;
  return {
    ...changes,
    items: changes.items.filter((item) => {
      const created = createdDates.get(item.sku);
      return !!created && durationMonths(created, mailMonth) >= NEEDS_CHECK_MIN_MONTHS;
    }),
  };
}
