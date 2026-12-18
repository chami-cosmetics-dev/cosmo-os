import { NextResponse } from "next/server";
import { requireAnyPermission, hasPermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { z } from "@/lib/validation";
import { customerReportMerchantOptions, loadCustomerReportSelection, saveCustomerReportSelection } from "@/lib/reports/customer-report-settings";
export async function GET() {
  if (isVaultOsDeployment()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const auth = await requireAnyPermission(["contacts.master.read", "contacts.read"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const companyId = auth.context!.user!.companyId;
  if (!companyId) return NextResponse.json({ error: "No company assigned" }, { status: 403 });
  try {
    const [merchants, selected] = await Promise.all([customerReportMerchantOptions(companyId), loadCustomerReportSelection(companyId)]);
    return NextResponse.json({ merchants: [...new Set([...merchants, ...(selected ?? [])])], selected,
      canEdit: hasPermission(auth.context!, "contacts.master.manage") || hasPermission(auth.context!, "contacts.manage") });
  } catch { return NextResponse.json({ error: "Unable to load online summary settings. Ensure the customer report migration has been applied." }, { status: 500 }); }
}
export async function PUT(request: Request) {
  if (isVaultOsDeployment()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const auth = await requireAnyPermission(["contacts.master.manage", "contacts.manage"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const companyId = auth.context!.user!.companyId;
  if (!companyId) return NextResponse.json({ error: "No company assigned" }, { status: 403 });
  const body = z.object({ selected: z.array(z.string().trim().min(1).max(200)).max(1000) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid merchant selection" }, { status: 400 });
  try { await saveCustomerReportSelection(companyId, body.data.selected); return NextResponse.json({ saved: true }); }
  catch { return NextResponse.json({ error: "Unable to save online summary settings. Ensure the customer report migration has been applied." }, { status: 500 }); }
}
