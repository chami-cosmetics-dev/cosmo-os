import type { Prisma } from "@prisma/client";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { normalizeMerCodeKey } from "@/lib/merchant-allocation";
import { isDmCouponCode } from "@/lib/merchant-dm-sales";
import { getHeadMerchantUserIds } from "@/lib/merchant-intern";
import { normalizeWholesaleMerCodeKey } from "@/lib/merchant-wholesale";
import { prisma } from "@/lib/prisma";
import { parseShopifyDiscountCodes } from "@/lib/shopify-discount-codes";

/** MER / WH codes a merchant viewer owns, and whether they hold DM General. */
export type MerchantOrderScope = { codes: Set<string>; hasDm: boolean };

const UNSCOPED_ROLES = new Set(["super_admin", "admin", "manager", "hod"]);

function personalCodeKey(code: string): string | null {
  if (isDmCouponCode(code)) return null;
  return normalizeMerCodeKey(code) ?? normalizeWholesaleMerCodeKey(code);
}

export function isMerchantScopedViewer(roleNames: readonly string[]): boolean {
  // Vault OS attributes merchants differently and may have no DM holder.
  if (isVaultOsDeployment()) return false;
  const roles = roleNames.map((role) => role.trim().toLowerCase());
  if (roles.some((role) => UNSCOPED_ROLES.has(role) || role.includes("finance"))) return false;
  return roles.some((role) => role.includes("merchant"));
}

export function buildMerchantOrderScope(couponCodes: string[]): MerchantOrderScope {
  const codes = new Set<string>();
  for (const code of couponCodes) {
    const key = personalCodeKey(code);
    if (key) codes.add(key);
  }
  return { codes, hasDm: couponCodes.some((code) => isDmCouponCode(code)) };
}

/** Personal MER / WH codes decide ownership; DM General and no-MER orders go to the DM holder. */
export function merchantScopeOwnsOrder(scope: MerchantOrderScope, discountCodes: unknown): boolean {
  const keys = parseShopifyDiscountCodes(discountCodes)
    .map(({ code }) => personalCodeKey(code))
    .filter((key): key is string => key !== null);
  if (keys.length === 0) return scope.hasDm;
  return keys.some((key) => scope.codes.has(key));
}

/** Null when the viewer sees every order. Interns also get their head merchants' codes. */
export async function loadMerchantOrderScope(
  companyId: string,
  userId: string,
  roleNames: readonly string[],
): Promise<MerchantOrderScope | null> {
  if (!isMerchantScopedViewer(roleNames)) return null;
  const headIds = await getHeadMerchantUserIds(userId, companyId);
  const users = await prisma.user.findMany({
    where: { companyId, id: { in: [userId, ...headIds] } },
    select: { couponCodes: true, wholesaleCouponCodes: true },
  });
  return buildMerchantOrderScope(
    users.flatMap((user) => [...user.couponCodes, ...user.wholesaleCouponCodes]),
  );
}

/** Narrows a returns query to the scope's returns; ownership is decided from JSON coupon codes. */
export async function scopeOrderReturnWhere(
  where: Prisma.OrderReturnWhereInput,
  scope: MerchantOrderScope | null | undefined,
  limit?: number,
): Promise<Prisma.OrderReturnWhereInput> {
  if (!scope) return where;
  const rows = await prisma.orderReturn.findMany({
    where,
    orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
    select: { id: true, order: { select: { discountCodes: true } } },
  });
  const ids = rows
    .filter((row) => merchantScopeOwnsOrder(scope, row.order.discountCodes))
    .slice(0, limit)
    .map((row) => row.id);
  return { AND: [where, { id: { in: ids } }] };
}
