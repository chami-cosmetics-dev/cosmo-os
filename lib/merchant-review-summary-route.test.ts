import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), vault: vi.fn(), fetch: vi.fn(), saved: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/merchant-review-summary-data", () => ({ fetchMerchantReviewSummary: mocks.fetch }));
vi.mock("@/lib/merchant-review-report-runs", () => ({ loadSavedReviewRun: mocks.saved }));
import { GET } from "@/app/api/admin/merchant-reviews/summary/route";
const get = (query = "from=2026-11-01&to=2026-11-30") => GET(new NextRequest(`https://cosmo.test/api/admin/merchant-reviews/summary?${query}`));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue({ ok: true, context: { user: { companyId: "cosmo" } } });
  mocks.fetch.mockResolvedValue({ rows: [] });
  mocks.saved.mockResolvedValue(null);
});
describe("Review summary API", () => {
  it("reuses a completed saved report without rebuilding data or scanning TrustShop", async () => {
    mocks.saved.mockResolvedValue({ report: { rows: [], customer: { status: "ready", count: 42 } }, checkedAt: new Date("2026-12-14T01:00:00Z") });
    const response = await get();
    expect(await response.json()).toMatchObject({ customer: { count: 42 }, savedAt: "2026-12-14T01:00:00.000Z" });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.saved).toHaveBeenCalledWith("cosmo", { from: "2026-11-01", to: "2026-11-30" });
  });
  it("scopes the report to the authenticated company and disables response caching", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("merchant_reviews.read");
    expect(mocks.fetch).toHaveBeenCalledWith("cosmo", { from: "2026-11-01", to: "2026-11-30" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("loads the report for the authenticated Vault company", async () => {
    mocks.vault.mockReturnValue(true);
    mocks.permission.mockResolvedValue({ ok: true, context: { user: { companyId: "vault-company" } } });
    expect((await get()).status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledWith("vault-company", { from: "2026-11-01", to: "2026-11-30" });
  });
  it("requires permission", async () => {
    mocks.permission.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    expect((await get()).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("requires a company", async () => {
    mocks.permission.mockResolvedValue({ ok: true, context: { user: {} } });
    expect((await get()).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rejects invalid dates before any data query", async () => {
    expect((await get("from=2026-11-31&to=2026-12-01")).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("returns a safe error on database failure rather than a misleading zero report", async () => {
    mocks.fetch.mockRejectedValue(new Error("private database message"));
    const response = await get();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  });
});
