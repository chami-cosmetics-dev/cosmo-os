import { redirect, notFound } from "next/navigation";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export async function shopAccess(settings: boolean | "any" = false) {
  if (isVaultOsDeployment()) notFound();
  const context = await getCurrentUserContext();
  if (!context?.user) redirect("/login");
  const canManage = hasPermission(context, "google_shops.manage");
  const canRead = canManage || hasPermission(context, "google_shops.read");
  const canConnect = hasPermission(context, "settings.google_shops");
  const allowed = settings === "any" ? canRead || canConnect : settings ? canConnect : canRead;
  if (!allowed) redirect("/dashboard");
  return canManage;
}
