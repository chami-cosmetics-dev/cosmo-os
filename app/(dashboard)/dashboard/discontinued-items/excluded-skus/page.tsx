import Link from "next/link";
import { redirect } from "next/navigation";
import { ListX } from "lucide-react";

import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { StockHealthExcludedSkusCard } from "@/components/organisms/stock-health-excluded-skus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { canManageExcludedSkus, canReadExcludedSkus } from "@/lib/stock-health/excluded-skus-access";

export const dynamic = "force-dynamic";

/**
 * Every place that reads the Excluded SKUs list. Keep this in sync when a new screen or mail
 * starts using it (lib/stock-health/weekly-summary.ts → loadExcludedSkus).
 */
const USED_IN: Array<{ screen: string; href?: string; detail: string }> = [
  {
    screen: "Purchasing → Stock Health",
    href: "/dashboard/purchasing/stock-health",
    detail:
      "Left out of the Dashboard, Weekly Summary, ROP Status, Out of Stock and ROP details tables, and their Excel downloads.",
  },
  {
    screen: "Store → Shop Stock Status",
    href: "/dashboard/store/shop-stock-status",
    detail: "Left out of the SHOP / ONLINE tables and the Export.",
  },
  {
    screen: "Discontinued Items → Item Drafting",
    href: "/dashboard/discontinued-items/item-drafting",
    detail:
      "Left out of the “Discontinue” and 0 stock list (Purchasing Approval and the Dashboard counts). Items someone already clicked a button on stay listed.",
  },
  {
    screen: "Stock Health mails",
    detail:
      "Stock Availability Status (Mondays) and Stock Health Weekly Summary (Tuesdays): left out of the figures and the Excel attachments.",
  },
];

export default async function ExcludedSkusPage() {
  const context = await getCurrentUserContext();
  if (!context?.user) redirect("/login");
  const has = (key: string) => hasPermission(context, key);
  if (!canReadExcludedSkus(has)) return <PermissionDeniedCard />;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <ListX className="h-8 w-8 text-primary" aria-hidden />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Excluded SKUs</h1>
          <p className="text-sm text-muted-foreground">
            One list of Common SKUs left out of stock reporting. A change applies everywhere below straight away.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Where this list is used</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            {USED_IN.map((use) => (
              <li key={use.screen} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                <span className="shrink-0 font-medium sm:w-72">
                  {use.href ? (
                    <Link href={use.href} className="text-primary underline-offset-4 hover:underline">
                      {use.screen}
                    </Link>
                  ) : (
                    use.screen
                  )}
                </span>
                <span className="text-muted-foreground">{use.detail}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <StockHealthExcludedSkusCard canManage={canManageExcludedSkus(has)} />
    </div>
  );
}
