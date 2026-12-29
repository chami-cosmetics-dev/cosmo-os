import "server-only";

import { isBundleCatalogItem } from "@/lib/catalog-bundle";
import { mapGetBySku, skuVariantKeys } from "@/lib/osf/base-sku";
import { resolveOsfColumns } from "@/lib/osf/column-config";
import { fetchBinActualQty, getAllOsfErpInstances, observedStockForColumns } from "@/lib/osf/erp-stock";
import { isBelowReorderThreshold } from "@/lib/osf/threshold";
import { prisma } from "@/lib/prisma";

function productPriorityStatus(
  erp1: string | null | undefined,
  erp2: string | null | undefined,
): string | null {
  const p1 = erp1?.trim() || "";
  if (p1) return p1;
  const p2 = erp2?.trim() || "";
  return p2 || null;
}

export type BelowThresholdSku = {
  sku: string;
  productTitle: string;
  brand: string | null;
  priorityStatus: string | null;
  shopAvailability: string | null;
  ogfPrice: number | null;
  targetPurchaseRate: number | null;
  reorderThresholdPercent: number | null;
  note: string | null;
  rops: Record<string, number>;
  totalStock: number;
  totalRop: number;
  stockPctOfRop: number;
  thresholdPercent: number;
};

/**
 * List SKUs whose total stock / total ROP is below a cutoff %.
 * Cutoff is `maxPercent` when given, else each SKU’s reorder threshold (default 70).
 * Only SKUs with assigned ROP (total ROP > 0). Live ERP bins, same as OSF generate.
 */
export async function listBelowThresholdSkus(
  companyId: string,
  opts?: { limit?: number; maxPercent?: number; q?: string },
): Promise<BelowThresholdSku[]> {
  const limit = opts?.limit ?? 500;
  const q = opts?.q?.trim().toLowerCase() ?? "";
  const [columns, profiles, ropRows, catalog] = await Promise.all([
    resolveOsfColumns(companyId),
    prisma.productOsfProfile.findMany({
      where: { companyId },
      select: {
        sku: true,
        shopAvailability: true,
        ogfPrice: true,
        targetPurchaseRate: true,
        reorderThresholdPercent: true,
        note: true,
      },
    }),
    prisma.productOsfRop.findMany({
      where: { companyId },
      select: { sku: true, columnKey: true, ropQty: true },
    }),
    prisma.productItem.findMany({
      where: {
        companyId,
        sku: { not: null },
        status: { not: "archived" },
      },
      orderBy: { updatedAt: "desc" },
      select: {
        sku: true,
        productTitle: true,
        productType: true,
        barcode: true,
        erp1ProductPriority: true,
        erp2ProductPriority: true,
        vendor: { select: { name: true } },
      },
    }),
  ]);

  const stockCols = columns.filter((c) => c.active && c.includeInStock);
  const ropCols = columns.filter((c) => c.active && c.includeInRop);
  if (stockCols.length === 0 || ropCols.length === 0) return [];

  const bySku = new Map<
    string,
    {
      productTitle: string;
      barcode: string | null;
      brand: string | null;
      priorityStatus: string | null;
    }
  >();
  for (const row of catalog) {
    const sku = row.sku?.trim();
    if (!sku || bySku.has(sku)) continue;
    if (
      isBundleCatalogItem({
        sku,
        productTitle: row.productTitle,
        productType: row.productType,
      })
    ) {
      continue;
    }
    bySku.set(sku, {
      productTitle: row.productTitle,
      barcode: row.barcode?.trim() || null,
      brand: row.vendor?.name ?? null,
      priorityStatus: productPriorityStatus(row.erp1ProductPriority, row.erp2ProductPriority),
    });
  }

  const profileBySku = new Map(profiles.map((p) => [p.sku, p]));
  const ropsBySku = new Map<string, Record<string, number>>();
  for (const r of ropRows) {
    const map = ropsBySku.get(r.sku) ?? {};
    map[r.columnKey] = r.ropQty;
    ropsBySku.set(r.sku, map);
  }

  const skus: string[] = [];
  for (const sku of bySku.keys()) {
    const catalogRow = bySku.get(sku)!;
    if (q) {
      const hay = `${sku} ${catalogRow.productTitle} ${catalogRow.barcode ?? ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const rops = mapGetBySku(ropsBySku, sku) ?? {};
    let totalRop = 0;
    for (const col of ropCols) {
      const r = rops[col.key];
      if (r != null && Number.isFinite(r)) totalRop += r;
    }
    if (totalRop > 0) skus.push(sku);
  }
  if (skus.length === 0) return [];

  const warehousesByInstance = new Map<string, Set<string>>();
  for (const col of stockCols) {
    if (!col.erpnextInstanceId) continue;
    const set = warehousesByInstance.get(col.erpnextInstanceId) ?? new Set<string>();
    for (const wh of col.warehouses) set.add(wh);
    warehousesByInstance.set(col.erpnextInstanceId, set);
  }

  const erpInstances = await getAllOsfErpInstances(companyId);
  const binsByInstance = new Map<string, Map<string, number>>();
  await Promise.all(
    erpInstances.map(async (inst) => {
      const whs = [...(warehousesByInstance.get(inst.id) ?? [])];
      if (!whs.length) return;
      const bins = await fetchBinActualQty({
        cfg: inst.cfg,
        warehouses: whs,
        itemCodes: [...new Set(skus.flatMap((sku) => skuVariantKeys(sku)))],
      });
      binsByInstance.set(inst.id, bins);
    }),
  );

  const out: BelowThresholdSku[] = [];
  for (const sku of skus) {
    const totalStock = observedStockForColumns(stockCols, binsByInstance, sku);
    if (totalStock === null) continue;
    const rops = mapGetBySku(ropsBySku, sku) ?? {};
    let totalRop = 0;
    for (const col of ropCols) {
      const r = rops[col.key];
      if (r != null && Number.isFinite(r)) totalRop += r;
    }
    const profile = mapGetBySku(profileBySku, sku);
    const cutoff =
      opts?.maxPercent != null ? opts.maxPercent : (profile?.reorderThresholdPercent ?? null);
    if (!isBelowReorderThreshold(totalStock, totalRop, cutoff)) continue;
    const effective =
      cutoff != null && cutoff >= 1 && cutoff <= 100 ? cutoff : 70;
    const catalogRow = bySku.get(sku);
    out.push({
      sku,
      productTitle: catalogRow?.productTitle ?? sku,
      brand: catalogRow?.brand ?? null,
      priorityStatus: catalogRow?.priorityStatus ?? null,
      shopAvailability: profile?.shopAvailability ?? null,
      ogfPrice: profile?.ogfPrice != null ? Number(profile.ogfPrice) : null,
      targetPurchaseRate:
        profile?.targetPurchaseRate != null ? Number(profile.targetPurchaseRate) : null,
      reorderThresholdPercent: profile?.reorderThresholdPercent ?? null,
      note: profile?.note ?? null,
      rops,
      totalStock,
      totalRop,
      stockPctOfRop: Math.round((totalStock / totalRop) * 10000) / 100,
      thresholdPercent: effective,
    });
    if (opts?.maxPercent == null && out.length >= limit) break;
  }

  if (opts?.maxPercent != null) {
    out.sort((a, b) => a.stockPctOfRop - b.stockPctOfRop);
    return out.slice(0, limit);
  }

  return out;
}
