import { expect, it, vi } from "vitest";
import { assignmentSource } from "./assignment-source";
import { assignmentWarehouses, readMonth, readProducts } from "./live";

vi.mock("./live", () => ({assignmentWarehouses: vi.fn(), readMonth: vi.fn(), readProducts: vi.fn()}));

it("includes each configured company's selected warehouses and reads its own catalog and sales", async () => {
  const warehouses = ["first", "second", "excluded"].map(sourceCompanyId => ({
    sourceCompanyId, instanceId: sourceCompanyId + "-erp", warehouseId: sourceCompanyId + "-shop",
    warehouse: "Shop", instanceName: "ERP", company: null, type: "Shop" as const,
  }));
  vi.mocked(assignmentWarehouses).mockResolvedValue(warehouses);
  vi.mocked(readProducts).mockImplementation(async (companyId, instanceId, includeCatalog) => {
    const warehouse = warehouses.find(w => w.sourceCompanyId === companyId)!;
    expect(instanceId).toBe(warehouse.instanceId);
    expect(includeCatalog).toBe(true);
    const item = {sku: companyId, name: companyId, brand: "", base: companyId};
    return {instanceId, catalogItems: [item], warehouses: [{id: warehouse.warehouseId, valid: true}],
      products: [{...item, erpSku: item.sku, levels: [], version: "", supplier: "", priority: "Top", allowed: ""}]};
  });
  vi.mocked(readMonth).mockImplementation(async (companyId, instanceId, month, selection) => {
    expect(instanceId).toBe(companyId + "-erp");
    expect(selection).toEqual([companyId + "-shop"]);
    return [{sku: companyId, warehouse: "Shop", units: companyId === "first" ? 2 : 7, movement: true}];
  });
  const {source} = await assignmentSource("2024-11", {
    "first-shop": "Shop", "second-shop": "Shop", "excluded-shop": "Excluded",
  }, {});
  expect(source.rows.map(r => [r.sku, r.warehouseId, r.sales])).toEqual([
    ["first", "first-shop", [2, 2, 2]], ["second", "second-shop", [7, 7, 7]],
  ]);
  expect(source.catalogOnly).toEqual([]);
  expect(readProducts).toHaveBeenCalledTimes(2);
});
