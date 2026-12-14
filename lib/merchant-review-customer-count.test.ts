import { describe, expect, it, vi } from "vitest";
import { countCustomerReviews, type ReviewCountPage } from "./merchant-review-customer-count";
import { buildMerchantReviewSummary } from "./merchant-review-summary";

const report = () => buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], [
  { id: "claim", reviewId: "saved", storeLocationId: "store", orderId: "order", lineItemId: null, status: "claimed",
    completedAt: "2026-12-14T00:00:00Z", postedAt: "2026-11-10T00:00:00Z", productTitle: "Product", sku: "SKU" },
]);
const options = () => ({ signal: new AbortController().signal, onProgress: vi.fn() });
const page = (ids: string[], fingerprint = ids.join(",")): ReviewCountPage => ({ reviewIds: ids, hasMore: ids.length > 0, fingerprint });

describe("Live Customer review counting", () => {
  it("deduplicates products and review IDs across pages/products before subtracting saved reviews", async () => {
    const fetchPage = vi.fn(async (product: number, n: number) => product === 1
      ? [page(["saved", "customer1"]), page(["customer1", "customer2"]), page([])][n - 1]
      : [page(["customer2", "customer3"]), page([])][n - 1]);
    const progress = options();
    const result = await countCustomerReviews(report(), { productIds: [1, 1, 2], storeLocationId: "store" }, fetchPage, progress);
    expect(result).toMatchObject({ status: "ready", totalReviews: 4, count: 3, productsChecked: 2 });
    expect(fetchPage).toHaveBeenCalledTimes(5);
    expect(progress.onProgress).toHaveBeenLastCalledWith(2, 2);
  });
  it("allows a verified zero for an empty period across a nonempty catalog", async () => {
    const empty = buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], []);
    const result = await countCustomerReviews(empty, { productIds: [1], storeLocationId: "store" }, async () => page([]), options());
    expect(result).toMatchObject({ status: "ready", totalReviews: 0, count: 0 });
  });
  it("does not subtract a saved review missing from the provider results", async () => {
    await expect(countCustomerReviews(report(), { productIds: [1], storeLocationId: "store" }, async () => page([]), options())).rejects.toThrow("1 saved reviews were not found");
  });
  it("does not complete a partial scan after a provider failure", async () => {
    const fetchPage = vi.fn(async (_product: number, n: number) => { if (n === 1) return page(["saved"]); throw new Error("provider unavailable"); });
    await expect(countCustomerReviews(report(), { productIds: [1], storeLocationId: "store" }, fetchPage, options())).rejects.toThrow("provider unavailable");
  });
  it("detects repeating pages instead of looping or returning an incomplete total", async () => {
    await expect(countCustomerReviews(report(), { productIds: [1], storeLocationId: "store" }, async () => page(["saved"]), options())).rejects.toThrow("repeated a review page");
  });
  it("honors cancellation before requesting any pages", async () => {
    const controller = new AbortController(); controller.abort();
    const fetchPage = vi.fn();
    await expect(countCustomerReviews(report(), { productIds: [1], storeLocationId: "store" }, fetchPage, { signal: controller.signal, onProgress: vi.fn() })).rejects.toThrow();
    expect(fetchPage).not.toHaveBeenCalled();
  });
  it("requires a nonempty catalog, known provider dates and the same store", async () => {
    const fetchPage = vi.fn();
    await expect(countCustomerReviews(report(), { productIds: [], storeLocationId: "store" }, fetchPage, options())).rejects.toThrow("No Shopify products");
    await expect(countCustomerReviews({ ...report(), missingReviewDates: 1 }, { productIds: [1], storeLocationId: "store" }, fetchPage, options())).rejects.toThrow("no TrustShop posting date");
    await expect(countCustomerReviews(report(), { productIds: [1], storeLocationId: "another" }, fetchPage, options())).rejects.toThrow("another store");
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
