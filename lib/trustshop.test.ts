import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ locations: vi.fn(), vault: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { companyLocation: { findMany: mocks.locations } } }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
import { listTrustShopReviews, listTrustShopReviewDates, postTrustShopReview, shopifyProductId, trustShopConfig } from "./trustshop";

beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("TrustShop API adapter", () => {
  it("preserves structured provider diagnostics without exposing credentials or unrelated fields", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { code: "PERMISSION_DENIED", message: "Denied Bearer secret-token for person@example.com", payload: "private payload" } }, { status: 403, headers: { "cf-ray": "request-123" } }));
    vi.stubGlobal("fetch", fetcher);
    const error = await postTrustShopReview("secret-token", {}, "203.0.113.42").catch(e => e);
    expect(error).toMatchObject({ status: 403, providerCode: "PERMISSION_DENIED", requestId: "request-123" });
    expect(error.message).toContain("PERMISSION_DENIED");
    expect(error.message).toContain("Denied");
    expect(error.message).not.toContain("secret-token");
    expect(error.message).not.toContain("person@example.com");
    expect(JSON.stringify(error)).not.toContain("private payload");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("handles HTML and empty error bodies without hiding the upstream status", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("<html>private proxy details</html>", { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(listTrustShopReviews("key", 123, 1)).rejects.toThrow("TrustShop request failed (403).");
    await expect(listTrustShopReviews("key", 123, 1)).rejects.toThrow("TrustShop request failed (502).");
  });
  it("returns only IDs and posting dates for counting, discarding customer fields and media", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ id: 123, created_at: "2026-11-10T00:00:00Z", customer: { email: "private@example.test" }, content: "private", medias: ["image"] }] })));
    expect(await listTrustShopReviewDates("key", 456, 1)).toEqual([{ id: "123", createdAt: "2026-11-10T00:00:00Z" }]);
  });
  it("rejects missing or ambiguous provider dates rather than silently dropping reviews", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [{ id: 123, created_at: null }] }));
    vi.stubGlobal("fetch", fetcher);
    await expect(listTrustShopReviewDates("key", 456, 1)).rejects.toThrow("valid posting dates");
    fetcher.mockResolvedValue(Response.json({ data: [{ id: 123, created_at: "2026-11-10T00:00:00" }] }));
    await expect(listTrustShopReviewDates("key", 456, 1)).rejects.toThrow("valid posting dates");
  });
  it("accepts Shopify IDs but rejects ERP IDs and unsafe integers", () => {
    expect(shopifyProductId("gid://shopify/Product/7857484955713")).toBe(7857484955713);
    expect(shopifyProductId("7857484955713")).toBe(7857484955713);
    for (const id of ["erp-LAR32_1", "0", "9007199254740993", "gid://shopify/ProductVariant/123"]) {
      expect(shopifyProductId(id)).toBeNull();
    }
  });

  it("selects Cosmetics.lk within the authenticated company in Cosmo OS", async () => {
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "test-key");
    // Legacy values must not override the authenticated company or selected store.
    vi.stubEnv("TRUSTSHOP_LOCATION_ID", "old-store");
    vi.stubEnv("TRUSTSHOP_COMPANY_ID", "old-company");
    mocks.vault.mockReturnValue(false);
    mocks.locations.mockResolvedValue([{ id: "store" }]);
    await expect(trustShopConfig("company-a")).resolves.toEqual({ token: "test-key", locationId: "store" });
    expect(mocks.locations).toHaveBeenCalledWith({ where: { companyId: "company-a", name: { equals: "Cosmetics.lk", mode: "insensitive" } }, select: { id: true }, take: 2 });
  });

  it("selects only Supplementvault.lk in the authenticated Vault company", async () => {
    mocks.vault.mockReturnValue(true);
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "vault-store-key");
    mocks.locations.mockResolvedValue([{ id: "vault-store" }]);
    await expect(trustShopConfig("vault-company")).resolves.toEqual({ token: "vault-store-key", locationId: "vault-store" });
    expect(mocks.locations).toHaveBeenCalledWith({ where: { companyId: "vault-company", name: { equals: "Supplementvault.lk", mode: "insensitive" } }, select: { id: true }, take: 2 });
  });

  it("never falls back to Cosmetics.lk when the Vault store is missing or duplicated", async () => {
    mocks.vault.mockReturnValue(true);
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "vault-store-key");
    mocks.locations.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "a" }, { id: "b" }]);
    await expect(trustShopConfig("vault-company")).rejects.toThrow("Supplementvault.lk");
    await expect(trustShopConfig("vault-company")).rejects.toThrow("multiple matches");
    expect(mocks.locations).toHaveBeenCalledTimes(2);
  });

  it("rejects a missing company before querying locations", async () => {
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "test-key");
    await expect(trustShopConfig("")).rejects.toThrow("company is required");
    expect(mocks.locations).not.toHaveBeenCalled();
  });

  it("rejects missing and ambiguous store locations without falling back to another company", async () => {
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "test-key");
    mocks.locations.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "one" }, { id: "two" }]);
    await expect(trustShopConfig("company-a")).rejects.toThrow("found none");
    await expect(trustShopConfig("company-a")).rejects.toThrow("multiple matches");
    expect(mocks.locations).toHaveBeenCalledTimes(2);
  });

  it("still requires the deployment's integration key", async () => {
    vi.stubEnv("TRUSTSHOP_INTEGRATION_KEY", "");
    await expect(trustShopConfig("company-a")).rejects.toThrow("integration key is not configured");
    expect(mocks.locations).not.toHaveBeenCalled();
  });

  it("reads documented customer fields and continues through short pages", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ id: 19105, customer: { name: "Customer" }, content: "Review", star: 4 }] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetcher);
    const listing = await listTrustShopReviews("test-key", 123, 2);
    expect(listing.reviews[0]).toMatchObject({ id: "19105", name: "Customer", content: "Review", star: 4, page: 2 });
    expect(listing.hasMore).toBe(true);
    expect(fetcher.mock.calls[0][0]).toContain("product_id=123&sort=newest&per_page=50&current_page=2");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", cache: "no-store", headers: { Authorization: "Bearer test-key" } });
    expect((await listTrustShopReviews("test-key", 123, 3)).hasMore).toBe(false);
  });

  it("posts once and returns the documented review ID", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: { id: 24413 } }));
    vi.stubGlobal("fetch", fetcher);
    const body = { product_id: 123, star: 4, content: "Customer's review", name: "Customer", email: "customer@example.com", customer_display_name: "first_name" };
    expect(await postTrustShopReview("test-key", body, "203.0.113.42")).toEqual({ id: "24413", createdAt: null, providerStatus: null, buyerVerified: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify(body),
      headers: { Authorization: "Bearer test-key", "Content-Type": "application/json", "CF-IPCountry": "LK", "CF-Connecting-IP": "203.0.113.42" } });
  });

  it("never retries a failed POST or exposes the provider response body", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("sensitive provider error", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(postTrustShopReview("test-key", {}, "203.0.113.42")).rejects.toThrow("TrustShop request failed (503)");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps non-media reviewer metadata and discards images and raw API fields", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ id: 10, title: "Title", content: "Text", star: 5,
      customer: { name: "Reviewer", md5_email: "email-hash" }, created_at: "2026-12-01T08:00:00Z", customer_display_name: "first_name",
      status: "approve", buyer_verification: true, medias: [{ url: "https://example.com/image.jpg" }], image_url: "https://example.com/image.jpg" }] })));
    const result = await listTrustShopReviews("key", 123, 1);
    expect(result.reviews[0]).toEqual({ id: "10", title: "Title", content: "Text", star: 5, name: "Reviewer", email: null, emailHash: "email-hash",
      createdAt: "2026-12-01T08:00:00Z", displayName: "first_name", providerStatus: "approve", buyerVerified: true, page: 1 });
    expect(JSON.stringify(result)).not.toContain("image.jpg");
  });
});
