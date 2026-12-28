import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ orders: vi.fn(), contacts: vi.fn(), phones: vi.fn(), users: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { order: { findMany: mocks.orders }, contactMaster: { findMany: mocks.contacts }, contactPhone: { findMany: mocks.phones }, user: { findMany: mocks.users }, $queryRaw: vi.fn(async () => []) } }));
vi.mock("@/lib/merchant-groups", () => ({ buildCouponToMerchantMap: () => new Map(), buildResignedCouponMap: () => new Map(), getMerchantGroupUserMap: async () => new Map(), resignedMerchantUserWhere: (companyId: string) => ({ companyId }) }));
vi.mock("@/lib/reports/order-dump", () => ({ resolveDumpMerchantName: () => "Merchant" }));
vi.mock("@/lib/order-sms-resolvers", () => ({ resolveShippingPhone: (order: { customerPhone: string }) => order.customerPhone, resolveCustomerPhone: (order: { customerPhone: string }) => order.customerPhone }));
vi.mock("@/lib/order-merchant-coupon", () => ({ getMerchantCouponCode: () => "" }));
vi.mock("@/lib/order-discount-coupon", () => ({ getOrderDiscountCouponCode: () => "" }));
import { loadErrorNumbersReport } from "./error-numbers-data";
const order = (id: string, phone: string, sourceName = "pos") => ({ id, name: id, createdAt: new Date("2026-12-05T00:00:00Z"), customerPhone: phone, sourceName, erpnextWarehouse: "Shop Warehouse - LWK", fulfillmentStage: "DELIVERED", financialStatus: "paid", customer: null });
beforeEach(() => { vi.resetAllMocks(); mocks.users.mockResolvedValue([]); mocks.contacts.mockResolvedValue([]); mocks.phones.mockResolvedValue([]); });
it("uses CRM registration and alternate numbers, includes online orders, and limits error filters to the error sheet", async () => {
  mocks.orders.mockResolvedValue([order("1", "0771234567"), order("2", "0777654321"), order("3", "0777654321", "web"), order("4", "123455555")]);
  mocks.contacts.mockResolvedValue([{ id: "a", createdAt: new Date("2026-11-01T00:00:00Z"), phoneNumber: "0771234567", phones: [{ phoneNumber: "0777654321" }] }]);
  const report = await loadErrorNumbersReport("company-a", "2026-12-01", "2026-12-15", ["123455555"]);
  expect(report.total).toBe(1);
  expect(report.outletCustomers.rows[0].total).toBe(1);
  expect(report.onlineCustomers.rows[0].total).toBe(1);
  expect(mocks.orders.mock.calls[0][0].where).toEqual({ companyId: "company-a", createdAt: { gte: new Date("2026-11-30T18:30:00Z"), lte: new Date("2026-12-15T18:29:59.999Z") } });
  expect(mocks.contacts.mock.calls[0][0].where.companyId).toBe("company-a");
});
it("continues beyond 1000 invoices and does not treat a different company's customer as a match", async () => {
  mocks.orders.mockResolvedValueOnce(Array.from({ length: 1000 }, (_, i) => order(String(i), "0771234567")))
    .mockResolvedValueOnce([{ ...order("1000", "0777654321", "web"), customer: { id: "foreign", companyId: "company-b", createdAt: new Date("2020-01-01") } }]);
  const report = await loadErrorNumbersReport("company-a", "2026-12-01", "2026-12-15", ["123455555"]);
  expect(mocks.orders).toHaveBeenCalledTimes(2);
  expect(mocks.orders.mock.calls[1][0]).toMatchObject({ cursor: { id: "999" }, skip: 1 });
  expect(report.outletCustomers.rows.at(-1)?.total).toBe(1);
  expect(report.onlineCustomers.rows.find(r => r.label === "Unmatched Customers")?.total).toBe(1);
});
