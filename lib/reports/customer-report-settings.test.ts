import { beforeEach, expect, it, vi } from "vitest";
import { selectOnlineSummaryMerchants } from "./customer-number-summary";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), canEdit: vi.fn(), vault: vi.fn(), load: vi.fn(), save: vi.fn(), options: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requireAnyPermission: mocks.auth, hasPermission: mocks.canEdit }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/reports/customer-report-settings", () => ({ loadCustomerReportSelection: mocks.load, saveCustomerReportSelection: mocks.save, customerReportMerchantOptions: mocks.options }));
import { GET, PUT } from "@/app/api/admin/contacts/error-numbers/settings/route";
beforeEach(() => {
  vi.resetAllMocks(); mocks.auth.mockResolvedValue({ ok: true, context: { user: { companyId: "company-a" } } });
  mocks.load.mockResolvedValue(null); mocks.options.mockResolvedValue(["DM-General", "Ishadi"]);
  mocks.canEdit.mockReturnValue(false);
});
it("filters columns and every total without mutating the full report", () => {
  const summary = { columns: ["A", "B"], rows: [{ label: "New", counts: [2, 3], total: 5 }, { label: "Grand Total", counts: [2, 3], total: 5 }] };
  expect(selectOnlineSummaryMerchants(summary, null)).toBe(summary);
  expect(selectOnlineSummaryMerchants(summary, ["b"]).rows.map(r => r.total)).toEqual([3, 3]);
  expect(selectOnlineSummaryMerchants(summary, []).rows.map(r => r.total)).toEqual([0, 0]);
  expect(summary.columns).toEqual(["A", "B"]);
});
it("loads company settings with read-only access", async () => {
  const response = await GET();
  expect(await response.json()).toEqual({ merchants: ["DM-General", "Ishadi"], selected: null, canEdit: false });
  expect(mocks.load).toHaveBeenCalledWith("company-a");
});
it("saves even an empty selection only for the authenticated company", async () => {
  const response = await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ selected: [], companyId: "company-b" }) }));
  expect(response.status).toBe(200);
  expect(mocks.auth).toHaveBeenCalledWith(["contacts.master.manage", "contacts.manage"]);
  expect(mocks.save).toHaveBeenCalledWith("company-a", []);
});
it("blocks unauthorized saves and Vault access", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
  expect((await PUT(new Request("http://localhost", { method: "PUT" }))).status).toBe(403);
  mocks.vault.mockReturnValue(true);
  expect((await GET()).status).toBe(404);
  expect(mocks.save).not.toHaveBeenCalled();
});
it("rejects malformed selections", async () => {
  expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ selected: [""] }) }))).status).toBe(400);
  expect(mocks.save).not.toHaveBeenCalled();
});
