import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), vault: vi.fn(), retrieve: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.auth }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("./report", () => ({ retrieveReport: mocks.retrieve }));
vi.mock("./workbook", () => ({ buildMetaWorkbook: mocks.build }));
vi.mock("./catalog", () => ({ populateCatalogPrices: vi.fn() }));
import { GET, POST } from "@/app/api/admin/meta-ads-report/route";
const input = { account: "act_123", from: "2026-11-01", to: "2026-11-30", summaryFrom: "2026-11" };
const request = (body = input) => new Request("http://localhost/api/admin/meta-ads-report", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks(); mocks.vault.mockReturnValue(false);
  mocks.auth.mockResolvedValue({ ok: true, context: { user: { companyId: "cosmo" } } });
  vi.stubEnv("META_ACCESS_TOKEN", "secret-token"); vi.stubEnv("META_AD_ACCOUNT_ID", "123");
});
it("blocks Vault, missing permission and unconfigured advertising account access before retrieval", async () => {
  mocks.vault.mockReturnValue(true); expect((await POST(request())).status).toBe(404);
  mocks.vault.mockReturnValue(false); mocks.auth.mockResolvedValue({ ok: false, error: "Forbidden", status: 403 }); expect((await POST(request())).status).toBe(403);
  mocks.auth.mockResolvedValue({ ok: true, context: { user: { companyId: "cosmo" } } }); expect((await POST(request({ ...input, account: "act_456" }))).status).toBe(403);
  expect(mocks.retrieve).not.toHaveBeenCalled();
});
it("returns only account identifiers to the browser and enforces generation permission", async () => {
  mocks.auth.mockResolvedValue({ ok: true, context: { user: {} } });
  expect(await (await GET()).json()).toEqual({ accounts: ["act_123"] });
  expect(mocks.auth).toHaveBeenCalledWith("reports.meta_ads.read");
  mocks.retrieve.mockResolvedValue({ warnings: [] }); mocks.build.mockResolvedValue(Buffer.from("xlsx"));
  const response = await POST(request()); const events = (await response.text()).trim().split("\n").map(s => JSON.parse(s));
  expect(mocks.auth).toHaveBeenCalledWith("reports.meta_ads.generate");
  expect(events.at(-1)).toMatchObject({ type: "complete", filename: "Meta Ads Report 2026-11-01 to 2026-11-30.xlsx" });
  expect(response.headers.get("cache-control")).toContain("no-store");
});
it("does not generate or download an incomplete report and redacts secrets", async () => {
  mocks.retrieve.mockRejectedValue(new Error("Failed secret-token"));
  const response = await POST(request()); const text = await response.text();
  expect(text).toContain('"type":"error"'); expect(text).not.toContain("secret-token");
  expect(mocks.build).not.toHaveBeenCalled(); expect(text).not.toContain('"type":"complete"');
});
