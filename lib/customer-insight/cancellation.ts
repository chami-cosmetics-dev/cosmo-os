import { isAdaptAmountExcludedFromSaleTotal } from "@/lib/customer-insight/lifetime-total";
import type { CancellationDto } from "@/lib/customer-insight/types";

function normalizeStatus(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** Cosmo cancel: cancelledAt, or voided with no cancel stamp. Returns stay out. */
export function isCosmoOrderCancelled(order: {
  cancelledAt: Date | string | null;
  financialStatus?: string | null;
}): boolean {
  if (order.cancelledAt) return true;
  return normalizeStatus(order.financialStatus) === "voided";
}

/**
 * Cancelled share of placed Cosmo orders + Adapt invoices.
 * Denominator is every placed document, not completed-only lifetime count.
 */
export function buildCancellationMetrics(input: {
  orders: Array<{
    cancelledAt: Date | string | null;
    financialStatus?: string | null;
  }>;
  adaptRows: Array<{ financialStatus?: string | null }>;
}): CancellationDto {
  let cancelledCount = 0;
  for (const order of input.orders) {
    if (isCosmoOrderCancelled(order)) cancelledCount += 1;
  }
  for (const row of input.adaptRows) {
    if (isAdaptAmountExcludedFromSaleTotal(row.financialStatus)) cancelledCount += 1;
  }
  const orderCount = input.orders.length + input.adaptRows.length;
  const percent =
    orderCount === 0
      ? 0
      : Math.round((cancelledCount / orderCount) * 1000) / 10;
  return { cancelledCount, orderCount, percent };
}
