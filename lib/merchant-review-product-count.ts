import "server-only";
import { listTrustShopReviewDates } from "@/lib/trustshop";
import { summaryDateRange, type ReviewSummaryRange } from "@/lib/merchant-review-summary";

/** Only aggregate counts leave this function; customer IDs are discarded after each product. */
export async function countReviewProduct(input: { token: string; productId: number; range: ReviewSummaryRange; cosmoIds: string[]; signal: AbortSignal }) {
  const { start, end } = summaryDateRange(input.range.from, input.range.to);
  const seen = new Set<string>(), inPeriod = new Set<string>();
  for (let page = 1; page <= 1000; page++) {
    input.signal.throwIfAborted();
    const rows = await listTrustShopReviewDates(input.token, input.productId, page, input.signal);
    if (!rows.length) {
      const expected = new Set(input.cosmoIds);
      if ([...expected].some((id) => !inPeriod.has(id))) throw new Error("Saved reviews were not found in TrustShop for this period.");
      return { total: inPeriod.size, matched: expected.size };
    }
    const before = seen.size;
    for (const row of rows) {
      seen.add(row.id);
      const posted = new Date(row.createdAt);
      if (posted >= start && posted < end) inPeriod.add(row.id);
    }
    if (seen.size === before) throw new Error("TrustShop repeated a review page.");
  }
  throw new Error("TrustShop pagination exceeded the safety limit.");
}
