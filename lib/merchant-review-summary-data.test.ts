import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), users: vi.fn(), orders: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.query, user: { findMany: mocks.users }, order: { findMany: mocks.orders } } }));
import { fetchMerchantReviewSummary } from "./merchant-review-summary-data";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockResolvedValue([{ id: "record", reviewId: "100", storeLocationId: "store", orderId: "order", lineItemId: "item",
    status: "claimed", completedAt: new Date("2026-12-14"), postedAt: new Date("2026-11-10"), productTitle: "Product", sku: "SKU" }]);
  mocks.users.mockResolvedValue([{ id: "coupon-owner", name: "Coupon owner", email: "merchant@example.test", knownName: null, couponCodes: ["MER1"], userRoles: [{ role: { name: "admin" } }] },
    { id: "assigned", name: "Assigned merchant", email: "assigned@example.test", knownName: null, couponCodes: [], userRoles: [{ role: { name: "Merchant Level 01" } }] }]);
  mocks.orders.mockResolvedValue([{ id: "order", name: "100-1", orderNumber: "100-1", deliveryCompleteAt: new Date("2026-11-01"),
    financialStatus: "paid", sourceName: "web", discountCodes: [{ code: "MER1" }], rawPayload: {}, assignedMerchantId: "assigned",
    assignedMerchant: { id: "assigned", knownName: "Assigned merchant", name: "Full name", email: "assigned@example.test", couponCodes: [] },
    lineItems: [{ id: "item" }], merchantReview: { reviewStatus: "pending" } }]);
});

describe("Review summary data", () => {
  it("excludes non-merchant staff without relabelling their linked reviews as Customer reviews", async () => {
    mocks.users.mockResolvedValue([{ id: "assigned", name: "Staff Sales", couponCodes: [], userRoles: [{ role: { name: "admin" } }] }]);
    const report = await fetchMerchantReviewSummary("company", { from: "2026-11-01", to: "2026-11-30" });
    expect(report.rows).toEqual([]);
    expect(report.orders).toEqual([]);
    expect(report.reviews).toEqual([]);
    expect(report.cosmoReviewCount).toBe(1);
    expect(report.cosmoReviewReferences).toHaveLength(1);
    expect(report.excludedCosmoReviewCount).toBe(1);
  });
  it("credits the assigned merchant even when a coupon belongs to someone else", async () => {
    const report = await fetchMerchantReviewSummary("company", { from: "2026-11-01", to: "2026-11-30" });
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ merchantId: "assigned", merchant: "Assigned merchant", pending: 1, reviewed: 0, reviewsCollected: 1 });
    expect(mocks.orders.mock.calls[0][0].where.companyId).toBe("company");
    expect(mocks.users.mock.calls[0][0].where.companyId).toBe("company");
    expect(mocks.query.mock.calls[0]).toContain("company");
    expect(mocks.query.mock.calls[0][0].join("")).toContain('"status" IN (\'submitted\', \'claimed\')');
  });

  it("excludes voided and POS orders from the completed-order buckets", async () => {
    const base = await mocks.orders();
    mocks.orders.mockResolvedValue([{ ...base[0], financialStatus: "voided" }, { ...base[0], id: "pos-order", sourceName: "pos" }]);
    const report = await fetchMerchantReviewSummary("company", { from: "2026-11-01", to: "2026-11-30" });
    expect(report.total.totalOrders).toBe(0);
    expect(report.cosmoReviewCount).toBe(1);
  });

  it("uses queue attribution when no merchant is assigned", async () => {
    const base = await mocks.orders();
    mocks.orders.mockResolvedValue([{ ...base[0], assignedMerchantId: null, assignedMerchant: null, discountCodes: [], rawPayload: {} }]);
    const report = await fetchMerchantReviewSummary("company", { from: "2026-11-01", to: "2026-11-30" });
    expect(report.rows[0]).toMatchObject({ merchant: "DM General", reviewsCollected: 1 });
  });
});
