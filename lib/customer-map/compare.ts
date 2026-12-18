/** Customer Map "Comparison" tab: two periods side by side. Pure. */

import type { ChannelCount, CustomerMapResult } from "@/lib/customer-map/calc";
import type { District } from "@/lib/customer-map/district";

export type SalesIncluded = "all" | "online";
export type Period = { from: string; to: string };

export type Change = {
  direction: "up" | "down" | "same" | "new";
  difference: number;
  /** Null when Period A is 0. */
  percent: number | null;
};

export function changeBetween(a: number, b: number): Change {
  const difference = b - a;
  const direction = difference === 0 ? "same" : a === 0 ? "new" : difference > 0 ? "up" : "down";
  return { direction, difference, percent: a === 0 ? null : (difference / a) * 100 };
}

export const loyaltyShare = (count: ChannelCount) =>
  count.customers > 0 ? (count.loyaltyCustomers / count.customers) * 100 : 0;

export const periodTotals = (data: CustomerMapResult, sales: SalesIncluded) => data.totals[sales];

export type DistrictComparison = { district: District; a: number; b: number };

/** The top districts by Period B customers, each with its Period A count. */
export function topDistrictComparison(
  a: CustomerMapResult,
  b: CustomerMapResult,
  sales: SalesIncluded,
  size = 10
): DistrictComparison[] {
  const customers = (row: CustomerMapResult["districts"][number]) =>
    sales === "all" ? row.combined.customers : row.online.customers;
  const before = new Map(a.districts.map((row) => [row.district, customers(row)]));
  return b.districts
    .map((row) => ({ district: row.district, a: before.get(row.district) ?? 0, b: customers(row) }))
    .filter((row) => row.b > 0)
    .sort((x, y) => y.b - x.b || x.district.localeCompare(y.district))
    .slice(0, size);
}
