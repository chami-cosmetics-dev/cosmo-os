import "server-only";
import { prisma } from "@/lib/prisma";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { hasPermission, requireAnyPermission } from "@/lib/rbac";
import { getUserOutlets } from "@/lib/outlet-utils";
import { PRICE_UPDATE_PERMISSIONS } from "./shared";
export async function priceUpdateAccess() {
    if (isVaultOsDeployment())
        throw new Error("NOT_FOUND");
    const access = await requireAnyPermission([...PRICE_UPDATE_PERMISSIONS]);
    if (!access.ok) {
        if (access.status === 401) throw new Error("NOT_AUTHENTICATED");
        if (access.status === 503) throw new Error("ACCESS_UNAVAILABLE");
        throw new Error("FORBIDDEN");
    }
    const context = access.context;
    if (!context.user?.companyId)
        throw new Error("FORBIDDEN");
    const manage = hasPermission(context, "price_updates.manage");
    const permissions = {
        read: manage || hasPermission(context, "price_updates.read"),
        create: manage || hasPermission(context, "price_updates.create"),
        manage, purchasing: manage || hasPermission(context, "price_updates.purchasing"),
        stores: manage || hasPermission(context, "price_updates.stores"), complete: manage || hasPermission(context, "price_updates.complete"),
    };
    const fullAccess = permissions.read || permissions.create || permissions.purchasing || permissions.stores;
    const assignedOutlets = await getUserOutlets(context.user.id, context.user.companyId);
    const outlets = fullAccess ? await prisma.outlet.findMany({ where: { companyId: context.user.companyId }, orderBy: { name: "asc" } }) : assignedOutlets;
    return { context, companyId: context.user.companyId, userId: context.user.id, actorName: context.user.name || context.user.email || "User", permissions, fullAccess, outlets, assignedOutletIds: assignedOutlets.map(o => o.id) };
}
export type PriceUpdateAccess = Awaited<ReturnType<typeof priceUpdateAccess>>;
