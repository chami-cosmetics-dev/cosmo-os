import "server-only";

import { cache } from "react";

import { prisma } from "@/lib/prisma";
import type { ShopScope } from "@/lib/material-transfer/receive";

async function loadShopScopeUncached(userId: string, companyId: string): Promise<ShopScope> {
  const profile = await prisma.employeeProfile.findFirst({
    where: { userId, companyId },
    select: {
      outlet: { select: { name: true } },
      location: {
        select: {
          erpnextWarehouse: true,
          erpWarehouses: { select: { warehouse: true } },
        },
      },
    },
  });
  const explicit = [
    profile?.location?.erpnextWarehouse,
    ...(profile?.location?.erpWarehouses.map((row) => row.warehouse) ?? []),
  ]
    .map((name) => (name ?? "").trim())
    .filter(Boolean);
  return {
    explicitWarehouses: [...new Set(explicit)],
    outletName: profile?.outlet?.name?.trim() || null,
  };
}

/** One shop-scope Prisma read per request (dashboard layout may share callers). */
export const loadShopScope = cache(loadShopScopeUncached);
