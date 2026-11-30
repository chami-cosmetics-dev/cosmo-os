import { redirect } from "next/navigation";
import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { GrnStoragePanel } from "@/components/organisms/grn-storage-panel";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export default async function GrnStoragePage() {
  const context = await getCurrentUserContext();
  if (!context?.user) redirect("/login");
  if (isVaultOsDeployment()) return <PermissionDeniedCard />;
  const allowed = ["purchasing.grn_storage.read", "purchasing.grn_storage.read_all",
    "purchasing.grn_storage.manage"].some((permission) => hasPermission(context, permission));
  if (!allowed) return <PermissionDeniedCard />;
  return <GrnStoragePanel />;
}
