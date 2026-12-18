import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeDashboardMerchantLabel } from "@/lib/merchant-dm-sales";

export async function loadCustomerReportSelection(companyId: string): Promise<string[] | null> {
  const rows = await prisma.$queryRaw<{ merchants: string[] }[]>`SELECT "merchants" FROM "CustomerReportConfig" WHERE "companyId" = ${companyId}`;
  return rows[0]?.merchants ?? null;
}
export async function saveCustomerReportSelection(companyId: string, merchants: string[]) {
  const names = [...new Set(merchants.map(name => name.trim()).filter(Boolean))];
  await prisma.$executeRaw`INSERT INTO "CustomerReportConfig" ("companyId", "merchants", "updatedAt")
    VALUES (${companyId}, ${names.length ? Prisma.sql`ARRAY[${Prisma.join(names)}]::text[]` : Prisma.sql`ARRAY[]::text[]`}, CURRENT_TIMESTAMP)
    ON CONFLICT ("companyId") DO UPDATE SET "merchants" = EXCLUDED."merchants", "updatedAt" = CURRENT_TIMESTAMP`;
}
export async function customerReportMerchantOptions(companyId: string) {
  const users = await prisma.user.findMany({ where: { companyId, OR: [{ couponCodes: { isEmpty: false } }, { assignedOrders: { some: { companyId } } }] }, select: { knownName: true, name: true, email: true } });
  return [...new Set(["DM-General", "Staff Sales", ...users.map(user => normalizeDashboardMerchantLabel(user.knownName?.trim() || user.name?.trim() || user.email?.trim() || "")).filter(Boolean)])].sort((a,b) => a.localeCompare(b));
}
