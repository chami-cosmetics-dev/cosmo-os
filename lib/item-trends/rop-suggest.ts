import "server-only";

import { aggregateSalesBySkuByMonthInRange, aggregateSalesBySkuInRange } from "@/lib/osf/assist-sales";
import { resolveOsfColumns } from "@/lib/osf/column-config";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { prisma } from "@/lib/prisma";

import { resolveEffectivePriority } from "@/lib/item-trends/aggregate";
import { peakMonthSales, suggestedRopFromPeakMonth } from "@/lib/item-trends/rop-formula";
import { classifyRopOverlay } from "@/lib/item-trends/signals";
import type { ItemTrendDateRange, RopSuggestionRow } from "@/lib/item-trends/types";

export type RopWindowPreset = "3m" | "2m" | "custom";

export function resolveRopSalesWindow(input: {
  preset: RopWindowPreset;
  ropFrom?: string | null;
  ropTo?: string | null;
  asOf?: Date;
}): { windowLabel: string; rangeStart: Date; rangeEndExclusive: Date; fromYmd: string; toYmd: string } {
  const asOf = input.asOf ?? new Date();
  const toYmd = formatAppIsoDate(asOf);

  if (input.preset === "custom") {
    const fromYmd = (input.ropFrom ?? "").trim();
    const toYmdCustom = (input.ropTo ?? toYmd).trim();
    if (!fromYmd || !toYmdCustom) {
      throw new Error("ropFrom and ropTo required for custom ROP window");
    }
    const start = new Date(`${fromYmd}T00:00:00+05:30`);
    const end = new Date(`${toYmdCustom}T23:59:59.999+05:30`);
    return {
      windowLabel: `${fromYmd} – ${toYmdCustom}`,
      rangeStart: start,
      rangeEndExclusive: new Date(end.getTime() + 1),
      fromYmd,
      toYmd: toYmdCustom,
    };
  }

  const months = input.preset === "2m" ? 2 : 3;
  const fromDate = new Date(asOf);
  fromDate.setMonth(fromDate.getMonth() - months);
  fromDate.setDate(1);
  const fromYmd = formatAppIsoDate(fromDate);
  const start = new Date(`${fromYmd}T00:00:00+05:30`);
  const end = new Date(`${toYmd}T23:59:59.999+05:30`);

  return {
    windowLabel: input.preset === "2m" ? "Last 2 calendar months" : "Last 3 calendar months",
    rangeStart: start,
    rangeEndExclusive: new Date(end.getTime() + 1),
    fromYmd,
    toYmd,
  };
}

export async function computeRopSuggestions(input: {
  companyId: string;
  ropWindow: RopWindowPreset;
  ropFrom?: string | null;
  ropTo?: string | null;
  movementRange: ItemTrendDateRange;
  priorRange: ItemTrendDateRange;
  priority?: string | null;
  brand?: string | null;
  offset?: number;
  limit?: number;
}): Promise<{ rows: RopSuggestionRow[]; total: number; windowLabel: string }> {
  const ropRange = resolveRopSalesWindow({
    preset: input.ropWindow,
    ropFrom: input.ropFrom,
    ropTo: input.ropTo,
  });

  const columns = await resolveOsfColumns(input.companyId);
  const primaryRopCol = columns.find((c) => c.active && c.includeInRop);
  const columnKey = primaryRopCol?.key ?? "common_rop";

  const [monthlySalesMap, movementSales, priorSales, items, ropRows] = await Promise.all([
    aggregateSalesBySkuByMonthInRange(input.companyId, ropRange.rangeStart, ropRange.rangeEndExclusive),
    aggregateSalesBySkuInRange(
      input.companyId,
      input.movementRange.rangeStart,
      input.movementRange.rangeEndExclusive,
    ),
    aggregateSalesBySkuInRange(
      input.companyId,
      input.priorRange.rangeStart,
      input.priorRange.rangeEndExclusive,
    ),
    prisma.productItem.findMany({
      where: { companyId: input.companyId, sku: { not: null }, status: { not: "archived" } },
      select: {
        sku: true,
        erp1ProductPriority: true,
        erp2ProductPriority: true,
        vendor: { select: { name: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.productOsfRop.findMany({
      where: { companyId: input.companyId },
      select: { sku: true, columnKey: true, ropQty: true },
    }),
  ]);

  const ropBySku = new Map<string, number>();
  for (const row of ropRows) {
    ropBySku.set(row.sku, (ropBySku.get(row.sku) ?? 0) + row.ropQty);
  }

  const priorityFilter = input.priority?.trim();
  const brandFilter = input.brand?.trim().toLowerCase();
  const seen = new Set<string>();
  const rows: RopSuggestionRow[] = [];

  for (const item of items) {
    const sku = item.sku?.trim();
    if (!sku || seen.has(sku)) continue;
    seen.add(sku);
    const priority = resolveEffectivePriority(item.erp1ProductPriority, item.erp2ProductPriority);
    if (priorityFilter && priorityFilter !== "all" && priority !== priorityFilter) continue;
    const brand = item.vendor?.name ?? null;
    if (brandFilter && (brand ?? "").trim().toLowerCase() !== brandFilter) continue;

    const { peakMonthSales: peakUnits, peakMonth, windowSales } = peakMonthSales(
      monthlySalesMap.get(sku),
    );
    const suggestedRop = suggestedRopFromPeakMonth(peakUnits);
    const currentRop = ropBySku.get(sku) ?? null;
    const unitsCurrent = movementSales.get(sku) ?? 0;
    const unitsPrior = priorSales.get(sku) ?? 0;

    rows.push({
      sku,
      priority,
      brand,
      currentRop,
      windowSales,
      peakMonthSales: peakUnits,
      peakMonth,
      suggestedRop,
      overlay: classifyRopOverlay(unitsCurrent, unitsPrior, currentRop, suggestedRop),
      windowLabel: ropRange.windowLabel,
      columnKey,
    });
  }

  rows.sort((a, b) => b.peakMonthSales - a.peakMonthSales || b.windowSales - a.windowSales);
  const total = rows.length;
  const offset = Math.max(0, input.offset ?? 0);
  const limit = input.limit && input.limit > 0 ? input.limit : total;

  return {
    rows: rows.slice(offset, offset + limit),
    total,
    windowLabel: ropRange.windowLabel,
  };
}

/** Placeholder for Phase 2 statistical signals. */
export function intelligentSignalsDisabled(): boolean {
  return true;
}
