import { expect, it } from "vitest";
import { cosmeticsRopReferences, cosmeticsStockWarehouses, referenceAllocation } from "./shop-rop";
import { assertNoShopReceiptWarehouses, filterStoreAllocationColumns } from "./osf-columns";
import { allocateByRopCoverage } from "./allocate";
import type { OsfResolvedColumn } from "@/lib/osf/column-config";

it("rejects shop receipt destinations while permitting the main warehouse", () => {
  expect(() => assertNoShopReceiptWarehouses(["Main Warehouse - Cosmo"])).not.toThrow();
  expect(() => assertNoShopReceiptWarehouses(["Main Warehouse - Cosmo", "OGF Shop Warehouse - Cosmo"])).toThrow("cannot be created for shop warehouse");
  expect(() => assertNoShopReceiptWarehouses(["Chami ShopWarehouse GCC"])).toThrow("cannot be created for shop warehouse");
});

it("rolls Cosmetics shops into main ROP without making shop PR destinations", () => {
  const columns = ["cosmetics_lk", "cosmo_shop_ogf", "cosmo_shop_pepiliyana", "chami_shop_gcc"].map((key) => ({ key, label: key, active: true, includeInRop: true, erpnextInstanceId: key.startsWith("chami") ? "erp2" : "erp1" })) as OsfResolvedColumn[];
  const references = cosmeticsRopReferences(columns, new Map([["cosmetics_lk", 10], ["cosmo_shop_ogf", 5], ["cosmo_shop_pepiliyana", 5], ["chami_shop_gcc", 99]]));
  expect(references.reduce((sum, row) => sum + row.rop, 0)).toBe(20);
  expect(filterStoreAllocationColumns(columns).map((column) => column.key)).toEqual(["cosmetics_lk"]);
  expect(allocateByRopCoverage(20, [{ key: "cosmetics_lk", rop: 20, stock: 0, priority: 1, warehouseType: "ONLINE" }])).toEqual([{ key: "cosmetics_lk", qty: 20 }]);
  expect(referenceAllocation(references, 18, 0).map((row) => row.qty)).toEqual([10, 5, 3]);
  expect(referenceAllocation(references, 8, 10).map((row) => row.qty)).toEqual([0, 5, 3]);
});

it("counts stock from the same Cosmetics main and shop warehouses used for combined ROP", () => {
  const columns = [
    { key: "cosmetics_lk", active: true, includeInRop: true, erpnextInstanceId: "erp1", warehouses: ["Main Warehouse - Cosmo"] },
    { key: "cosmo_shop_ogf", active: true, includeInRop: true, erpnextInstanceId: "erp1", warehouses: ["OGF Shop Warehouse - Cosmo"] },
    { key: "cosmo_shop_inactive", active: false, includeInRop: true, erpnextInstanceId: "erp1", warehouses: ["Inactive Shop"] },
    { key: "cosmo_shop_other_erp", active: true, includeInRop: true, erpnextInstanceId: "erp2", warehouses: ["Other ERP Shop"] },
  ] as OsfResolvedColumn[];
  expect(cosmeticsStockWarehouses(columns, "erp1")).toEqual(["Main Warehouse - Cosmo", "OGF Shop Warehouse - Cosmo"]);
});
