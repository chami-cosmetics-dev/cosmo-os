import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import ExcelJS from "exceljs";

import { buildShopStockTabColumns, type ShopStockStatus } from "@/lib/shop-stock-status/config";
import { buildShopStockStatusWorkbook } from "@/lib/shop-stock-status/workbook";
import { buildCompanyWiseLocations } from "@/lib/stock-health/company-wise";

const company = (key: string, name: string) => ({
  key,
  name,
  type: "online" as const,
  warehouses: [{ erpnextInstanceId: null, warehouse: `Main Warehouse - ${key}`, role: "own" as const }],
  ropColumnKeys: [key],
});

const status: ShopStockStatus = {
  tabs: { shops: [], online: [] },
  columns: buildShopStockTabColumns([company("sv", "SupplementVault.lk"), company("ae", "AE (PVT) LTD")]),
  fetchedAt: "2026-12-11T00:00:00.000Z",
  companyOnly: true,
};

async function sheetNames(input: ShopStockStatus) {
  const { buffer } = await buildShopStockStatusWorkbook(input);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb.worksheets.map((s) => s.name);
}

describe("Shop Stock Status without the Shop / Online split (Vault OS)", () => {
  it("exports company sheets only", async () => {
    expect(await sheetNames(status)).toEqual(["COMPANIES", "NO ROP"]);
    expect(await sheetNames({ ...status, companyOnly: false })).toEqual([
      "SHOP",
      "ONLINE",
      "NO ROP - SHOP",
      "NO ROP - ONLINE",
    ]);
  });

  it("lists each company as a Company row in Stock Health", () => {
    expect(buildCompanyWiseLocations(status).map((l) => `${l.type}: ${l.label}`)).toEqual([
      "Company: SupplementVault.lk",
      "Company: AE (PVT) LTD",
    ]);
  });
});
