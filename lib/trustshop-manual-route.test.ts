import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ permission: vi.fn(), order: vi.fn(), product: vi.fn(), products: vi.fn(), query: vi.fn(), execute: vi.fn(), config: vi.fn(), list: vi.fn(), post: vi.fn(), vault: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/trustshop-order-completion", () => ({ completeTrustShopOrderReview: mocks.complete }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/prisma", () => ({ prisma: { order: { findFirst: mocks.order }, productItem: { findFirst: mocks.product, findMany: mocks.products }, $queryRaw: mocks.query, $executeRaw: mocks.execute } }));
vi.mock("@/lib/trustshop", async (original) => ({ ...await original<typeof import("./trustshop")>(), trustShopConfig: mocks.config, listTrustShopReviews: mocks.list, postTrustShopReview: mocks.post }));
import { GET, POST } from "@/app/api/admin/merchant-reviews/orders/[id]/trustshop/route";

const orderId = "cl123456789012345678901234";
const productItemId = "cl123456789012345678901236";
const params = () => ({ params: Promise.resolve({ id: orderId }) });
const url = `https://cosmo.test/reviews?productItemId=${productItemId}`;
const review = { action: "review", name: "Customer", email: "customer@example.com", title: "", content: "Good product", star: 4, customer_display_name: "first_name" };
const request = (body: unknown, target = url) => new NextRequest(target, { method: "POST", headers: { "x-vercel-forwarded-for": "203.0.113.42" }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue({ ok: true, context: { user: { id: "merchant", companyId: "company" } } });
  mocks.order.mockResolvedValue({ id: orderId, name: "INV-123", orderNumber: "123", assignedMerchantId: "assigned-merchant", shippingAddress: { name: "Customer Test" } });
  mocks.product.mockResolvedValue({ shopifyProductId: "987", sku: "OTHER-SKU", productTitle: "Other product", variantTitle: null });
  mocks.products.mockResolvedValue([{ id: productItemId, sku: "OTHER-SKU", productTitle: "Other product", variantTitle: null, shopifyProductId: "987" }]);
  mocks.config.mockResolvedValue({ token: "key", locationId: "store" });
  mocks.query.mockResolvedValue([]);
  mocks.execute.mockResolvedValue(1);
  mocks.list.mockResolvedValue({ reviews: [{ id: "50", name: "Customer", title: "Title", content: "Review content", star: 4, page: 1 }, { id: "51", name: "Another customer", page: 1 }], hasMore: false });
  mocks.post.mockResolvedValue({ id: "52", createdAt: "2026-12-11T10:00:00Z", providerStatus: "approve", buyerVerified: false });
});

afterEach(() => vi.unstubAllEnvs());

describe("Review and Claim for a SKU outside the invoice", () => {
  it("also sends mismatched manual-SKU claims for approval", async () => {
    mocks.order.mockResolvedValue({ id: orderId, name: "INV-123", orderNumber: "123", assignedMerchantId: "merchant", shippingAddress: { name: "Different Customer" } });
    const response = await POST(request({ action: "claim", reason: "Customer used another name", reviewId: "50", page: 1 }), params());
    expect(response?.status).toBe(202);
    expect(await response!.json()).toMatchObject({ status: "pending_approval" });
    expect(mocks.complete).not.toHaveBeenCalled(); expect(mocks.post).not.toHaveBeenCalled();
  });
  it("checks a selected SKU's saved status without fetching TrustShop reviews", async () => {
    const response = await GET(new NextRequest(url + "&statusOnly=1"), params());
    expect(await response!.json()).toEqual({ current: null, reviews: [], nextPage: null });
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls[0]).toContain(`${orderId}:store:987`);
  });

  it("returns existing status and claimant for a selected SKU without fetching reviews", async () => {
    mocks.query.mockResolvedValue([{ status: "claimed", reviewId: "50", claimedBy: "Naduni" }]);
    const response = await GET(new NextRequest(url + "&statusOnly=1"), params());
    expect((await response!.json()).current).toEqual({ status: "claimed", reviewId: "50", claimedBy: "Naduni" });
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("supports Vault SKU search, review listing, posting and claiming", async () => {
    mocks.vault.mockReturnValue(true);
    expect((await GET(new NextRequest("https://cosmo.test/reviews?action=products&search=SKU"), params()))?.status).toBe(200);
    expect((await GET(new NextRequest(url), params()))?.status).toBe(200);
    expect((await POST(request(review), params()))?.status).toBe(200);
    expect((await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "50", page: 1 }), params()))?.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("merchant_reviews.manage");
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("limits product search to the authenticated company and selected store", async () => {
    const response = await GET(new NextRequest("https://cosmo.test/reviews?action=products&search=OTHER"), params());
    expect(await response!.json()).toEqual({ products: [{ id: productItemId, sku: "OTHER-SKU", title: "Other product", variant: null }], truncated: false });
    expect(mocks.products).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: "company", companyLocationId: "store" }), take: 51 }));
    expect(mocks.order).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: orderId, companyId: "company", deliveryCompleteAt: { not: null } }) }));
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("requires review permissions before searching", async () => {
    mocks.permission.mockResolvedValue({ ok: false, error: "Forbidden", status: 403 });
    expect((await GET(new NextRequest("https://cosmo.test/reviews?action=products&search=OTHER"), params()))?.status).toBe(403);
    expect(mocks.order).not.toHaveBeenCalled();
    expect(mocks.products).not.toHaveBeenCalled();
  });

  it("rejects an order outside the viewer's eligible company orders", async () => {
    mocks.order.mockResolvedValue(null);
    expect((await POST(request(review), params()))?.status).toBe(400);
    expect(mocks.product).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("revalidates the chosen product against the store before a submission", async () => {
    mocks.product.mockResolvedValue(null);
    expect((await POST(request(review), params()))?.status).toBe(400);
    expect(mocks.product).toHaveBeenCalledWith(expect.objectContaining({ where: { id: productItemId, companyId: "company", companyLocationId: "store" } }));
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("requires an explicitly selected product", async () => {
    expect((await POST(request(review, "https://cosmo.test/reviews"), params()))?.status).toBe(400);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("filters non-Shopify IDs and missing SKUs from results", async () => {
    mocks.products.mockResolvedValue([{ id: "erp", sku: "ERP", shopifyProductId: "erp-123" }, { id: "empty", sku: "", shopifyProductId: "123" }]);
    const response = await GET(new NextRequest("https://cosmo.test/reviews?action=products&search=product"), params());
    expect((await response!.json()).products).toEqual([]);
  });

  it("posts for the selected product and records a null invoice item plus the SKU", async () => {
    const response = await POST(request(review), params());
    expect(await response!.json()).toEqual({ reviewId: "52", status: "submitted" });
    expect(mocks.post).toHaveBeenCalledWith("key", expect.objectContaining({ product_id: 987, content: "Good product" }), "203.0.113.42");
    expect(mocks.complete).not.toHaveBeenCalled();
    const insert = mocks.execute.mock.calls[0];
    expect(insert[5]).toBeNull();
    expect(insert[0].join("")).toContain('"manualProductKey","sku"');
    expect(insert).toContain(`${orderId}:store:987`);
    expect(insert).toContain("OTHER-SKU");
    expect(insert).toContain("Other product");
    expect(insert).toContain("Good product");
    expect(insert).toContain("customer@example.com");
    expect(insert).toContain("assigned-merchant");
  });

  it("claims for the chosen product without posting another review", async () => {
    const response = await POST(request({ action: "claim", reason: "Customer confirmed this review", reviewId: "50", page: 1 }), params());
    expect(await response!.json()).toEqual({ reviewId: "50", status: "claimed" });
    expect(mocks.list).toHaveBeenCalledWith("key", 987, 1);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("allows edited reviewer details for another SKU with full-name display", async () => {
    const response = await POST(request({ ...review, name: "Another Reviewer", email: "another@example.com", customer_display_name: "first_name_last_name" }), params());
    expect(response?.status).toBe(200);
    expect(mocks.post).toHaveBeenCalledWith("key", expect.objectContaining({ name: "Another Reviewer", email: "another@example.com", customer_display_name: "first_name_last_name" }), "203.0.113.42");
  });

  it("shows reviews already claimed through either workflow with their claimant", async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ reviewId: "50", claimedBy: "Naduni" }]);
    const response = await GET(new NextRequest(url), params());
    expect((await response!.json()).reviews).toEqual([
      expect.objectContaining({ id: "50", claimedBy: "Naduni" }),
      expect.objectContaining({ id: "51", claimedBy: null }),
    ]);
    expect(mocks.query.mock.calls[1][0].join("")).not.toContain("lineItemId");
  });

  it("prevents a concurrent claim or a second submission for the same order/product", async () => {
    mocks.execute.mockResolvedValue(0);
    expect((await POST(request(review), params()))?.status).toBe(409);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("restores the saved manual selection status", async () => {
    mocks.query.mockResolvedValue([{ status: "claimed", reviewId: "50", claimedBy: "Naduni" }]);
    const response = await GET(new NextRequest(url), params());
    expect((await response!.json()).current).toEqual({ status: "claimed", reviewId: "50", claimedBy: "Naduni" });
    expect(mocks.query.mock.calls[0]).toContain(`${orderId}:store:987`);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
