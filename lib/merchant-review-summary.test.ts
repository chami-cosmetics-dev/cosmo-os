import { describe, expect, it } from "vitest";
import { buildMerchantReviewSummary, summaryDateRange, type ReviewSummaryOrder, type ReviewSummaryReview } from "./merchant-review-summary";

const range = { from: "2026-11-01", to: "2026-11-30" };
const merchant = { id: "merchant", name: "Semini" };
const order = (id: string, changes: Partial<ReviewSummaryOrder> = {}): ReviewSummaryOrder => ({ id, reference: id,
  deliveredAt: "2026-11-10T00:00:00Z", eligible: true, merchant, status: "pending", itemIds: [`${id}-item`], ...changes });
const review = (id: string, orderId: string, changes: Partial<ReviewSummaryReview> = {}): ReviewSummaryReview => ({ id,
  reviewId: id, storeLocationId: "store", orderId, lineItemId: `${orderId}-item`, status: "submitted",
  completedAt: "2026-12-14T00:00:00Z", postedAt: "2026-11-15T00:00:00Z", productTitle: "Product", sku: "SKU", ...changes });

describe("Merchant review summary", () => {
  it("counts saved order statuses once and individual TrustShop reviews separately", () => {
    const report = buildMerchantReviewSummary(range, [order("a", { status: "reviewed", itemIds: ["a1", "a2"] }), order("b", { status: "reviewed" }),
      order("c", { itemIds: ["c1", "c2"] }), order("d", { status: "no_response" }), order("e", { status: "follow_up" })],
    [review("1", "a", { lineItemId: "a1" }), review("2", "a", { lineItemId: "a2" }), review("3", "c", { lineItemId: "c1" })]);
    expect(report.total).toMatchObject({ pending: 1, reviewed: 2, followUp: 1, noResponse: 1,
      allStatuses: 5, totalNewOrders: 5, oldOrders: 0, totalOrders: 5, reviewsCollected: 3, percentage: 0.6 });
    expect(report.orders).toHaveLength(5);
  });

  it("preserves the dashboard's historical status counts when no TrustShop records exist", () => {
    const orders = [{ status: "pending", count: 251 }, { status: "reviewed", count: 371 },
      { status: "follow_up", count: 1524 }, { status: "no_response", count: 3 }]
      .flatMap(({ status, count }) => Array.from({ length: count }, (_, i) => order(`${status}-${i}`, { status })));
    const report = buildMerchantReviewSummary(range, orders, []);
    expect(report.total).toMatchObject({ pending: 251, reviewed: 371, followUp: 1524, noResponse: 3,
      allStatuses: 2149, totalNewOrders: 2149, reviewsCollected: 0 });
    expect(report.cosmoReviewCount).toBe(0);
    expect(report.orders.filter((o) => o.status === "Reviewed")).toHaveLength(371);
  });

  it("does not override a saved status even when every item has a linked review", () => {
    const report = buildMerchantReviewSummary(range, [order("a", { status: "no_response" }), order("b", { status: "follow_up" }), order("c")],
      [review("1", "a"), review("2", "b"), review("3", "c")]);
    expect(report.total).toMatchObject({ pending: 1, reviewed: 0, followUp: 1, noResponse: 1, reviewsCollected: 3 });
  });

  it("counts old orders once even when several reviews are claimed later", () => {
    const report = buildMerchantReviewSummary(range, [order("old", { deliveredAt: "2026-10-30T00:00:00Z" })],
      [review("1", "old", { status: "claimed" }), review("2", "old", { status: "claimed", lineItemId: null })]);
    expect(report.total).toMatchObject({ totalNewOrders: 0, oldOrders: 1, totalOrders: 1, reviewsCollected: 2, percentage: 2 });
    expect(report.cosmoReviewCount).toBe(2);
  });

  it("uses provider posting date, not the local claim date, and does not fabricate a Customer total", () => {
    const report = buildMerchantReviewSummary(range, [order("a", { status: "reviewed" })], [review("1", "a", { postedAt: "2026-10-31T00:00:00Z" })]);
    expect(report.total).toMatchObject({ reviewed: 1, reviewsCollected: 0 });
    expect(report.customer).toEqual({ status: "not_loaded", totalReviews: null, count: null, checkedAt: null });
  });

  it("includes both boundary days in Sri Lanka time and excludes the following midnight", () => {
    const report = buildMerchantReviewSummary(range, [order("start", { status: "reviewed", deliveredAt: "2026-10-31T18:30:00Z" }),
      order("end", { status: "reviewed", deliveredAt: "2026-11-30T18:29:59Z" }), order("after", { deliveredAt: "2026-11-30T18:30:00Z" })],
    [review("1", "start", { postedAt: "2026-10-31T18:30:00Z" }), review("2", "end", { postedAt: "2026-11-30T18:29:59Z" }),
      review("3", "after", { postedAt: "2026-11-30T18:30:00Z" })]);
    expect(report.total).toMatchObject({ totalNewOrders: 2, reviewed: 2, reviewsCollected: 2 });
  });

  it("deduplicates by store and provider review ID and excludes unfinished or uncertain requests", () => {
    const report = buildMerchantReviewSummary(range, [order("a")], [review("1", "a"), review("duplicate", "a", { reviewId: "1" }),
      review("2", "a", { status: "uncertain" }), review("3", "a", { status: "submitting" }), review("4", "a", { completedAt: null }),
      review("5", "a", { reviewId: null }), review("6", "a", { status: "pending_approval", completedAt: null }),
      review("7", "a", { status: "rejected", completedAt: null })]);
    expect(report.total.reviewsCollected).toBe(1);
  });

  it("does not mark an invoice complete from an unrelated SKU review", () => {
    const report = buildMerchantReviewSummary(range, [order("a")], [review("1", "a", { lineItemId: null })]);
    expect(report.total).toMatchObject({ reviewed: 0, pending: 1, reviewsCollected: 1 });
  });

  it("keeps missing posting dates visible and excludes them from period counts", () => {
    const report = buildMerchantReviewSummary(range, [order("a")], [review("1", "a", { postedAt: null }), review("2", "a", { postedAt: "bad" })]);
    expect(report.missingReviewDates).toBe(2);
    expect(report.total).toMatchObject({ reviewed: 0, reviewsCollected: 0 });
  });

  it("groups by merchant ID, not display name, with a weighted total percentage", () => {
    const report = buildMerchantReviewSummary(range, [order("a"), order("b", { merchant: { id: "second", name: "Semini" } }), order("c")], [review("1", "a")]);
    expect(report.rows).toHaveLength(2);
    expect(report.total.percentage).toBe(1 / 3);
    expect(report.rows.find((r) => r.merchantId === "second")?.reviewsCollected).toBe(0);
  });

  it("excludes ineligible orders from order counts while retaining successful recorded reviews for subtraction", () => {
    const report = buildMerchantReviewSummary(range, [order("a", { eligible: false })], [review("1", "a")]);
    expect(report.total).toMatchObject({ totalOrders: 0, reviewsCollected: 1, percentage: null });
    expect(report.orders).toEqual([]);
  });

  it("returns zeros and an undefined percentage for an empty period", () => {
    const report = buildMerchantReviewSummary(range, [], []);
    expect(report.rows).toEqual([]);
    expect(report.total.totalOrders).toBe(0);
    expect(report.total.percentage).toBeNull();
  });

  it.each([["2026-02-30", "2026-03-01"], ["2026-11-31", "2026-12-01"], ["", "2026-11-30"], ["2026-12-01", "2026-11-30"]])("rejects invalid/reversed dates %s to %s", (from, to) => {
    expect(() => summaryDateRange(from, to)).toThrow();
  });
});
