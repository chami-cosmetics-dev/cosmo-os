import { describe, expect, it } from "vitest";
import { assembleRows, type PreviewWarehouse } from "./assemble";
import type { MonthSales } from "./live-sales";
const site: PreviewWarehouse = {
  warehouse: "Shop",
  warehouseId: "site-shop",
  instanceId: "site",
  instanceName: "ERP",
  type: "Shop",
};
const snapshot = {
  instanceId: site.instanceId,
  products: [
    {
      sku: "A_1",
      erpSku: "A-1",
      name: "A",
      brand: "",
      supplier: "",
      base: "A",
      version: "v",
      priority: "Low" as const,
      allowed: "Yes" as const,
      levels: [{ index: 0, current: 6 }],
    },
  ],
  warehouses: [{ id: site.warehouseId, valid: true }],
};
const months = () =>
  Array.from({ length: 3 }, () => new Map<string, MonthSales>());
describe("live ROP inputs", () => {
  it("joins ERP stock units using the resolved ERP code and preserves an actual zero", () => {
    const data = months();
    data[1].set(JSON.stringify(["A-1", "Shop"]), {
      sku: "A-1",
      warehouse: "Shop",
      units: 0,
      movement: true,
    });
    const [row] = assembleRows(snapshot, [site], data);
    expect(row).toMatchObject({
      sku: "A_1",
      current: 6,
      sales: [0, 0, 0],
      movement: true,
    });
  });
  it("uses only the item's ERP warehouses, including items without a reorder row", () => {
    expect(() => assembleRows(snapshot, [site], [])).toThrow("Three completed");
    const product = snapshot.products[0];
    const other = { ...site, instanceId: "erp2", warehouseId: "erp2-shop" };
    expect(
      assembleRows(snapshot, [site, other], months()).map((r) => r.warehouseId),
    ).toEqual([site.warehouseId]);
    expect(
      assembleRows({ ...snapshot, products: [] }, [site], months()),
    ).toEqual([]);
    expect(
      assembleRows(
        { ...snapshot, products: [{ ...product, levels: [] }] },
        [site],
        months(),
      )[0],
    ).toMatchObject({ current: null, sales: [0, 0, 0], sourceIssue: "" });
  });
});
