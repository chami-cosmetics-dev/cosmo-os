import { redirect } from "next/navigation";
import { getExistingUserContext, hasPermission } from "@/lib/rbac";
import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { monthKeyInColombo } from "@/lib/osf/monthly-sales";
import { assignmentWarehouses } from "@/lib/rop-preview/live";
import { RopCalculation } from "./loader";
import { assignmentHistory, assignmentDefaults } from "@/lib/rop-preview/assignment-storage";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export default async function RopCalculationPage() {
  const ctx = await getExistingUserContext();
  if (!ctx?.user) redirect("/login");
  const manage = hasPermission(ctx, "purchasing.osf.manage");
  if (!(manage || hasPermission(ctx, "purchasing.osf.read")))
    return <PermissionDeniedCard />;
  const now = monthKeyInColombo(new Date());
  const last = new Date(now + "-01T00:00:00Z");
  last.setUTCMonth(last.getUTCMonth() - 1);
  const [warehouses, history, config] = await Promise.all([
    assignmentWarehouses(),
    assignmentHistory(),
    assignmentDefaults(),
  ]);
  return (
    <RopCalculation
      initialHistory={history}
      initialPercentages={config?.percentages ?? {}}
      warehouses={warehouses.map(w => ({...w, type: config?.choices[w.warehouseId] ?? w.type}))}
      latest={last.toISOString().slice(0, 7)}
      manage={manage}
      user={ctx.user.name || ctx.user.id}
    />
  );
}
