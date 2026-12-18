import "server-only";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { buildShopStockRows } from "@/lib/shop-stock-status/calc";
import type { ShopStockStatus, ShopStockTab } from "@/lib/shop-stock-status/config";
import { loadShopStockUnmapped } from "@/lib/shop-stock-status/location-admin";
import { loadShopStockTabColumns } from "@/lib/shop-stock-status/locations";
import { buildCommonSkuRows } from "@/lib/stock-health/calc";
import { loadRopBySkuColumn } from "@/lib/stock-health/rop-status";
import { getLiveStockHealthData, loadExcludedSkus } from "@/lib/stock-health/weekly-summary";

/**
 * Same live ERP data (cache), Excluded SKUs and OSF ROP as Stock Health → ROP Status,
 * split per shop / Online (the active locations). `withUnmapped` adds the "not on any card"
 * warning (people who can edit locations only); it never changes any figure.
 */
export async function loadShopStockStatus(
  companyId: string,
  options: { refresh?: boolean; withUnmapped?: boolean } = {},
): Promise<ShopStockStatus> {
  const [live, excluded, ropBySkuColumn, columns] = await Promise.all([
    getLiveStockHealthData(companyId, options),
    loadExcludedSkus(companyId),
    loadRopBySkuColumn(companyId),
    loadShopStockTabColumns(companyId),
  ]);
  const commonRows = buildCommonSkuRows(live.items, live.stockBySku, excluded);
  const rowsFor = (tab: ShopStockTab) =>
    buildShopStockRows(commonRows, live.stockByWarehouse, ropBySkuColumn, columns[tab]);
  const status: ShopStockStatus = {
    tabs: { shops: rowsFor("shops"), online: rowsFor("online") },
    columns,
    fetchedAt: live.fetchedAt.toISOString(),
    companyOnly: isVaultOsDeployment(),
  };
  if (options.withUnmapped) {
    status.unmapped = await loadShopStockUnmapped(companyId, live, ropBySkuColumn, { refresh: options.refresh });
  }
  return status;
}
