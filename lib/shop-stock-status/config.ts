/**
 * Shop Stock Status screen config + API types. Client-safe (no server imports).
 */

import type { ShopStockUnmapped } from "@/lib/shop-stock-status/location-rules";
import type { StockHealthStatus } from "@/lib/stock-health/config";

export type ShopStockColumn = {
  key: string;
  label: string;
  /** ERP warehouses whose live stock goes into this column (any ERP). */
  warehouses: string[];
  /** OSF ROP columns whose ROP goes into this column. */
  ropColumnKeys: string[];
};

export type ShopStockLocationType = "shop" | "online";

/**
 * own = counted for the location itself. online_only = a shop's trading company Main Warehouse:
 * counted only in the SHOPS table's combined Online column (its ROP sits in the shop's columns).
 */
export type ShopStockWarehouseRole = "own" | "online_only";

/**
 * A Shop Stock Status location (database: ShopStockLocation), active ones only, in display order.
 * Shops: the ERP1 Cosmo shop warehouse + the ERP2 trading company's shop warehouse.
 * Online: one company's Main Warehouse. Warehouses on no location (e.g. Stores / Goods In
 * Transit) are not in any column.
 */
export type ShopStockLocation = {
  key: string;
  name: string;
  type: ShopStockLocationType;
  warehouses: Array<{ erpnextInstanceId: string | null; warehouse: string; role: ShopStockWarehouseRole }>;
  ropColumnKeys: string[];
};

export const SHOP_STOCK_TABS = ["shops", "online"] as const;
export type ShopStockTab = (typeof SHOP_STOCK_TABS)[number];

export const SHOP_STOCK_TAB_LABELS: Record<ShopStockTab, string> = {
  shops: "SHOPS",
  online: "ONLINE",
};

export type ShopStockTabColumns = Record<ShopStockTab, ShopStockColumn[]>;

/** The SHOPS table's last column: all online stock combined (no card, no mail row). */
export const SHOP_STOCK_COMBINED_ONLINE_KEY = "online";

/**
 * Table columns per tab from the locations. SHOPS: each shop's own warehouses + a combined Online
 * column (every online company's warehouses and the shops' online-only Main Warehouses, with the
 * online companies' ROP). ONLINE: each online company's own warehouses.
 */
export function buildShopStockTabColumns(locations: ShopStockLocation[]): ShopStockTabColumns {
  const ofType = (type: ShopStockLocationType) => locations.filter((l) => l.type === type);
  const own = (l: ShopStockLocation) => l.warehouses.filter((w) => w.role === "own").map((w) => w.warehouse);
  const toColumn = (l: ShopStockLocation): ShopStockColumn => ({
    key: l.key,
    label: l.name,
    warehouses: own(l),
    ropColumnKeys: [...l.ropColumnKeys],
  });
  const online = ofType("online");
  // Each warehouse / ROP column counts once here, even when it sits on two locations (e.g. a
  // shop's online-only Main Warehouse that is also an online company's own warehouse).
  const once = (values: string[]) => {
    const seen = new Set<string>();
    return values.filter((v) => {
      const k = v.trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const combined: ShopStockColumn = {
    key: SHOP_STOCK_COMBINED_ONLINE_KEY,
    label: "Online",
    warehouses: once([
      ...online.flatMap(own),
      ...ofType("shop").flatMap((l) =>
        l.warehouses.filter((w) => w.role === "online_only").map((w) => w.warehouse),
      ),
    ]),
    ropColumnKeys: once(online.flatMap((l) => l.ropColumnKeys)),
  };
  return {
    shops: [...ofType("shop").map(toColumn), combined],
    online: online.map(toColumn),
  };
}

/** The per-location columns of a tab (cards, mail rows, NO ROP): without the combined Online. */
export function shopStockLocationColumns(columns: ShopStockTabColumns, tab: ShopStockTab): ShopStockColumn[] {
  return columns[tab].filter((c) => c.key !== SHOP_STOCK_COMBINED_ONLINE_KEY);
}

/** Stock as % of ROP: below this = Fail (red). */
export const SHOP_STOCK_PASS_PERCENT = 50;
/** Above this = green; from the pass % up to and including this = yellow. */
export const SHOP_STOCK_FULL_PERCENT = 100;

export type ShopStockBand = "fail" | "pass" | "full";

/** null = no ROP in that column ("-", not counted). */
export type ShopStockCell = { stock: number; rop: number; percent: number | null };

export type ShopStockRow = {
  commonSku: string;
  itemName: string | null;
  priority: StockHealthStatus;
  /** By column key (`ShopStockColumn.key`). */
  cells: Record<string, ShopStockCell>;
  fail: number;
  pass: number;
};

export type ShopStockStatus = {
  /** Rows per tab (same Common SKUs, by `columns`). */
  tabs: Record<ShopStockTab, ShopStockRow[]>;
  /** Table columns per tab, from the active locations (`buildShopStockTabColumns`). */
  columns: ShopStockTabColumns;
  /** The "not on any card" warning; only sent to people who can edit locations. */
  unmapped?: ShopStockUnmapped | null;
  fetchedAt: string;
  /**
   * Vault OS: no Shop / Online split. Each company is one card, stored as an "online" location,
   * and the SHOPS side is not shown.
   */
  companyOnly?: boolean;
};

export const SHOP_STOCK_BAND_LABELS: Record<ShopStockBand, string> = {
  fail: "Red · below 50%",
  pass: "Yellow · 50–100%",
  full: "Green · above 100%",
};

export function shopStockBandOf(percent: number): ShopStockBand {
  if (percent < SHOP_STOCK_PASS_PERCENT) return "fail";
  return percent <= SHOP_STOCK_FULL_PERCENT ? "pass" : "full";
}

/**
 * Dashboard card Fulfilment colour only. The card's stock is capped at ROP, so Fulfilment is at
 * most 100%: below 50% red, 50% up to (not including) 100% yellow, 100% green. Table cells and
 * the doughnut keep `shopStockBandOf`.
 */
export function shopStockCardBandOf(fulfilment: number): ShopStockBand {
  if (fulfilment < SHOP_STOCK_PASS_PERCENT) return "fail";
  // Small tolerance: decimal ROPs can sum to 99.9999…% when every item is fully stocked.
  return fulfilment >= SHOP_STOCK_FULL_PERCENT - 1e-9 ? "full" : "pass";
}
