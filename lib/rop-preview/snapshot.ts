import { rowKey, type Result } from "./calculate";

/** Included proposals without outstanding decisions, with positive quantities first. */
export function calculatedRops(
  included: Result[],
  pending: (row: Result) => boolean | undefined,
) {
  return included
    .filter((row) => row.final !== null && !pending(row))
    .sort((a, b) => Number((b.final ?? 0) > 0) - Number((a.final ?? 0) > 0));
}

export function reviewReasons(row: Result, manualReview = false) {
  if (!manualReview) return row.reviewReasons;
  const reason = row.generated === null || row.final === null
    ? "A manual adjustment was flagged for review after recalculation. This row currently has no proposal."
    : `A manual adjustment was flagged for review after recalculation. Generated ROP: ${row.generated}. Proposed ROP: ${row.final}.`;
  return [...row.reviewReasons, reason];
}

export function reviewRows(rows: Result[], months: string[], manualReview: Record<string, boolean> = {}) {
  return rows.map((row) => ({
    SKU: row.sku,
    Product: row.name,
    Brand: row.brand,
    "Base SKU": row.base,
    Warehouse: row.warehouse,
    "Warehouse ID": row.warehouseId,
    Type: row.type,
    "Online group": row.type === "Online" ? "Online" : "",
    Priority: row.priority,
    "Shop allowed": row.allowed,
    ...Object.fromEntries(
      months.map((month, index) => [month, row.sales[index]]),
    ),
    ...Object.fromEntries(
      months.map((month, index) => [
        "Effective " + month,
        row.effective[index],
      ]),
    ),
    "Shop sale movement":
      row.movement === null ? null : row.movement ? "Yes" : "No",
    "Current ERP ROP": row.current,
    "Max Sale ROP (before rounding)": row.unrounded,
    "Generated ROP": row.generated,
    "Preview ROP": row.final,
    "Review reasons": reviewReasons(row, manualReview[rowKey(row)]).join(" "),
  }));
}
