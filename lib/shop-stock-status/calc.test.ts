import { describe, expect, it } from "vitest";

import {
  buildShopStockRows,
  summarizeShopStockLocation,
  summarizeShopStockLocationByPriority,
  summarizeShopStockDashboardCard,
} from "@/lib/shop-stock-status/calc";
import {
  buildShopStockTabColumns,
  shopStockLocationColumns,
  shopStockBandOf,
  shopStockCardBandOf,
  type ShopStockColumn,
  type ShopStockRow,
} from "@/lib/shop-stock-status/config";
import {
  SEEDED_SHOP_STOCK_COLUMNS,
  SEEDED_SHOP_STOCK_LOCATIONS,
} from "@/lib/shop-stock-status/locations.fixture";
import {
  buildCommonSkuRows,
  parseExcludedSkus,
  type StockHealthItem,
} from "@/lib/stock-health/calc";

const item = (sku: string, priority: string | null, itemName: string | null = null): StockHealthItem => ({
  sku,
  brand: null,
  priority,
  siteStatus: "active",
  itemName,
});

const columns: ShopStockColumn[] = [
  { key: "a", label: "A", warehouses: ["Shop A - X", "Shop A - Y"], ropColumnKeys: ["ra", "ra2"] },
  { key: "b", label: "B", warehouses: ["Shop B - X"], ropColumnKeys: ["rb"] },
  { key: "c", label: "C", warehouses: ["Main - X"], ropColumnKeys: ["rc"] },
];

describe("shopStockBandOf", () => {
  it("fails below 50%, yellow from 50% to 100% inclusive, green above 100%", () => {
    expect(shopStockBandOf(49.9)).toBe("fail");
    expect(shopStockBandOf(50)).toBe("pass");
    expect(shopStockBandOf(100)).toBe("pass");
    expect(shopStockBandOf(100.1)).toBe("full");
  });
});

describe("buildShopStockTabColumns (locations → table columns)", () => {
  const { shops, online } = SEEDED_SHOP_STOCK_COLUMNS;

  it("SHOPS: each shop's own warehouses in display order, then the combined Online column", () => {
    expect(shops.map((c) => c.key)).toEqual([
      "ogf", "cool_planet", "kiribathgoda", "maharagama", "galle", "negombo", "pepiliyana", "online",
    ]);
    expect(shops[0]).toEqual({
      key: "ogf",
      label: "OGF",
      warehouses: ["OGF Shop Warehouse - Cosmo", "Shop Warehouse - LWK"],
      ropColumnKeys: ["cosmo_shop_ogf", "lwk"],
    });
  });

  it("combined Online = every Main Warehouse (online companies + shops' online-only) with the online ROP", () => {
    const combined = shops.at(-1)!;
    expect(combined.label).toBe("Online");
    expect(new Set(combined.warehouses)).toEqual(
      new Set([
        "Main Warehouse - Cosmo", "Main Warehouse - AJS", "Main Warehouse - Chami", "Main Warehouse - DRO",
        "Main Warehouse - DTD", "Main Warehouse - KAD", "Main Warehouse - LMJ", "Main Warehouse - LWK",
        "Main Warehouse - MNK", "Main Warehouse - SPK", "Main Warehouse - Udara", "Main Warehouse - USP",
        "Main Warehouses - Pevi",
      ]),
    );
    expect(combined.warehouses).toHaveLength(13);
    expect(new Set(combined.ropColumnKeys)).toEqual(new Set(["cosmetics_lk", "chami", "kad", "spk", "pevi", "udara", "usp"]));
  });

  it("ONLINE: one column per online company; online-only warehouses never on a shop's own column", () => {
    expect(online.map((c) => c.label)).toEqual(["Cosmetics.lk", "Chami", "KAD", "SPK", "Pevi", "Udara", "USP"]);
    for (const column of shopStockLocationColumns(SEEDED_SHOP_STOCK_COLUMNS, "shops")) {
      expect(column.warehouses.some((w) => w.startsWith("Main Warehouse"))).toBe(false);
    }
  });

  it("a location left out (switched off) leaves its card columns and the combined Online column", () => {
    const without = buildShopStockTabColumns(
      SEEDED_SHOP_STOCK_LOCATIONS.filter((l) => l.key !== "ogf" && l.key !== "kad"),
    );
    expect(without.shops.map((c) => c.key)).not.toContain("ogf");
    expect(without.online.map((c) => c.key)).not.toContain("kad");
    const combined = without.shops.at(-1)!;
    expect(combined.warehouses).not.toContain("Main Warehouse - LWK");
    expect(combined.warehouses).not.toContain("Main Warehouse - KAD");
    expect(combined.ropColumnKeys).not.toContain("kad");
  });
});

describe("buildShopStockRows", () => {
  it("adds all variants' stock and ROP per column and counts Fail / Pass", () => {
    const commonRows = buildCommonSkuRows(
      [item("ABC_2", "Low", "Second"), item("ABC_1", "Top", "First")],
      new Map(),
      parseExcludedSkus([]),
    );
    const stock = new Map([
      ["ABC_1", new Map([["shop a - x", 2], ["shop b - x", 1], ["main - x", 9]])],
      ["ABC_2", new Map([["shop a - y", 3]])],
    ]);
    const rop = new Map([
      ["ABC_1", new Map([["ra", 4], ["rb", 4]])],
      ["ABC_2", new Map([["ra2", 6]])],
    ]);
    const [row] = buildShopStockRows(commonRows, stock, rop, columns);

    expect(row).toMatchObject({ commonSku: "ABC", itemName: "First", priority: "Top" });
    // A: (2 + 3) / (4 + 6) = 50% → Pass; B: 1 / 4 = 25% → Fail; C: no ROP → "-", not counted.
    expect(row.cells.a).toEqual({ stock: 5, rop: 10, percent: 50 });
    expect(row.cells.b).toEqual({ stock: 1, rop: 4, percent: 25 });
    expect(row.cells.c).toEqual({ stock: 9, rop: 0, percent: null });
    expect(row).toMatchObject({ fail: 1, pass: 1 });
  });
});

describe("summarizeShopStockLocation", () => {
  const row = (sku: string, stock: number, rop: number): ShopStockRow => ({
    commonSku: sku,
    itemName: null,
    priority: "Top",
    cells: { a: { stock, rop, percent: rop > 0 ? (stock / rop) * 100 : null } },
    fail: 0,
    pass: 0,
  });

  it("counts Pass (≥ 50%), Fail, No ROP with stock and 0 stock; leaves out no ROP + no stock", () => {
    const rows = [
      row("P1", 5, 10), // 50% → pass
      row("P2", 30, 10), // 300% → pass
      row("F1", 4, 10), // 40% → fail
      row("F0", 0, 6), // 0% → fail + 0 stock
      row("FN", -2, 6), // negative → fail + 0 stock
      row("N1", 7, 0), // no ROP, stock → No ROP - with stock
      row("N0", 0, 0), // no ROP, no stock → not counted
      row("NN", -1, 0), // no ROP, negative → not counted
    ];
    expect(summarizeShopStockLocation(rows, "a")).toEqual({
      pass: 2,
      fail: 3,
      noRopWithStock: 1,
      noRopNoStock: 0,
      total: 6,
      zeroStock: 2,
    });
    // Counting no ROP + no stock (Top): N0 and NN join the total, not 0' Stock.
    expect(summarizeShopStockLocation(rows, "a", { countNoRopNoStock: true })).toEqual({
      pass: 2,
      fail: 3,
      noRopWithStock: 1,
      noRopNoStock: 2,
      total: 8,
      zeroStock: 2,
    });
  });
});

describe("summarizeShopStockLocationByPriority", () => {
  it("splits one location's counts by priority; no ROP + no stock counted for Top only", () => {
    const cell = (stock: number, rop: number) => ({ a: { stock, rop, percent: rop > 0 ? (stock / rop) * 100 : null } });
    const rows: ShopStockRow[] = [
      { commonSku: "T1", itemName: null, priority: "Top", cells: cell(8, 10), fail: 0, pass: 0 },
      { commonSku: "T2", itemName: null, priority: "Top", cells: cell(0, 0), fail: 0, pass: 0 },
      { commonSku: "D1", itemName: null, priority: "Discontinue", cells: cell(3, 0), fail: 0, pass: 0 },
      { commonSku: "D2", itemName: null, priority: "Discontinue", cells: cell(0, 4), fail: 0, pass: 0 },
    ];
    expect(summarizeShopStockLocationByPriority(rows, "a")).toEqual({
      // Top counts its no ROP + no stock item (T2); Discontinue would leave it out.
      Top: { pass: 1, fail: 0, noRopWithStock: 0, noRopNoStock: 1, total: 2, zeroStock: 0 },
      Discontinue: { pass: 0, fail: 1, noRopWithStock: 1, noRopNoStock: 0, total: 2, zeroStock: 1 },
    });
  });
});

describe("summarizeShopStockDashboardCard", () => {
  it("sums ROP and stock of items with a ROP only; counts colours; ignores no ROP + no stock", () => {
    const cell = (stock: number, rop: number) => ({ a: { stock, rop, percent: rop > 0 ? (stock / rop) * 100 : null } });
    const r = (sku: string, stock: number, rop: number): ShopStockRow => ({
      commonSku: sku,
      itemName: null,
      priority: "Top",
      cells: cell(stock, rop),
      fail: 0,
      pass: 0,
    });
    const card = summarizeShopStockDashboardCard(
      [r("R", 2, 10), r("Y1", 5, 10), r("Y2", 10, 10), r("G", 30, 10), r("P", 7, 0), r("Z", 0, 0)],
      "a",
    );
    // Counted stock: 2 + 5 + 10 + min(30, 10) = 27; Additional: 30 − 10 = 20. Purple's 7 is in neither.
    expect(card).toEqual({
      totalRop: 40,
      totalStock: 27,
      totalAdditionalStock: 20,
      fulfilment: 67.5,
      red: 1,
      yellow: 2,
      green: 1,
      purple: 1,
      // Full stock per colour: red 2, yellow 5 + 10, green 30 (= 27 + 20), purple 7.
      stockByColour: { red: 2, yellow: 15, green: 30, purple: 7 },
    });
    expect(summarizeShopStockDashboardCard([r("P", 7, 0)], "a").fulfilment).toBeNull();
  });

  it("never caps across items: one item's excess does not cover another's shortfall", () => {
    const r = (sku: string, stock: number, rop: number): ShopStockRow => ({
      commonSku: sku,
      itemName: null,
      priority: "Top",
      cells: { a: { stock, rop, percent: (stock / rop) * 100 } },
      fail: 0,
      pass: 0,
    });
    const card = summarizeShopStockDashboardCard([r("OVER", 50, 10), r("SHORT", 0, 10)], "a");
    expect(card.totalStock).toBe(10);
    expect(card.totalAdditionalStock).toBe(40);
    expect(card.fulfilment).toBe(50);
    expect(card.green).toBe(1); // doughnut still uses full stock
  });

  it("counts negative stock as 0", () => {
    const card = summarizeShopStockDashboardCard(
      [{ commonSku: "N", itemName: null, priority: "Top", cells: { a: { stock: -2, rop: 10, percent: -20 } }, fail: 0, pass: 0 }],
      "a",
    );
    expect(card.totalStock).toBe(0);
    expect(card.totalAdditionalStock).toBe(0);
    expect(card.fulfilment).toBe(0);
    expect(card.red).toBe(1);
    expect(card.stockByColour.red).toBe(0);
  });
});

describe("shopStockCardBandOf", () => {
  it("red below 50, yellow 50 to under 100, green at 100", () => {
    expect(shopStockCardBandOf(49.9)).toBe("fail");
    expect(shopStockCardBandOf(50)).toBe("pass");
    expect(shopStockCardBandOf(99.9)).toBe("pass");
    expect(shopStockCardBandOf(100)).toBe("full");
    expect(shopStockCardBandOf(99.99999999999)).toBe("full");
  });
});
