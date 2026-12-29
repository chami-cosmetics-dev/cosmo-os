import { describe, expect, it } from "vitest";

import {
  buildVaultMainRows,
  COSMO_HEADERS_MUST_ABSENT,
  excelColumnLetter,
  vaultColumnDefs,
  vaultOsfSubtotalColumn,
  type VaultWorkbookInput,
} from "@/lib/vault-osf/build-workbook";
import type { VaultBusinessUnit } from "@/lib/vault-osf/types";

const units: VaultBusinessUnit[] = [
  {
    key: "sv",
    label: "SV",
    erpInstanceId: "e1",
    erpCompany: "SupplementVault.lk",
    warehouses: ["Main Warehouse - SV-1"],
    sortOrder: 10,
  },
  {
    key: "ori",
    label: "ORI",
    erpInstanceId: "e2",
    erpCompany: "Origins (PVT) LTD",
    warehouses: ["Main Warehouse - Origins"],
    sortOrder: 20,
  },
  {
    key: "ae",
    label: "AE",
    erpInstanceId: "e2",
    erpCompany: "AE (PVT) LTD",
    warehouses: ["Main Warehouse - AE"],
    sortOrder: 30,
  },
];

function input(over: Partial<VaultWorkbookInput> = {}): VaultWorkbookInput {
  return {
    catalog: [
      {
        sku: "NW004-2",
        variantSku: "NW004-2",
        barcode: "733739006851",
        itemName: "Now Vitamin C 1000mg 100 Tablets",
        brand: "Now",
        category: "Vitamins",
        country: "USA",
        countryClaimType: null,
        priorityStatus: "Top Priority brand & product",
      },
    ],
    units,
    asOfDate: "2026-09-07",
    binMap: new Map([
      ["Main Warehouse - SV-1::NW004-2", 6],
      ["Main Warehouse - Origins::NW004-2", 5],
      ["Main Warehouse - AE::NW004-2", 8],
    ]),
    sales: new Map([
      [
        "NW004-2",
        {
          "2026-06": {
            sv: { qty: 20, source: "erp" },
            ori: { qty: 5, source: "erp" },
            ae: { qty: 21, source: "erp" },
          },
        },
      ],
    ]),
    purchases: new Map(),
    prices: new Map([["NW004-2", { mrp: 9500, discountPercent: 10, discountedPrice: 8550, wholesale: 7000 }]]),
    latest: new Map([["NW004-2", { rate: 5600, supplier: "Maiso Franceise", date: "2026-08-01" }]]),
    rops: new Map([["NW004-2", { sv: 9.152, ori: 19.448, ae: 28.6 }]]),
    ...over,
  };
}

describe("vault OSF workbook", () => {
  it("omits Cosmo-only and dropped sample columns", () => {
    const headers = vaultColumnDefs(units, "2026-09-07").map((d) => d.header);
    for (const h of COSMO_HEADERS_MUST_ABSENT) {
      expect(headers).not.toContain(h);
    }
    expect(headers).not.toContain("ERP1 Priority");
    expect(headers.filter((h) => h === "SV").length).toBeGreaterThan(1);
  });

  it("computes stock, max sale, AVE, signed reorder; blank ROP stays blank", () => {
    const rows = buildVaultMainRows(input());
    const row = rows[0]!;
    expect(row.variantSku).toBe("NW004-2");
    expect(row.sku).toBe("NW004");
    expect(row.stockTotal).toBe(19);
    // stock 19 / ROP (9.152+19.448+28.6=57.2) → 33.22%
    expect(row.stockRatio).toBe(33.22);
    expect(row["sales:2026-06:total"]).toBe(46);
    expect(row.maxSale).toBe(46);
    // Only June has sales → AVE = 46/1
    expect(row.ave).toBe(46);
    expect(row["reorder:sv"]).toBeCloseTo(3.152, 3);
    expect(row.mrp).toBe(9500);
    expect(row.wholesale).toBe(7000);
    expect(row.discountedPrice).toBe(8550);

    const blankRop = buildVaultMainRows(input({ rops: new Map() }))[0]!;
    expect(blankRop["rop:sv"]).toBeNull();
    expect(blankRop["reorder:sv"]).toBeNull();
    expect(blankRop.ropTotal).toBeNull();
    expect(blankRop.stockRatio).toBeNull();
  });

  it("leaves April sales blank when no ERP/import cell", () => {
    const row = buildVaultMainRows(input())[0]!;
    expect(row["sales:2026-04:total"]).toBeNull();
    expect(row["purchQty:2026-06"]).toBeNull();
  });

  it("orders identity then ROP, stock, sales, purchases, pricing, derived, reorder, supplier", () => {
    const defs = vaultColumnDefs(units, "2026-09-07");
    const identity = defs.slice(0, 9).map((d) => d.key);
    expect(identity).toEqual([
      "variantSku",
      "sku",
      "brand",
      "itemName",
      "barcode",
      "category",
      "priorityStatus",
      "country",
      "countryClaimType",
    ]);
    expect(defs[0]!.header).toBe("Variant SKU");
    expect(defs[1]!.header).toBe("Common SKU");

    const keys = defs.map((d) => d.key);
    const idx = (k: string) => keys.indexOf(k);
    expect(idx("rop:sv")).toBeLessThan(idx("stock:sv"));
    expect(idx("stockTotal")).toBeLessThan(idx("stockRatio"));
    expect(idx("stockRatio")).toBeLessThan(idx("sales:2026-04:total"));
    expect(defs[idx("stockRatio")]!.header).toBe("Stock Ratio");
    expect(idx("note")).toBe(idx("stockRatio") + 1);
    expect(defs[idx("note")]!.header).toBe("Note");
    expect(idx("note")).toBeLessThan(idx("sales:2026-04:total"));
    expect(idx("sales:2026-09:total")).toBeLessThan(idx("purchQty:2026-04"));
    expect(idx("purchValue:2026-09")).toBeLessThan(idx("mrp"));
    expect(idx("discountedPrice")).toBeLessThan(idx("maxSale"));
    expect(idx("ave")).toBeLessThan(idx("reorder:sv"));
    expect(idx("reorderTotal")).toBeLessThan(idx("targetPurchaseRate"));
    expect(idx("targetPurchaseRate")).toBeLessThan(idx("latestPrice"));
    expect(defs[idx("targetPurchaseRate")]!.header).toBe("Target Purchase Rate");
    expect(idx("latestSupplier")).toBeLessThan(idx("supplier1"));
    expect(idx("supplier1")).toBeLessThan(idx("supplier1Price"));
    expect(idx("supplier2")).toBeLessThan(idx("supplier2Price"));

    const firstPurch = idx("purchQty:2026-04");
    expect(defs[firstPurch]!.header).toBe("April 2026 Purchase Qty");
    expect(defs[firstPurch + 1]!.header).toBe("April 2026 Purchase Total");
    expect(defs[firstPurch]!.section).toBe("Purchases");
    expect(defs[firstPurch]!.band).toBe("purchase");
    expect(defs[idx("sales:2026-04:total")]!.section).toBe("Sales");
    expect(defs[idx("sales:2026-04:total")]!.band).toBe("sales");
  });

  it("marks numeric columns for SUBTOTAL and maps Excel letters", () => {
    expect(excelColumnLetter(1)).toBe("A");
    expect(excelColumnLetter(9)).toBe("I");
    expect(excelColumnLetter(27)).toBe("AA");
    expect(vaultOsfSubtotalColumn("rop:sv")).toBe(true);
    expect(vaultOsfSubtotalColumn("stockTotal")).toBe(true);
    expect(vaultOsfSubtotalColumn("stockRatio")).toBe(false);
    expect(vaultOsfSubtotalColumn("sales:2026-06:total")).toBe(true);
    expect(vaultOsfSubtotalColumn("variantSku")).toBe(false);
    expect(vaultOsfSubtotalColumn("latestSupplier")).toBe(false);
    expect(vaultOsfSubtotalColumn("targetPurchaseRate")).toBe(true);
    expect(vaultOsfSubtotalColumn("supplier1")).toBe(false);
    expect(vaultOsfSubtotalColumn("supplier1Price")).toBe(true);
    expect(vaultOsfSubtotalColumn("supplier2Price")).toBe(true);
  });

  it("writes Target Purchase Rate from profile map", () => {
    const row = buildVaultMainRows(
      input({
        targetPurchaseRates: new Map([["NW004-2", 4200.5]]),
      }),
    )[0]!;
    expect(row.targetPurchaseRate).toBe(4200.5);
    expect(buildVaultMainRows(input())[0]!.targetPurchaseRate).toBeNull();
  });

  it("writes the SKU note and leaves missing notes blank", () => {
    const row = buildVaultMainRows(
      input({ notes: new Map([["NW004-2", "Hold until January"]]) }),
    )[0]!;
    expect(row.note).toBe("Hold until January");
    expect(buildVaultMainRows(input())[0]!.note).toBeNull();
    expect(vaultOsfSubtotalColumn("note")).toBe(false);
  });

  it("writes Supplier 1 / Supplier 2 name and price from ranked invoice suppliers", () => {
    const row = buildVaultMainRows(
      input({
        rankedSuppliersBySku: new Map([
          [
            "NW004-2",
            [
              { value: 4800, supplier: "Acme", date: "2026-08-01" },
              { value: 5100, supplier: "Beta Co", date: "2026-08-10" },
            ],
          ],
        ]),
      }),
    )[0]!;
    expect(row.latestSupplier).toBe("Maiso Franceise");
    expect(row.supplier1).toBe("Acme");
    expect(row.supplier1Price).toBe(4800);
    expect(row.supplier2).toBe("Beta Co");
    expect(row.supplier2Price).toBe(5100);
  });

  it("blanks Supplier 2 when only one ranked supplier exists", () => {
    const row = buildVaultMainRows(
      input({
        rankedSuppliersBySku: new Map([
          ["NW004-2", [{ value: 4800, supplier: "Acme", date: "2026-08-01" }]],
        ]),
      }),
    )[0]!;
    expect(row.supplier1).toBe("Acme");
    expect(row.supplier1Price).toBe(4800);
    expect(row.supplier2).toBeNull();
    expect(row.supplier2Price).toBeNull();
  });
});
