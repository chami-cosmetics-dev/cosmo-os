import { describe, expect, it } from "vitest";
import { buildErrorNumbersReport, type ErrorNumberInvoice } from "./error-numbers";

const invoice = (id: string, changes: Partial<ErrorNumberInvoice> = {}): ErrorNumberInvoice => ({
  id, invoice: id, erpInvoice: id, date: "2026-12-01", customerPhone: "123455555",
  shippingPhone: "123455555", warehouse: "Shop Warehouse - LWK", merchant: "Semini", pos: true, status: "Completed", ...changes,
});
describe("error number report", () => {
  it("counts invoices once with inclusive daily columns and hierarchical totals", () => {
    const report = buildErrorNumbersReport([invoice("1"), invoice("1"), invoice("2", { merchant: "Naduni", date: "2026-12-02" })], "2026-12-01", "2026-12-02");
    expect(report.total).toBe(2);
    expect(report.rows.find(r => r.level === "outlet")).toMatchObject({ label: "OGF Shop Warehouse - Cosmo", counts: [1, 1], total: 2 });
    expect(report.rows.at(-1)?.counts).toEqual([1, 1]);
    expect(report.details).toHaveLength(2);
  });
  it("classifies shipping phone, not customer phone, and excludes non-POS, voids, returns and out-of-range invoices", () => {
    const report = buildErrorNumbersReport([
      invoice("1", { shippingPhone: "0771234567" }), invoice("2", { pos: false }),
      invoice("3", { status: "voided" }), invoice("4", { status: "Returned to Store" }),
      invoice("5", { date: "2026-11-30" }), invoice("6", { date: "2026-12-03" }),
      invoice("7", { shippingPhone: "+94 123455555", customerPhone: "0771234567" }),
    ], "2026-12-01", "2026-12-02");
    expect(report.total).toBe(1);
    expect(report.rows[0].label).toBe("771234567");
  });
  it("supports custom numbers and empty reports", () => {
    expect(buildErrorNumbersReport([invoice("1")], "2026-12-01", "2026-12-01", ["999999999"]).total).toBe(0);
    expect(buildErrorNumbersReport([], "2026-12-01", "2026-12-01").rows).toHaveLength(1);
  });
});
