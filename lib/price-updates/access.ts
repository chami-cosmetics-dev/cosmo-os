import "server-only";
import { prisma } from "@/lib/prisma";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { getUserOutlets } from "@/lib/outlet-utils";
import { PRICE_UPDATE_PERMISSIONS } from "./shared";
export async function priceUpdateAccess() {
    if (isVaultOsDeployment())
        throw new Error("NOT_FOUND");
    const context = await getCurrentUserContext();
    if (!context?.user?.companyId || !PRICE_UPDATE_PERMISSIONS.some(p => hasPermission(context, p)))
        throw new Error("FORBIDDEN");
    const permissions = {
        manage: hasPermission(context, "price_updates.manage"), purchasing: hasPermission(context, "price_updates.purchasing"),
        stores: hasPermission(context, "price_updates.stores"), complete: hasPermission(context, "price_updates.complete"),
    };
    const fullAccess = permissions.manage || permissions.purchasing || permissions.stores;
    const assignedOutlets = await getUserOutlets(context.user.id, context.user.companyId);
    const outlets = fullAccess ? await prisma.outlet.findMany({ where: { companyId: context.user.companyId }, orderBy: { name: "asc" } }) : assignedOutlets;
    return { context, companyId: context.user.companyId, userId: context.user.id, actorName: context.user.name || context.user.email || "User", permissions, fullAccess, outlets, assignedOutletIds: assignedOutlets.map(o => o.id) };
}
export type PriceUpdateAccess = Awaited<ReturnType<typeof priceUpdateAccess>>;
