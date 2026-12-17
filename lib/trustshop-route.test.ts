import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  permission: vi.fn(), findItem: vi.fn(), findProducts: vi.fn(), query: vi.fn(), execute: vi.fn(),
  list: vi.fn(), post: vi.fn(), config: vi.fn(), vault: vi.fn(), complete: vi.fn(),
}));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/trustshop-order-completion", () => ({ completeTrustShopOrderReview: mocks.complete }));
vi.mock("@/lib/prisma", () => ({ prisma: { orderLineItem: { findFirst: mocks.findItem }, productItem: { findMany: mocks.findProducts }, $queryRaw: mocks.query, $executeRaw: mocks.execute } }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/trustshop", async (original) => ({ ...await original<typeof import("./trustshop")>(), trustShopConfig: mocks.config, listTrustShopReviews: mocks.list, postTrustShopReview: mocks.post }));
import { GET, POST } from "@/app/api/admin/merchant-reviews/orders/[id]/items/[itemId]/trustshop/route";
import { TrustShopRequestError } from "./trustshop";

const orderId = "cl123456789012345678901234";
const itemId = "cl123456789012345678901235";
const order = { name: "INV-123", orderNumber: "123", assignedMerchantId: "assigned-merchant", shippingAddress: { name: "Customer Test" } };
const params = () => ({ params: Promise.resolve({ id: orderId, itemId }) });
const reviewBody = { action: "review", name: "Customer", email: "customer@example.com", title: "", content: "A review", star: 4, customer_display_name: "first_name" };
const request = (body: unknown) => new NextRequest("https://cosmo.test/reviews", { method: "POST", headers: { "x-vercel-forwarded-for": "203.0.113.42" }, body: JSON.stringify(body) });
function insertedReview() {
  const call = mocks.execute.mock.calls[0];
  const sql = call[0].join("");
  const columns = /INSERT INTO "TrustShopReviewClaim"\s*\(([\s\S]*?)\)\s*VALUES/.exec(sql)![1].match(/"[^"]+"/g)!;
  return Object.fromEntries(columns.map((column, index) => [column.slice(1, -1), call[index + 1]]));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL", "1");
  mocks.permission.mockResolvedValue({ ok: true, context: { user: { id: "user", companyId: "company" } } });
  mocks.config.mockResolvedValue({ token: "test-key", locationId: "store" });
  mocks.findItem.mockResolvedValue({ id: itemId, orderId, order, productItem: { companyId: "company", companyLocationId: "store", shopifyProductId: "123", sku: "SKU", productTitle: "Invoice product", variantTitle: null } });
  mocks.query.mockResolvedValue([]);
  mocks.execute.mockResolvedValue(1);
  mocks.complete.mockResolvedValue(null);
  mocks.list.mockResolvedValue({ reviews: [{ id: "10", name: "Customer", title: "Title", content: "Review content", star: 4, page: 1 }, { id: "11", name: "Other", page: 1 }], hasMore: true });
  mocks.post.mockResolvedValue({ id: "12", createdAt: "2026-12-11T10:00:00Z", providerStatus: "approve", buyerVerified: false });
});

afterEach(() => vi.unstubAllEnvs());

describe("TrustShop review authorization and claims", () => {
  it("rejects a write without an IP before reserving the item but still permits claims", async () => {
    const missingIp = (body: unknown) => new NextRequest("https://cosmo.test/reviews", { method: "POST", body: JSON.stringify(body) });
    const result = await POST(missingIp(reviewBody), params());
    expect(result?.status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
    expect((await POST(missingIp({ action: "claim", reason: "Confirmed", reviewId: "10", page: 1 }), params()))?.status).toBe(200);
  });
  it("supports Vault listing, saved-status reads, creation and claims with existing permissions", async () => {
    mocks.vault.mockReturnValue(true);
    expect((await GET(new NextRequest("https://cosmo.test/reviews"), params()))?.status).toBe(200);
    expect((await GET(new NextRequest("https://cosmo.test/reviews?statusOnly=1"), params()))?.status).toBe(200);
    expect((await POST(request(reviewBody), params()))?.status).toBe(200);
    expect((await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "10", page: 1 }), params()))?.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("merchant_reviews.manage");
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("stops before lookup when permission is denied", async () => {
    mocks.permission.mockResolvedValue({ ok: false, error: "Forbidden", status: 403 });
    expect((await POST(request(reviewBody), params()))?.status).toBe(403);
    expect(mocks.findItem).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("scopes lookup to the company and keeps claimed reviews visible with their claimant", async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ reviewId: "10", claimedBy: "Semini" }]);
    const response = await GET(new NextRequest("https://cosmo.test/reviews"), params());
    const data = await response!.json();
    expect(data.reviews).toEqual([
      expect.objectContaining({ id: "10", name: "Customer", claimedBy: "Semini" }),
      expect.objectContaining({ id: "11", name: "Other", claimedBy: null }),
    ]);
    expect(data.nextPage).toBe(2);
    const claimQuery = mocks.query.mock.calls[1];
    expect(claimQuery).toContain("store");
    expect(claimQuery).toContain("123");
    expect(claimQuery[0].join("")).toContain('u."id" = c."merchantUserId"');
    expect(claimQuery[0].join("")).toContain('u."companyId" = c."companyId"');
    expect(mocks.findItem).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: itemId, orderId, order: expect.objectContaining({ companyId: "company" }) }) }));
  });

  it("searches claimed and unclaimed reviews by reviewer name and preserves pagination", async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ reviewId: "10", claimedBy: "Semini" }]);
    const response = await GET(new NextRequest("https://cosmo.test/reviews?search=CUSTOMER&page=2"), params());
    const data = await response!.json();
    expect(data.reviews).toEqual([expect.objectContaining({ id: "10", claimedBy: "Semini" })]);
    expect(data.nextPage).toBe(3);
    expect(mocks.list).toHaveBeenCalledWith("test-key", 123, 2);
  });

  it("keeps reviews unavailable for another claim when the claimant name is missing", async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ reviewId: "10", claimedBy: null }]);
    const response = await GET(new NextRequest("https://cosmo.test/reviews"), params());
    expect((await response!.json()).reviews[0]).toMatchObject({ id: "10", claimedBy: "Unknown user" });
  });

  it("rejects attempts to claim an already claimed review on the server", async () => {
    mocks.execute.mockResolvedValue(0);
    expect((await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "10", page: 1 }), params()))?.status).toBe(409);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("rejects ambiguous SKU matches without calling TrustShop", async () => {
    mocks.findItem.mockResolvedValue({ id: itemId, orderId, productItem: { companyId: "company", companyLocationId: "erp", shopifyProductId: "erp-SKU", sku: "SKU" } });
    mocks.findProducts.mockResolvedValue([{ shopifyProductId: "123" }, { shopifyProductId: "456" }]);
    expect((await POST(request(reviewBody), params()))?.status).toBe(400);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("rejects a review not returned for the selected product", async () => {
    expect((await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "99", page: 1 }), params()))?.status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("never posts when the atomic item reservation conflicts", async () => {
    mocks.execute.mockResolvedValue(0);
    expect((await POST(request(reviewBody), params()))?.status).toBe(409);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("records a claim without posting a new public review", async () => {
    const response = await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "10", page: 1 }), params());
    expect(await response!.json()).toEqual({ reviewId: "10", status: "claimed" });
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.complete).toHaveBeenCalledWith("company", orderId, "user");
  });

  it("rejects a claim with no reason before listing or saving the review", async () => {
    const response = await POST(request({ action: "claim", reviewId: "10", page: 1, reason: "   " }), params());
    expect(response?.status).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled(); expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("requires approval when the saved customer name is missing, ignoring a client-supplied name", async () => {
    const item = await mocks.findItem();
    mocks.findItem.mockResolvedValue({ ...item, order: { ...order, shippingAddress: null } });
    const response = await POST(request({ action: "claim", reviewId: "10", page: 1, reason: "Customer confirmed", customerName: "Customer" }), params());
    expect(response?.status).toBe(202);
    expect(insertedReview()).toMatchObject({ status: "pending_approval", cosmoCustomerName: "", completedAt: null });
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it.each(["claim", "review"])("returns order completion after a successful %s", async (action) => {
    const orderReview = { reviewStatus: "reviewed", reviewMarkedAt: "2026-12-14T04:00:00Z", updatedAt: "2026-12-14T04:00:00Z" };
    mocks.complete.mockImplementation(async () => {
      expect(mocks.execute).toHaveBeenCalledTimes(action === "claim" ? 1 : 2);
      return orderReview;
    });
    const response = await POST(request(action === "claim" ? { action, reason: "Customer confirmed this review", reviewId: "10", page: 1 } : reviewBody), params());
    expect((await response!.json()).orderReview).toEqual(orderReview);
  });

  it("keeps the confirmed review saved if automatic order completion fails", async () => {
    mocks.complete.mockRejectedValue(new Error("Database unavailable"));
    const response = await POST(request(reviewBody), params());
    expect(response?.status).toBe(200);
    expect(await response!.json()).toMatchObject({ reviewId: "12", status: "submitted", orderReviewWarning: expect.stringContaining("Review saved") });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
  });

  it("keeps uncertain submissions reserved instead of retrying", async () => {
    mocks.post.mockRejectedValue(new Error("timeout"));
    const response = await POST(request(reviewBody), params());
    expect((await response!.json()).error).toContain("reserved");
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.execute.mock.calls[1][0].join("")).toContain("'uncertain'");
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("returns the saved review ID and status after submission", async () => {
    const response = await POST(request(reviewBody), params());
    expect(await response!.json()).toEqual({ status: "submitted", reviewId: "12" });
  });

  it("accepts edited reviewer details and defaults to displaying the full name", async () => {
    const response = await POST(request({ action: "review", name: "Different Reviewer", email: "different@example.com", title: "", content: "A review", star: 4 }), params());
    expect(response?.status).toBe(200);
    expect(mocks.post).toHaveBeenCalledWith("test-key", expect.objectContaining({ name: "Different Reviewer", email: "different@example.com", customer_display_name: "first_name_last_name" }), "203.0.113.42");
    expect(insertedReview()).toMatchObject({ reviewerName: "Different Reviewer", reviewerEmail: "different@example.com", customerDisplayName: "first_name_last_name" });
  });

  it("restores saved review details without TrustShop calls", async () => {
    mocks.query.mockResolvedValue([{ reviewId: "10", status: "claimed", claimedBy: "Semini", productId: "999", storeLocationId: "original-store" }]);
    const response = await GET(new NextRequest("https://cosmo.test/reviews?statusOnly=1"), params());
    expect((await response!.json()).current).toEqual({ status: "claimed", reviewId: "10", claimedBy: "Semini" });
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("does not list remote reviews when checking an unclaimed item's status", async () => {
    const response = await GET(new NextRequest("https://cosmo.test/reviews?statusOnly=1"), params());
    expect(await response!.json()).toEqual({ current: null, reviews: [], nextPage: null });
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("releases a reservation after a definite provider rejection", async () => {
    mocks.post.mockRejectedValue(new TrustShopRequestError(403, "Missing bearer token", "PERMISSION_DENIED", "ref-123"));
    const response = await POST(request(reviewBody), params());
    expect(response!.status).toBe(403);
    expect(await response!.json()).toMatchObject({
      error: "TrustShop request failed (403). [PERMISSION_DENIED] Missing bearer token Reference: ref-123",
      providerStatus: 403, providerCode: "PERMISSION_DENIED", requestId: "ref-123",
    });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.execute.mock.calls[1][0].join("")).toContain("DELETE FROM");
  });

  it("saves the submitted content, product and both staff identities before the external POST", async () => {
    mocks.post.mockImplementation(async () => {
      expect(insertedReview()).toMatchObject({ action: "created", status: "submitting", completedAt: null,
        reviewTitle: "", reviewContent: "A review", rating: 4, reviewerName: "Customer", reviewerEmail: "customer@example.com",
        sku: "SKU", productTitle: "Invoice product", orderReference: "INV-123", lineItemId: itemId,
        merchantUserId: "user", assignedMerchantUserId: "assigned-merchant" });
      return { id: "12", createdAt: "2026-12-01T09:00:00Z", providerStatus: "approve", buyerVerified: false };
    });
    expect((await POST(request(reviewBody), params()))?.status).toBe(200);
    const update = mocks.execute.mock.calls[1];
    expect(update).toContain("12");
    expect(update).toContainEqual(new Date("2026-12-01T09:00:00Z"));
    expect(update[0].join("")).toContain('"completedAt"');
  });

  it("persists the freshly fetched claimed review, without using forged content or storing media", async () => {
    mocks.list.mockResolvedValue({ reviews: [{ id: "10", title: "Real title", content: "Original text", star: 3, name: "Actual reviewer",
      email: null, emailHash: "reviewer-email-hash", displayName: "first_name", createdAt: "2026-11-01T08:00:00Z", providerStatus: "approve", buyerVerified: true,
      medias: [{ url: "https://example.com/private-image.jpg" }], page: 1 }], hasMore: false });
    const response = await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "10", page: 1, content: "FORGED", email: "fake@example.com" }), params());
    expect(response?.status).toBe(202);
    expect(insertedReview()).toMatchObject({ action: "claimed", status: "pending_approval", reviewId: "10", reviewTitle: "Real title",
      reviewContent: "Original text", rating: 3, reviewerName: "Actual reviewer", reviewerEmail: null, reviewerEmailHash: "reviewer-email-hash",
      reviewCreatedAt: new Date("2026-11-01T08:00:00Z"), completedAt: null, buyerVerified: true,
      claimReason: "Customer confirmed this review", cosmoCustomerName: "Customer Test" });
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.execute.mock.calls)).not.toContain("private-image");
    expect(JSON.stringify(mocks.execute.mock.calls)).not.toContain("FORGED");
  });

  it("retains submitted review details when the remote outcome is uncertain", async () => {
    mocks.post.mockRejectedValue(new Error("timeout"));
    await POST(request(reviewBody), params());
    expect(insertedReview()).toMatchObject({ reviewContent: "A review", rating: 4, completedAt: null });
    expect(mocks.execute.mock.calls[1][0].join("")).toContain("'uncertain'");
    expect(mocks.execute.mock.calls.some((call) => call[0].join("").includes("DELETE"))).toBe(false);
  });
});
