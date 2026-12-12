/**
 * "Stock Availability Status - Company Wise": one row per Shop Stock Status location (shops, then
 * online companies, in dashboard order), counts per priority. Shared by the Stock Health mail
 * (two tables) and the Stock Health → Summary card (one table), so both show the same numbers
 * with the same columns and wording. Client-safe.
 */

import {
  summarizeShopStockLocationByPriority,
  type ShopStockLocationCounts,
} from "@/lib/shop-stock-status/calc";
import { shopStockLocationColumns, type ShopStockStatus } from "@/lib/shop-stock-status/config";
import {
  isOptionalStockHealthStatus,
  STOCK_HEALTH_STATUSES,
  type StockHealthStatus,
} from "@/lib/stock-health/config";

export type CompanyWiseLocation = {
  type: "Shop" | "Online" | "Company";
  label: string;
  /** Counts per priority at that location (no ROP + no stock there = not counted). */
  byPriority: Partial<Record<StockHealthStatus, ShopStockLocationCounts>>;
};

/** The active locations' rows, from the Shop Stock Status data (same as the dashboard cards). */
export function buildCompanyWiseLocations(
  shopStock: Pick<ShopStockStatus, "tabs" | "columns" | "companyOnly">,
): CompanyWiseLocation[] {
  const shops = shopStock.companyOnly ? [] : shopStockLocationColumns(shopStock.columns, "shops");
  return [
    ...shops.map((c) => ({
      type: "Shop" as const,
      label: c.label,
      byPriority: summarizeShopStockLocationByPriority(shopStock.tabs.shops, c.key),
    })),
    ...shopStockLocationColumns(shopStock.columns, "online").map((c) => ({
      type: shopStock.companyOnly ? ("Company" as const) : ("Online" as const),
      label: c.label,
      byPriority: summarizeShopStockLocationByPriority(shopStock.tabs.online, c.key),
    })),
  ];
}

/** The Type column (Shop / Online); left out where every row is a company (Vault OS). */
export function companyWiseShowsType(locations: CompanyWiseLocation[]): boolean {
  return locations.some((l) => l.type !== "Company");
}

/** Priorities shown: Top, Low, Newly Added, Discontinue (+ the optional ones only when they have items). */
export function companyWisePriorities(locations: CompanyWiseLocation[]): StockHealthStatus[] {
  return STOCK_HEALTH_STATUSES.filter(
    (status) => !isOptionalStockHealthStatus(status) || locations.some((l) => (l.byPriority[status]?.total ?? 0) > 0),
  );
}

export const EMPTY_COMPANY_WISE_COUNTS: ShopStockLocationCounts = {
  pass: 0,
  fail: 0,
  noRopWithStock: 0,
  noRopNoStock: 0,
  total: 0,
  zeroStock: 0,
};

/** A location's Grand Totals added up over the priorities shown (the Company Total column). */
export function companyWiseTotal(loc: CompanyWiseLocation, priorities: StockHealthStatus[]): number {
  return priorities.reduce((sum, p) => sum + (loc.byPriority[p]?.total ?? 0), 0);
}

export type CompanyWiseBand = "pass" | "fail" | "noRopWithStock" | "noRopNoStock" | "total" | "zeroStock";

export type CompanyWiseGroup = {
  label: string;
  band: CompanyWiseBand;
  /** The count; with `pct`, shown as its % of that priority's Grand Total. */
  count: (c: ShopStockLocationCounts) => number;
  pct?: boolean;
  /** Only these priorities get a sub-column (default: all shown). */
  only?: StockHealthStatus[];
};

/** Company Wise: each group split by priority (count, then its % of that priority's Grand Total). */
export const COMPANY_WISE_GROUPS: CompanyWiseGroup[] = [
  { label: "Pass", band: "pass", count: (c) => c.pass },
  { label: "Pass %", band: "pass", count: (c) => c.pass, pct: true },
  { label: "Fail", band: "fail", count: (c) => c.fail },
  { label: "Fail %", band: "fail", count: (c) => c.fail, pct: true },
  { label: "No ROP - With Stock", band: "noRopWithStock", count: (c) => c.noRopWithStock },
  { label: "No ROP - With Stock %", band: "noRopWithStock", count: (c) => c.noRopWithStock, pct: true },
  // Top only (counted in Top's Grand Total); other priorities leave these items out.
  { label: "No ROP - No Stock", band: "noRopNoStock", count: (c) => c.noRopNoStock, only: ["Top", "Top Priority / WS"] },
  { label: "Grand Total", band: "total", count: (c) => c.total },
];

/** Company Wise - Out of Stock: the same Grand Total, then 0' Stock and its %. */
export const COMPANY_WISE_OUT_OF_STOCK_GROUPS: CompanyWiseGroup[] = [
  { label: "Grand Total", band: "total", count: (c) => c.total },
  { label: "0' Stock", band: "zeroStock", count: (c) => c.zeroStock },
  { label: "0' Stock %", band: "zeroStock", count: (c) => c.zeroStock, pct: true },
];

/** Short sub-column labels (key under the table). */
export const COMPANY_WISE_PRIORITY_SHORT: Record<StockHealthStatus, string> = {
  Top: "Top",
  "Top Priority / WS": "Top/WS",
  Low: "Low",
  "Newly Added": "New",
  Discontinue: "Disc.",
  Blank: "Blank",
};

/** The notes under the mail's tables (word for word on the screen card). */
export const COMPANY_WISE_PRIORITY_KEY = "Top = Top · Low = Low · New = Newly Added · Disc. = Discontinue.";
export const COMPANY_WISE_PASS_FAIL_NOTE =
  "Per location: Pass = stock at or above 50% of that location's ROP, Fail = below 50%. Items with no ROP and no stock at a location are not counted, except for Top (No ROP - No Stock, included in Top's Grand Total).";
export const COMPANY_WISE_ZERO_STOCK_NOTE =
  "0' Stock = has a ROP at that location but no stock there (part of Fail); not added to the Grand Total. % = 0' Stock ÷ Grand Total.";
