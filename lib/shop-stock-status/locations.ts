import "server-only";

import { prisma } from "@/lib/prisma";
import {
  buildShopStockTabColumns,
  type ShopStockLocation,
  type ShopStockTabColumns,
} from "@/lib/shop-stock-status/config";

/**
 * The company's active Shop Stock Status locations, in display order. The one place locations
 * are read from: the screen, its exports and the Stock Health mail all go through here, so a
 * location switched off disappears from all of them.
 */
export async function loadShopStockLocations(companyId: string): Promise<ShopStockLocation[]> {
  const records = await prisma.shopStockLocation.findMany({
    where: { companyId, active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      key: true,
      name: true,
      type: true,
      ropColumnKeys: true,
      warehouses: {
        orderBy: [{ sortOrder: "asc" }, { warehouse: "asc" }],
        select: { erpnextInstanceId: true, warehouse: true, role: true },
      },
    },
  });
  return records;
}

/** The table columns per tab from the active locations. */
export async function loadShopStockTabColumns(companyId: string): Promise<ShopStockTabColumns> {
  return buildShopStockTabColumns(await loadShopStockLocations(companyId));
}
