import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/trustshop", () => ({ listTrustShopReviewDates: mocks.list }));
import { countReviewProduct } from "./merchant-review-product-count";
const input = () => ({ token: "test", productId: 1, range: { from: "2026-11-01", to: "2026-11-30" }, cosmoIds: ["known"], signal: new AbortController().signal });
beforeEach(() => vi.resetAllMocks());
describe("Durable product review counting", () => {
  it("counts distinct reviews within the date range and returns aggregates only", async () => {
    mocks.list.mockResolvedValueOnce([{ id: "known", createdAt: "2026-11-01T00:00:00Z" }, { id: "customer", createdAt: "2026-11-30T18:29:59Z" }])
      .mockResolvedValueOnce([{ id: "customer", createdAt: "2026-11-30T18:29:59Z" }, { id: "outside", createdAt: "2026-11-30T18:30:00Z" }]).mockResolvedValueOnce([]);
    expect(await countReviewProduct(input())).toEqual({ total: 2, matched: 1 });
  });
  it("fails if a saved Cosmo review is missing or a provider page repeats", async () => {
    mocks.list.mockResolvedValue([]);
    await expect(countReviewProduct(input())).rejects.toThrow("not found");
    mocks.list.mockResolvedValue([{ id: "known", createdAt: "2026-11-10T00:00:00Z" }]);
    await expect(countReviewProduct(input())).rejects.toThrow("repeated");
  });
  it("does not save partial totals on provider failure or cancellation", async () => {
    mocks.list.mockResolvedValueOnce([{ id: "known", createdAt: "2026-11-10T00:00:00Z" }]).mockRejectedValueOnce(new Error("timeout"));
    await expect(countReviewProduct(input())).rejects.toThrow("timeout");
    const controller = new AbortController(); controller.abort();
    await expect(countReviewProduct({ ...input(), signal: controller.signal })).rejects.toThrow();
  });
});
