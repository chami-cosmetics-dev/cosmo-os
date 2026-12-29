import "server-only";

import { Prisma } from "@prisma/client";

import { formatAppIsoDate } from "@/lib/format-datetime";
import { resolveOsfColumns, type OsfResolvedColumn } from "@/lib/osf/column-config";
import { fetchBinActualQty, getAllOsfErpInstances, stockForColumn } from "@/lib/osf/erp-stock";
import { orderQty, sumSignedOrderQtysFlooredAtZero } from "@/lib/osf/formulas";
import { prisma } from "@/lib/prisma";

type StockSnapshot = {
  totalStock?: string;
  totalRop?: string;
  columns: { columnKey: string; erpInstanceId: string; warehouses: string[]; itemCode: string }[];
};

const Quantity = Prisma.Decimal.clone({ precision: 128 });

/**
 * Match OSF Generate workbook Total Stock / Total ROP:
 * sum each stock column via stockForColumn (missing bins → 0), sum finite ROPs.
 * Do not omit totals when some warehouses are empty — workbook always writes a number.
 */
function workbookStyleSnapshot(
  sku: string,
  stockCols: OsfResolvedColumn[],
  ropCols: OsfResolvedColumn[],
  binsByInstance: Map<string, Map<string, number>>,
  rops: Record<string, number>,
): StockSnapshot {
  const emptyBins = new Map<string, number>();
  let totalStock = new Quantity(0);
  const sources: StockSnapshot["columns"] = [];

  for (const col of stockCols) {
    const bins = binsByInstance.get(col.erpnextInstanceId ?? "") ?? emptyBins;
    const qty = stockForColumn(bins, col.warehouses, sku);
    if (qty != null) totalStock = totalStock.plus(qty);
    if (col.erpnextInstanceId && col.warehouses.length > 0) {
      sources.push({
        columnKey: col.key,
        erpInstanceId: col.erpnextInstanceId,
        warehouses: col.warehouses,
        itemCode: sku,
      });
    }
  }

  let totalRop = new Quantity(0);
  for (const col of ropCols) {
    const r = rops[col.key];
    if (r != null && Number.isFinite(r) && r >= 0) totalRop = totalRop.plus(r);
  }

  return {
    totalStock: totalStock.toFixed(),
    totalRop: totalRop.toFixed(),
    columns: sources,
  };
}

/**
 * Use the same company-scoped ROP and ERP Bin batch as the legacy order quantity.
 * Coverage totals match OSF Generate workbook Total Stock / Total ROP.
 */
export async function computeSupplierOrderSnapshot(companyId: string, skus: string[], includeCoverage = true) {
  const asOfDate = formatAppIsoDate(new Date());
  const uniqueSkus = [...new Set(skus.map((s) => s.trim()).filter(Boolean))];
  const totalOrderQty = new Map(uniqueSkus.map((sku) => [sku, 0]));
  const snapshots = new Map<string, StockSnapshot>();
  const result = { asOfDate, totalOrderQty, snapshots };
  if (uniqueSkus.length === 0) return result;

  const [columns, ropRows] = await Promise.all([
    resolveOsfColumns(companyId),
    prisma.productOsfRop.findMany({
      where: { companyId, sku: { in: uniqueSkus } },
      select: { sku: true, columnKey: true, ropQty: true },
    }),
  ]);
  const stockCols = columns.filter((c) => c.active && c.includeInStock);
  const ropCols = columns.filter((c) => c.active && c.includeInRop);
  if (stockCols.length === 0 || ropCols.length === 0) return result;
  const ropKeys = new Set(ropCols.map(({ key }) => key));
  const ropsBySku = new Map<string, Record<string, number>>();
  for (const row of ropRows) {
    const map = ropsBySku.get(row.sku) ?? {};
    map[row.columnKey] = row.ropQty;
    ropsBySku.set(row.sku, map);
  }

  const warehousesByInstance = new Map<string, Set<string>>();
  for (const col of stockCols) {
    if (!col.erpnextInstanceId) continue;
    const set = warehousesByInstance.get(col.erpnextInstanceId) ?? new Set<string>();
    for (const wh of col.warehouses) set.add(wh);
    warehousesByInstance.set(col.erpnextInstanceId, set);
  }

  const erpInstances = await getAllOsfErpInstances(companyId);
  const binsByInstance = new Map<string, Map<string, number>>();
  const emptyBins = new Map<string, number>();
  await Promise.all(
    erpInstances.map(async (inst) => {
      const warehouses = [...(warehousesByInstance.get(inst.id) ?? [])];
      if (!warehouses.length) return;
      const bins = await fetchBinActualQty({
        cfg: inst.cfg,
        warehouses,
        itemCodes: uniqueSkus,
      });
      binsByInstance.set(inst.id, bins);
    }),
  );

  for (const sku of uniqueSkus) {
    const rops = ropsBySku.get(sku) ?? {};
    const orderVals = stockCols.map((col) =>
      orderQty(
        ropKeys.has(col.key) ? (rops[col.key] ?? null) : null,
        stockForColumn(binsByInstance.get(col.erpnextInstanceId ?? "") ?? emptyBins, col.warehouses, sku),
      ),
    );
    totalOrderQty.set(sku, sumSignedOrderQtysFlooredAtZero(orderVals));
    if (includeCoverage) {
      snapshots.set(sku, workbookStyleSnapshot(sku, stockCols, ropCols, binsByInstance, rops));
    }
  }
  return result;
}

/** Preserve the legacy TOTAL ORDER QTY for existing consumers. */
export async function computeTotalOrderQtyForSkus(companyId: string, skus: string[]) {
  return (await computeSupplierOrderSnapshot(companyId, skus, false)).totalOrderQty;
}
