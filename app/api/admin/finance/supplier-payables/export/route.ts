import { NextRequest, NextResponse } from "next/server";
import { buildSupplierPayablesEmailWorkbook } from "@/lib/supplier-payables-email";

import { loadCachedSupplierPayables } from "@/lib/supplier-payables";
import { defaultSupplierPayablesReportDate } from "@/lib/supplier-payables";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(context, "finance.supplier_payables.read")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const companyId = context.user.companyId;
  if (!companyId) return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  const reportDate = request.nextUrl.searchParams.get("reportDate") ?? defaultSupplierPayablesReportDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return NextResponse.json({ error: "Invalid reportDate" }, { status: 400 });

  const loaded = await loadCachedSupplierPayables(companyId, reportDate);
  const buffer = buildSupplierPayablesEmailWorkbook(loaded.groups);
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="supplier-payables-${reportDate}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
