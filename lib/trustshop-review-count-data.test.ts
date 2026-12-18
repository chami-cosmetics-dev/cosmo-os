import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ products: vi.fn(), product: vi.fn(), query: vi.fn(), dates: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { productItem: { findMany: mocks.products, findFirst: mocks.product }, $queryRaw: mocks.query } }));
vi.mock("@/lib/trustshop", async (original) => ({ ...await original<typeof import("./trustshop")>(), listTrustShopReviewDates: mocks.dates }));
import { isReviewCountProduct, reviewCountCatalog, reviewCountPage } from "./trustshop-review-count-data";
beforeEach(() => vi.resetAllMocks());

describe("TrustShop counting data", () => {
  it("includes all product statuses and historic saved product IDs, scoped to company and store", async () => {
    mocks.products.mockResolvedValue([{ shopifyProductId: "123" }, { shopifyProductId: "gid://shopify/Product/123" }, { shopifyProductId: "erp-SKU" }]);
    mocks.query.mockResolvedValue([{ productId: "456" }]);
    expect(await reviewCountCatalog("company", "store")).toEqual({ productIds: [123, 456], storeLocationId: "store" });
    expect(mocks.products.mock.calls[0][0].where).toEqual({ companyId: "company", companyLocationId: "store" });
    expect(mocks.query.mock.calls[0]).toContain("company");
    expect(mocks.query.mock.calls[0]).toContain("store");
  });
  it("does not treat an empty catalog as zero customer reviews", async () => {
    mocks.products.mockResolvedValue([]); mocks.query.mockResolvedValue([]);
    await expect(reviewCountCatalog("company", "store")).rejects.toThrow("No synced Shopify products");
  });
  it("only allows known products in the selected company and store", async () => {
    mocks.product.mockResolvedValue(null); mocks.query.mockResolvedValue([]);
    expect(await isReviewCountProduct("company", "store", 123)).toBe(false);
    expect(mocks.product.mock.calls[0][0].where).toEqual({ companyId: "company", companyLocationId: "store", shopifyProductId: { in: ["123", "gid://shopify/Product/123"] } });
    mocks.query.mockResolvedValue([{ id: "historic" }]);
    expect(await isReviewCountProduct("company", "store", 123)).toBe(true);
  });
  it("filters both period boundaries in Sri Lanka time and only returns IDs and paging metadata", async () => {
    mocks.dates.mockResolvedValue([{ id: "before", createdAt: "2026-10-31T18:29:59Z" }, { id: "start", createdAt: "2026-10-31T18:30:00Z" },
      { id: "end", createdAt: "2026-11-30T18:29:59Z" }, { id: "after", createdAt: "2026-11-30T18:30:00Z" }]);
    const result = await reviewCountPage("token", 123, 2, { from: "2026-11-01", to: "2026-11-30" });
    expect(result.reviewIds).toEqual(["start", "end"]);
    expect(result.hasMore).toBe(true);
    expect(Object.keys(result).sort()).toEqual(["fingerprint", "hasMore", "reviewIds"]);
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    mocks.dates.mockResolvedValue([]);
    expect((await reviewCountPage("token", 123, 3, { from: "2026-11-01", to: "2026-11-30" })).hasMore).toBe(false);
  });
});
