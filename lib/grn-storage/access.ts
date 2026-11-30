import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { prisma } from "@/lib/prisma";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export const GRN_STORAGE_READ = "purchasing.grn_storage.read";
export const GRN_STORAGE_READ_ALL = "purchasing.grn_storage.read_all";
export const GRN_STORAGE_MANAGE = "purchasing.grn_storage.manage";

export async function getGrnStorageAccess(manage = false) {
  const context = await getCurrentUserContext();
  if (!context?.user?.companyId) return { ok: false as const, status: 401, error: "Not authenticated" };
  if (isVaultOsDeployment()) return { ok: false as const, status: 404, error: "Not found" };
  const canManage = hasPermission(context, GRN_STORAGE_MANAGE);
  const canReadAll = canManage || hasPermission(context, GRN_STORAGE_READ_ALL);
  if (manage ? !canManage : !(canReadAll || hasPermission(context, GRN_STORAGE_READ))) {
    return { ok: false as const, status: 403, error: "Permission denied" };
  }
  const scopes = canReadAll ? [] : await prisma.userFinanceScope.findMany({
    where: { userId: context.user.id, companyId: context.user.companyId },
    select: { locationId: true },
  });
  return {
    ok: true as const,
    userId: context.user.id,
    tenantId: context.user.companyId,
    canManage,
    canReadAll,
    locationIds: scopes.length ? scopes.map((row) => row.locationId) : null,
  };
}

export type GrnStorageAccess = Extract<Awaited<ReturnType<typeof getGrnStorageAccess>>, { ok: true }>;

export function locationWhere(access: GrnStorageAccess) {
  return {
    company: { companyId: access.tenantId },
    ...(access.locationIds ? { companyId: { in: access.locationIds } } : {}),
  };
}
