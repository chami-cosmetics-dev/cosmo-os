import { describe, it, expect } from "vitest";
import { addSales, type MonthSales, type SaleLine } from "./live-sales";
const sale: SaleLine = {
  posting_date: "2026-10-12",
  company: "Company",
  warehouse: "Shop",
  item_code: "A",
  stock_qty: "6",
  is_return: 0,
  idx: 1,
  name: "invoice",
};
const locations = new Map([["Shop", "Company"]]);
describe("ERP stock-unit sales", () => {
  it("nets signed returns and keeps the original shop movement", () => {
    const totals = new Map<string, MonthSales>();
    addSales(
      [
        sale,
        { ...sale, is_return: 1, stock_qty: -6 },
        { ...sale, warehouse: "Other" },
      ],
      totals,
      locations,
      "2026-10",
    );
    expect([...totals.values()]).toEqual([
      { sku: "A", warehouse: "Shop", units: 0, movement: true },
    ]);
  });
  it("recognises positive return quantities without recording a sale", () => {
    const totals = new Map<string, MonthSales>();
    addSales([{ ...sale, is_return: 1 }], totals, locations, "2026-10");
    expect([...totals.values()][0]).toMatchObject({
      units: -6,
      movement: false,
    });
  });
  it("rejects incomplete data and inconsistent company scope", () => {
    for (const change of [
      { stock_qty: "" },
      { company: "Other" },
      { posting_date: "2026-11-01" },
    ])
      expect(() =>
        addSales([{ ...sale, ...change }], new Map(), locations, "2026-10"),
      ).toThrow();
  });
});
