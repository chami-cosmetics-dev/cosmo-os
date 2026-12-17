import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: m.auth }));
vi.mock("@/lib/page-data/abandoned-orders", () => ({ fetchAbandonedOrdersPageData: m.page }));
import { GET } from "@/app/api/admin/abandoned-orders/export/route";
const item = (id: number, date = "2026-11-15T00:00:00Z") => ({ shopifyCheckoutId: `checkout-${id}`, abandonedAt: date, customerName: `Customer ${id}`, currency: "LKR", followUpStatus: "pending" });
const request = () => new NextRequest("https://app.test/api/admin/abandoned-orders/export");
beforeEach(() => { vi.resetAllMocks(); m.auth.mockResolvedValue({ ok: true, context: { user: { companyId: "company" } } }); });
it("exports historical rows beyond the first 1000 with the same company and filters", async () => {
  m.page.mockResolvedValueOnce({ items: Array.from({ length: 1000 }, (_, i) => item(i)), pagination: { total: 1001 } })
    .mockResolvedValueOnce({ items: [item(1000, "2026-10-01T00:00:00Z")], pagination: { total: 1001 } });
  const result = await GET(new NextRequest("https://app.test/export?from=2026-01-01&to=2026-11-30&status=pending&search=Customer"));
  expect(result.status).toBe(200);
  const csv = await result.text();
  expect(csv).toContain("checkout-1000");
  expect(csv).toContain("2026-10-01");
  expect(csv.match(/checkout-\d+/g)).toHaveLength(1001);
  const first = m.page.mock.calls[0][0];
  expect(m.page.mock.calls[1][0]).toEqual({ companyId: "company", filters: { ...first.filters, page: 2 } });
  expect(first.filters).toMatchObject({ page: 1, limit: 1000, search: "Customer", followUpStatus: ["pending"] });
});
it("stops after an exact full page when all rows were exported", async () => {
  m.page.mockResolvedValue({ items: Array.from({ length: 1000 }, (_, i) => item(i)), pagination: { total: 1000 } });
  expect((await GET(request())).status).toBe(200); expect(m.page).toHaveBeenCalledTimes(1);
});
it("does not return a partial success if a later page disappears", async () => {
  m.page.mockResolvedValueOnce({ items: [item(1)], pagination: { total: 2 } }).mockResolvedValueOnce({ items: [], pagination: { total: 1 } });
  expect((await GET(request())).status).toBe(409);
});
it("checks export permission before reading checkout data", async () => {
  m.auth.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
  expect((await GET(request())).status).toBe(403); expect(m.page).not.toHaveBeenCalled();
});
