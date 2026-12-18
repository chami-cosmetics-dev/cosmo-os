import type { MerchantReviewSummary } from "@/lib/merchant-review-summary";

export type ReviewCountCatalog = { productIds: number[]; storeLocationId: string };
export type ReviewCountPage = { reviewIds: string[]; hasMore: boolean; fingerprint: string };

/** Transient ID sets only. Customer names, content and images never enter this counter. */
export async function countCustomerReviews(
  report: MerchantReviewSummary,
  catalog: ReviewCountCatalog,
  fetchPage: (productId: number, page: number) => Promise<ReviewCountPage>,
  options: { signal: AbortSignal; onProgress: (completed: number, total: number) => void },
): Promise<MerchantReviewSummary["customer"]> {
  if (report.missingReviewDates) throw new Error("Some saved reviews have no TrustShop posting date. Resolve those dates before calculating Customer reviews.");
  if (report.cosmoReviewReferences.some((r) => r.storeLocationId !== catalog.storeLocationId)) throw new Error("The report includes reviews from another store. Customer totals must use the same store.");
  const products = [...new Set(catalog.productIds)];
  if (!products.length) throw new Error("No Shopify products are available to count. Sync the store catalog first.");
  const cosmoIds = new Set(report.cosmoReviewReferences.map((r) => r.reviewId));
  if (cosmoIds.size !== report.cosmoReviewCount) throw new Error("The saved review totals do not reconcile. Generate the report again.");
  const reviewIds = new Set<string>();
  let nextProduct = 0, completed = 0;
  let failed = false;
  options.onProgress(0, products.length);
  const worker = async () => {
    while (nextProduct < products.length && !failed) {
      options.signal.throwIfAborted();
      const productId = products[nextProduct++];
      const pages = new Set<string>();
      for (let page = 1; ; page++) {
        options.signal.throwIfAborted();
        if (failed) return;
        if (page > 1000) throw new Error("TrustShop pagination exceeded the safety limit. Customer totals remain unavailable.");
        const result = await fetchPage(productId, page);
        options.signal.throwIfAborted();
        if (failed) return;
        if (result.hasMore && pages.has(result.fingerprint)) throw new Error("TrustShop repeated a review page. Customer totals remain unavailable; please retry.");
        pages.add(result.fingerprint);
        result.reviewIds.forEach((id) => reviewIds.add(id));
        if (!result.hasMore) break;
      }
      completed++;
      options.onProgress(completed, products.length);
    }
  };
  // A page at a time keeps requests within hosting time limits; two workers limit provider load.
  await Promise.all(Array.from({ length: Math.min(2, products.length) }, async () => {
    try { await worker(); } catch (error) { failed = true; throw error; }
  }));
  options.signal.throwIfAborted();
  const missing = [...cosmoIds].filter((id) => !reviewIds.has(id)).length;
  if (missing) throw new Error(`${missing} saved reviews were not found in TrustShop for this period. Customer totals cannot be reconciled; check removed or unpublished reviews.`);
  return { status: "ready", totalReviews: reviewIds.size, count: reviewIds.size - cosmoIds.size, checkedAt: new Date().toISOString(), productsChecked: products.length };
}
