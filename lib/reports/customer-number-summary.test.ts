import { expect, it } from "vitest";
import { buildCustomerNumberSummaries, type CustomerNumberInvoice } from "./customer-number-summary";
const invoice = (id: string, changes: Partial<CustomerNumberInvoice> = {}): CustomerNumberInvoice => ({
  id, invoice: id, erpInvoice: id, date: "2026-12-01", customerPhone: "0771234567", shippingPhone: "0771234567",
  warehouse: "Shop Warehouse - LWK", merchant: "Semini", pos: true, status: "Completed",
  customerKey: "contact:a", customerAddedOn: "2026-12-01", ...changes,
});
const build = (invoices: CustomerNumberInvoice[]) => buildCustomerNumberSummaries(invoices, "2026-12-01", "2026-12-15");
it("counts a new customer only once despite Monday and Friday invoices", () => {
  const report = build([invoice("1"), invoice("2", { date: "2026-12-05" })]).outletCustomers;
  expect(report.rows.find(r => r.label === "New Customers")?.total).toBe(1);
  expect(report.rows.find(r => r.label === "Existing Customers")?.total).toBe(0);
  expect(report.rows.at(-1)?.total).toBe(1);
});
it("counts once per outlet or merchant and keeps the registration classification stable", () => {
  const report = build([invoice("1", { customerAddedOn: "2026-11-30" }), invoice("2", { warehouse: "Shop Warehouse - Chami" }),
    invoice("3", { pos: false }), invoice("4", { pos: false }), invoice("5", { pos: false, merchant: "Dulshi" })]);
  expect(report.outletCustomers.rows[0].total).toBe(2);
  expect(report.onlineCustomers.rows[0].total).toBe(2);
  expect(report.onlineCustomers.rows.at(-1)?.counts).toEqual([1, 1]);
});
it("counts each placeholder invoice in Foreign or New even if its contact predates the range", () => {
  const report = build([
    invoice("1", { customerPhone: "123455555", customerAddedOn: "2020-01-01" }),
    invoice("2", { customerPhone: "+94 123455555", customerAddedOn: "2020-01-01" }),
    invoice("3", { customerPhone: "123456789", customerAddedOn: "2020-01-01" }),
    invoice("4", { customerPhone: "123456789", customerAddedOn: "2020-01-01" }),
  ]).outletCustomers;
  expect(report.rows.map(r => r.total)).toEqual([0, 2, 2, 4]);
});
it("excludes voids, returns and invoices outside the range", () => {
  const report = build([invoice("1", { status: "voided" }), invoice("2", { status: "Returned to Store" }),
    invoice("3", { date: "2026-11-30" }), invoice("4", { date: "2026-12-16" }), invoice("5", { date: "2026-12-15" })]);
  expect(report.outletCustomers.rows.at(-1)?.total).toBe(1);
});
it("does not assume unmatched or later-registered customers are new", () => {
  const report = build([invoice("1", { customerAddedOn: null }), invoice("2", { customerKey: "b", customerAddedOn: "2026-12-16" })]).outletCustomers;
  expect(report.rows.find(r => r.label === "Unmatched Customers")?.total).toBe(2);
  expect(report.rows.find(r => r.label === "New Customers")?.total).toBe(0);
});
it("includes totals for empty online summaries and all standard outlets", () => {
  const report = build([]);
  expect(report.outletCustomers.columns).toHaveLength(7);
  expect(report.onlineCustomers.rows.at(-1)).toEqual({ label: "Grand Total", counts: [], total: 0 });
});
it("keeps Cool Planet under its standard column instead of adding a duplicate", () => {
  const summary = build([invoice("1", { warehouse: "Shop Warehouse - MNK" }), invoice("2", { warehouse: "Cool Planet Nugegoda Shop Warehouse - Cosmo" })]).outletCustomers;
  expect(summary.columns).toHaveLength(7);
  expect(summary.rows.at(-1)?.counts[0]).toBe(1);
});
it("counts a customer visiting both Nittambuwa warehouses once under Nittambuwa Shop", () => {
  const summary = build([
    invoice("1", { warehouse: "Shop Warehouse - SPK" }),
    invoice("2", { warehouse: "Nittambuwa Shop Warehouse - Cosmo" }),
  ]).outletCustomers;
  expect(summary.columns).not.toContain("Shop Warehouse - SPK");
  expect(summary.rows.at(-1)?.counts[summary.columns.indexOf("Nittambuwa Shop")]).toBe(1);
});
it("includes unassigned online invoices in DM-General and deduplicates across both labels", () => {
  const summary = build([invoice("1", { pos: false, merchant: "" }), invoice("2", { pos: false, merchant: "DM-General" })]).onlineCustomers;
  expect(summary.columns).toEqual(["DM-General"]);
  expect(summary.rows.at(-1)?.total).toBe(1);
});
