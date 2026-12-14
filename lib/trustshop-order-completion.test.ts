import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), query: vi.fn(), order: vi.fn(), existing: vi.fn(), upsert: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: mocks.transaction } }));
import { completeTrustShopOrderReview } from "./trustshop-order-completion";

const completedAt = new Date("2026-12-14T04:00:00Z");
const record = (lineItemId: string | null, status = "claimed") => ({ lineItemId, status, reviewId: "100", completedAt });
const finish = () => completeTrustShopOrderReview("company", "order", "actor");
beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((callback) => callback({ $queryRaw: mocks.query, order: { findFirst: mocks.order },
    merchantOrderReview: { findUnique: mocks.existing, upsert: mocks.upsert } }));
  mocks.query.mockResolvedValueOnce([{ id: "order" }]).mockResolvedValue([record("item-a"), record("item-b", "submitted")]);
  mocks.order.mockResolvedValue({ assignedMerchantId: "assigned", lineItems: [{ id: "item-a" }, { id: "item-b" }] });
  mocks.existing.mockResolvedValue(null);
  mocks.upsert.mockResolvedValue({ reviewStatus: "reviewed", reviewMarkedAt: completedAt, updatedAt: completedAt });
});

describe("Automatic order review completion", () => {
  it("marks the order when every item has a submitted or claimed review", async () => {
    expect(await finish()).toEqual({ reviewStatus: "reviewed", reviewMarkedAt: completedAt.toISOString(), updatedAt: completedAt.toISOString() });
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ orderId: "order", companyId: "company", merchantUserId: "assigned", reviewStatus: "reviewed" }),
    }));
    expect(mocks.query.mock.calls[0][0].join("")).toContain("FOR UPDATE");
    expect(mocks.query.mock.calls[0]).toContain("company");
    expect(mocks.query.mock.calls[1]).toContain("company");
    expect(mocks.query.mock.calls[1]).toContain("order");
  });

  it.each(["submitting", "uncertain", "pending_approval", "rejected"])("does not count %s submissions", async (status) => {
    mocks.query.mockReset().mockResolvedValueOnce([{ id: "order" }]).mockResolvedValue([record("item-a"), record("item-b", status)]);
    expect(await finish()).toBeNull();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each([null, "unrelated-item", "item-a"])("does not replace a missing invoice review with %s", async (lineItemId) => {
    mocks.query.mockReset().mockResolvedValueOnce([{ id: "order" }]).mockResolvedValue([record("item-a"), record(lineItemId)]);
    expect(await finish()).toBeNull();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each(["reviewId", "completedAt"])("requires a completed record with %s", async (field) => {
    mocks.query.mockReset().mockResolvedValueOnce([{ id: "order" }]).mockResolvedValue([record("item-a"), { ...record("item-b"), [field]: null }]);
    expect(await finish()).toBeNull();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("does not mark empty orders", async () => {
    mocks.order.mockResolvedValue({ assignedMerchantId: null, lineItems: [] });
    expect(await finish()).toBeNull();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("stops if the order does not belong to the company", async () => {
    mocks.query.mockReset().mockResolvedValue([]);
    expect(await finish()).toBeNull();
    expect(mocks.order).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("preserves existing call details and merchant attribution", async () => {
    mocks.existing.mockResolvedValue({ companyId: "company", reviewStatus: "follow_up", reason: "Call later", callMade: true, merchantUserId: "original", callbackDate: completedAt });
    await finish();
    expect(mocks.upsert.mock.calls[0][0].update).toEqual({ reviewStatus: "reviewed", reviewMarkedAt: expect.any(Date) });
  });

  it("keeps the existing review date when already marked Reviewed", async () => {
    mocks.existing.mockResolvedValue({ companyId: "company", reviewStatus: "reviewed", reviewMarkedAt: completedAt, updatedAt: completedAt });
    expect((await finish())?.reviewMarkedAt).toBe(completedAt.toISOString());
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("uses the acting merchant when an order has no assigned merchant", async () => {
    mocks.order.mockResolvedValue({ assignedMerchantId: null, lineItems: [{ id: "item-a" }] });
    await finish();
    expect(mocks.upsert.mock.calls[0][0].create.merchantUserId).toBe("actor");
  });
});
