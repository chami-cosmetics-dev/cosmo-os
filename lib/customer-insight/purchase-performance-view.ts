/**
 * Client-safe view helpers for the "Merchant Allocation - Purchase Performance"
 * table. The panel applies these to rows it already loaded, and the CSV export
 * route applies the same helpers so the download matches what is on screen.
 * Keep this file free of server-only imports (Prisma etc.).
 */

export const PURCHASE_PERFORMANCE_SORTS = [
  "default",
  "by-merchant-pct",
  "other-channels-pct",
  "purchase-total",
  "purchase-rate",
] as const;

export type PurchasePerformanceSort = (typeof PURCHASE_PERFORMANCE_SORTS)[number];

export const PURCHASE_PERFORMANCE_SORT_LABELS: Record<PurchasePerformanceSort, string> = {
  default: "Default",
  "by-merchant-pct": "Highest By Merchant %",
  "other-channels-pct": "Highest Other Channels %",
  "purchase-total": "Highest Purchase Total",
  "purchase-rate": "Highest Purchase Rate",
};

export type PurchasePerformanceViewRow = {
  merchantValue: string;
  merchantLabel: string;
  allocation: { total: number };
  purchaseCount: { total: number };
  purchaseChannel?: { byMerchantPercent: number; byOtherPercent: number };
};

export type PurchasePerformanceView = {
  /** Allocated merchant filter value; empty = all merchants. */
  assignedMerchant?: string;
  sortBy?: PurchasePerformanceSort;
  minPurchases?: number;
};

export function parsePurchasePerformanceSort(
  value: string | null | undefined
): PurchasePerformanceSort {
  return (PURCHASE_PERFORMANCE_SORTS as readonly string[]).includes(value ?? "")
    ? (value as PurchasePerformanceSort)
    : "default";
}

/** Non-negative whole number; anything invalid or empty becomes 0. */
export function parseMinPurchases(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/** Purchase Count Total ÷ Allocation Total (0 when nothing is allocated). */
export function purchaseRate(row: PurchasePerformanceViewRow): number {
  return row.allocation.total > 0 ? row.purchaseCount.total / row.allocation.total : 0;
}

/**
 * Primary sort value, or null for rows that show "—" in a % column (zero
 * purchases). Null always sorts to the bottom.
 */
function primaryValue(
  row: PurchasePerformanceViewRow,
  sortBy: Exclude<PurchasePerformanceSort, "default">
): number | null {
  switch (sortBy) {
    case "by-merchant-pct":
      return row.purchaseCount.total > 0 ? row.purchaseChannel?.byMerchantPercent ?? 0 : null;
    case "other-channels-pct":
      return row.purchaseCount.total > 0 ? row.purchaseChannel?.byOtherPercent ?? 0 : null;
    case "purchase-total":
      return row.purchaseCount.total;
    case "purchase-rate":
      return purchaseRate(row);
  }
}

/**
 * Applies the Allocated merchant filter, Min. purchases filter and Sort by
 * (always highest first). "default" keeps the loaded order (Allocation Total,
 * highest first). Ties: higher Purchase Count Total, then higher Allocation Total.
 */
export function applyPurchasePerformanceView<T extends PurchasePerformanceViewRow>(
  rows: readonly T[],
  view: PurchasePerformanceView
): T[] {
  const pick = (view.assignedMerchant ?? "").trim();
  const minPurchases = parseMinPurchases(view.minPurchases);
  const sortBy = view.sortBy ?? "default";

  const filtered = rows.filter(
    (row) =>
      (!pick || row.merchantValue === pick) && row.purchaseCount.total >= minPurchases
  );
  if (sortBy === "default") return filtered;

  return filtered.sort((a, b) => {
    const av = primaryValue(a, sortBy);
    const bv = primaryValue(b, sortBy);
    if (av === null || bv === null) {
      if (av !== bv) return av === null ? 1 : -1;
    } else if (bv !== av) {
      return bv - av;
    }
    if (b.purchaseCount.total !== a.purchaseCount.total) {
      return b.purchaseCount.total - a.purchaseCount.total;
    }
    return b.allocation.total - a.allocation.total;
  });
}
