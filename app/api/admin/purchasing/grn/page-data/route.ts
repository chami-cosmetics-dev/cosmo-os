import { gzipJson } from "@/lib/gzip-json";
import { NextRequest, NextResponse } from "next/server";
import { resolveViewerFinanceLocationIds } from "@/lib/approval-workflow";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { autoMatchBackfillIntercompanyGrn, autoMatchIntercompanyGrn } from "@/lib/grn";
import { loadGrnPageData } from "@/lib/grn-page-data";

export const dynamic = "force-dynamic";

function parseDateParam(value: string | null, endOfDay = false) {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function GET(request: NextRequest) {
  const context = await getCurrentUserContext();
  const user = context?.user;
  if (!user?.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }
  const userCompanyId = user.companyId;
  const canViewHandover =
    hasPermission(context, "purchasing.grn.view_handover") ||
    hasPermission(context, "purchasing.grn.mark_handover");
  const canViewValued =
    hasPermission(context, "purchasing.grn.view_valued") ||
    hasPermission(context, "purchasing.grn.mark_valued");
  const canViewReceived =
    hasPermission(context, "purchasing.grn.view_received") ||
    hasPermission(context, "purchasing.grn.mark_received");
  const canUseGrn =
    hasPermission(context, "purchasing.grn.read") ||
    hasPermission(context, "purchasing.grn.margin_approval") ||
    hasPermission(context, "purchasing.grn.payment_approval.read") ||
    hasPermission(context, "purchasing.grn.payment_approval.manage");
  if (!canUseGrn) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const canManagePayment = hasPermission(context, "purchasing.grn.payment_approval.manage");
  const roleNames = context?.roleNames ?? [];
  const shouldScopeToUserCompany =
    !canViewReceived &&
    !canViewHandover &&
    !canViewValued &&
    !hasPermission(context, "purchasing.grn.match_ssr") &&
    !canManagePayment;
  const shouldShowOnlyHandoveredForValued =
    canViewValued &&
    !canViewHandover &&
    !hasPermission(context, "purchasing.grn.match_ssr");
  const shouldShowOnlyValuedForReceived =
    canViewReceived &&
    !canViewHandover &&
    !canViewValued &&
    !hasPermission(context, "purchasing.grn.match_ssr");
  const financeLocationIds = shouldScopeToUserCompany
    ? await resolveViewerFinanceLocationIds(user.id, userCompanyId, roleNames)
    : null;
  const companyScope = shouldScopeToUserCompany ? { companyId: userCompanyId } : {};
  const locationScope =
    shouldScopeToUserCompany && financeLocationIds !== null
      ? financeLocationIds.length === 0
        ? { id: "__no_finance_locations__" }
        : { companyLocationId: { in: financeLocationIds } }
      : {};
  const stageVisibilityScope =
    !isVaultOsDeployment() ? {} : shouldShowOnlyValuedForReceived
      ? !isVaultOsDeployment()
        ? {
            valuedAt: { not: null },
            handoverAt: { not: null },
          }
        : { valuedAt: { not: null } }
      : shouldShowOnlyHandoveredForValued
        ? { handoverAt: { not: null } }
        : {};

  const from = parseDateParam(request.nextUrl.searchParams.get("from"));
  const to = parseDateParam(request.nextUrl.searchParams.get("to"), true);
  const dateFilter = from || to ? { gte: from ?? undefined, lte: to ?? undefined } : undefined;

  await Promise.all([autoMatchIntercompanyGrn(), autoMatchBackfillIntercompanyGrn()]);

  return gzipJson(await loadGrnPageData({ userCompanyId, companyScope, locationScope, stageVisibilityScope, dateFilter }));
}
