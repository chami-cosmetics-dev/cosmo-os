import { NextResponse } from "next/server";
import { requireAnyPermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { z } from "@/lib/validation";
import { DEFAULT_ERROR_NUMBERS } from "@/lib/reports/error-numbers";
import { loadErrorNumbersReport } from "@/lib/reports/error-numbers-data";
import { loadCustomerReportSelection } from "@/lib/reports/customer-report-settings";
import { selectOnlineSummaryMerchants } from "@/lib/reports/customer-number-summary";
export const maxDuration = 300;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}, "Invalid date");
const schema = z.object({ from: day, to: day, numbers: z.array(z.string().trim().regex(/^\+?[\d ()-]{3,25}$/)).min(1).max(50).default(DEFAULT_ERROR_NUMBERS) }).refine(v => v.to >= v.from && (Date.parse(v.to) - Date.parse(v.from)) / 86400000 < 93, "Select a valid range of up to 93 days");
export async function POST(request: Request) {
  if (isVaultOsDeployment()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const auth = await requireAnyPermission(["contacts.master.read", "contacts.read"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const companyId = auth.context!.user!.companyId;
  if (!companyId) return NextResponse.json({ error: "No company assigned" }, { status: 403 });
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid report filters" }, { status: 400 });
  try {
    const selected = await loadCustomerReportSelection(companyId);
    const report = await loadErrorNumbersReport(companyId, input.data.from, input.data.to, input.data.numbers);
    return NextResponse.json({ ...report, availableOnlineMerchants: report.onlineCustomers.columns, onlineCustomers: selectOnlineSummaryMerchants(report.onlineCustomers, selected) });
  } catch (error) {
    console.error("[error-numbers] Report generation failed", error);
    return NextResponse.json({ error: "Unable to load the error numbers report. Please retry." }, { status: 500 });
  }
}
