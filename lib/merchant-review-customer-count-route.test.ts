import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), vault: vi.fn(), config: vi.fn(), catalog: vi.fn(), product: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/trustshop", () => ({ trustShopConfig: mocks.config, TrustShopRequestError: class extends Error {} }));
vi.mock("@/lib/trustshop-review-count-data", () => ({ reviewCountCatalog: mocks.catalog, isReviewCountProduct: mocks.product, reviewCountPage: mocks.page }));
import { GET } from "@/app/api/admin/merchant-reviews/summary/customer-count/route";
const get = (extra = "") => GET(new NextRequest(`https://cosmo.test/count?from=2026-11-01&to=2026-11-30${extra}`));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue({ ok: true, context: { user: { companyId: "company" } } });
  mocks.config.mockResolvedValue({ token: "secret", locationId: "store" });
  mocks.catalog.mockResolvedValue({ productIds: [123], storeLocationId: "store" });
  mocks.product.mockResolvedValue(true);
  mocks.page.mockResolvedValue({ reviewIds: ["id"], hasMore: true, fingerprint: "hash" });
});
describe("Customer count API access", () => {
  it("only exposes catalog IDs for the authenticated company/store and never the integration key", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ productIds: [123], storeLocationId: "store" });
    expect(mocks.catalog).toHaveBeenCalledWith("company", "store");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("checks product scope before fetching the requested provider page", async () => {
    expect((await get("&productId=123&page=2")).status).toBe(200);
    expect(mocks.product).toHaveBeenCalledWith("company", "store", 123);
    expect(mocks.page).toHaveBeenCalledWith("secret", 123, 2, { from: "2026-11-01", to: "2026-11-30" });
    mocks.page.mockClear(); mocks.product.mockResolvedValue(false);
    expect((await get("&productId=999")).status).toBe(404);
    expect(mocks.page).not.toHaveBeenCalled();
  });
  it("counts Vault products using its configured store", async () => {
    mocks.vault.mockReturnValue(true);
    mocks.permission.mockResolvedValue({ ok: true, context: { user: { companyId: "vault-company" } } });
    mocks.config.mockResolvedValue({ token: "vault-secret", locationId: "vault-store" });
    expect((await get()).status).toBe(200);
    expect(mocks.catalog).toHaveBeenCalledWith("vault-company", "vault-store");
  });
  it("rejects permission failures and missing companies before provider access", async () => {
    mocks.permission.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    expect((await get()).status).toBe(403);
    mocks.permission.mockResolvedValue({ ok: true, context: { user: {} } }); expect((await get()).status).toBe(403);
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.page).not.toHaveBeenCalled();
  });
  it.each(["&productId=sku", "&productId=0", "&productId=9007199254740993", "&page=1001", "&page=0", "&from=2026-11-31"])("rejects malformed parameters %s", async (extra) => {
    expect((await get(extra)).status).toBe(400);
    expect(mocks.config).not.toHaveBeenCalled();
  });
  it("returns failures rather than zero or partial counts and does not leak errors", async () => {
    mocks.page.mockRejectedValue(new Error("internal secret"));
    const response = await get("&productId=123");
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("internal secret");
  });
});
