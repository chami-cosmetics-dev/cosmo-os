import { redirect } from "next/navigation";

import { ReturnedOrdersPanel } from "@/components/organisms/returned-orders-panel";
import {
  currentReturnsYearMonth,
  fetchReturnsReasonAnalytics,
  fetchReturnsTrackingData,
} from "@/lib/page-data/order-returns";
import { loadMerchantOrderScope } from "@/lib/merchant-order-scope";
import { canRearrangeReturn, canTakeMerchantReturnActions } from "@/lib/return-action-access";
import { requirePermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export default async function ReturnedOrdersPage() {
  const auth = await requirePermission("returns.read");
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    redirect("/dashboard");
  }

  const companyId = auth.context!.user!.companyId;
  if (!companyId) redirect("/dashboard");

  const yearMonth = currentReturnsYearMonth();
  const merchantScope = await loadMerchantOrderScope(
    companyId,
    auth.context!.user!.id,
    auth.context!.roleNames,
  );
  const [initialData, initialAnalytics] = await Promise.all([
    fetchReturnsTrackingData({ companyId, merchantScope }),
    fetchReturnsReasonAnalytics({ companyId, yearMonth, merchantScope }),
  ]);

  return (
    <ReturnedOrdersPanel
      initialData={initialData}
      initialAnalytics={initialAnalytics}
      canTakeMerchantActions={canTakeMerchantReturnActions(auth.context!.roleNames)}
      canRearrange={canRearrangeReturn(auth.context!.roleNames)}
    />
  );
}
