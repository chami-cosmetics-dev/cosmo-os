/**
 * Discontinued Items cycles. A line is SKU + cycle number: each time a disabled SKU goes out of
 * stock again it gets a new cycle (a new line); older cycles are history only. Pure, client-safe.
 */

/** Only the SKU's newest cycle: the line shown, counted and acted on as an active item. */
export const LATEST_CYCLE = { isLatestCycle: true } as const;

/**
 * The latest cycle, still open (not closed by the nightly stock check). Only open lines are
 * listed in Shopify Draft, counted in bubbles / reminders / Dashboard segments, or acted on.
 */
export const OPEN_CYCLE = { isLatestCycle: true, closedReason: null } as const;

type CycleLine = {
  sku: string;
  erp1DisabledDate: Date | string | null;
  erp2DisabledDate: Date | string | null;
};

/** SKU key for grouping lines of one SKU (same rule as the rest of Discontinued Items). */
const keyOf = (sku: string) => sku.trim().toUpperCase();

/**
 * Times disabled, per SKU: the number of its cycles in which at least one ERP was disabled.
 * Worked out from the lines, never stored. Keyed by the upper-cased, trimmed SKU.
 */
export function timesDisabledBySku(lines: CycleLine[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of lines) {
    const key = keyOf(line.sku);
    const disabled = line.erp1DisabledDate != null || line.erp2DisabledDate != null;
    out.set(key, (out.get(key) ?? 0) + (disabled ? 1 : 0));
  }
  return out;
}

export function timesDisabledOf(counts: Map<string, number>, sku: string): number {
  return counts.get(keyOf(sku)) ?? 0;
}
