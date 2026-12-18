import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), vault: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requireAnyPermission: mocks.auth }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/reports/error-numbers-data", () => ({ loadErrorNumbersReport: mocks.load }));
vi.mock("@/lib/reports/customer-report-settings", () => ({ loadCustomerReportSelection: async () => null }));
import { POST } from "@/app/api/admin/contacts/error-numbers/route";
const request = (body: object) => new Request("http://localhost/api/admin/contacts/error-numbers", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks(); mocks.vault.mockReturnValue(false);
  mocks.auth.mockResolvedValue({ ok: true, context: { user: { companyId: "company-a" } } });
  mocks.load.mockResolvedValue({ total: 0, onlineCustomers: { columns: [], rows: [] } });
});
it("uses the authenticated company and existing contact read permissions", async () => {
  expect((await POST(request({ from: "2026-12-01", to: "2026-12-15", companyId: "company-b" }))).status).toBe(200);
  expect(mocks.auth).toHaveBeenCalledWith(["contacts.master.read", "contacts.read"]);
  expect(mocks.load).toHaveBeenCalledWith("company-a", "2026-12-01", "2026-12-15", ["123455555", "123456780", "123456789"]);
});
it("blocks Vault and unauthorized requests", async () => {
  mocks.vault.mockReturnValue(true);
  expect((await POST(request({}))).status).toBe(404);
  mocks.vault.mockReturnValue(false); mocks.auth.mockResolvedValue({ ok: false, error: "Forbidden", status: 403 });
  expect((await POST(request({}))).status).toBe(403);
  expect(mocks.load).not.toHaveBeenCalled();
});
it("rejects invalid dates, reversed or oversized periods, and empty numbers", async () => {
  for (const body of [
    { from: "2026-02-30", to: "2026-03-01" }, { from: "2026-12-15", to: "2026-12-01" },
    { from: "2026-01-01", to: "2026-12-31" }, { from: "2026-12-01", to: "2026-12-15", numbers: [] },
  ]) expect((await POST(request(body))).status).toBe(400);
  expect(mocks.load).not.toHaveBeenCalled();
});
