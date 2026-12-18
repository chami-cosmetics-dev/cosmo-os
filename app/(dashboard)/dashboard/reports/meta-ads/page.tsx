import { notFound, redirect } from "next/navigation";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { MetaAdsReportPanel } from "@/components/organisms/meta-ads-report-panel";

export default async function MetaAdsReportPage() {
  if (isVaultOsDeployment()) notFound();
  const context = await getCurrentUserContext();
  if (!context?.user) redirect("/login");
  if (!hasPermission(context, "reports.meta_ads.read")) redirect("/dashboard");
  return <MetaAdsReportPanel canGenerate={hasPermission(context, "reports.meta_ads.generate")} />;
}
