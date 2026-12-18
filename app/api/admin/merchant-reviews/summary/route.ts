import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { fetchMerchantReviewSummary } from "@/lib/merchant-review-summary-data";
import { summaryDateRange } from "@/lib/merchant-review-summary";
import { loadSavedReviewRun } from "@/lib/merchant-review-report-runs";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const auth = await requirePermission("merchant_reviews.read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const companyId = auth.context?.user?.companyId;
  if (!companyId) return NextResponse.json({ error: "No company associated with your account." }, { status: 403 });
  if (request.nextUrl.searchParams.get("saved") === "latest") {
    try {
    const saved = await loadSavedReviewRun(companyId);
    return saved ? NextResponse.json({ ...saved.report, savedAt: saved.checkedAt?.toISOString() }, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "No completed overnight report is available yet. Configure recipients in Email Templates and wait for the next scheduled run." }, { status: 404 });
    } catch { return NextResponse.json({ error: "Could not load saved reports. Check that the report storage migration has been applied." }, { status: 503 }); }
  }
  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  try { summaryDateRange(from, to); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid report dates." }, { status: 400 }); }
  try {
    if (request.nextUrl.searchParams.get("fresh") !== "1") {
      const saved = await loadSavedReviewRun(companyId, { from, to });
      if (saved) return NextResponse.json({ ...saved.report, savedAt: saved.checkedAt?.toISOString() }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(await fetchMerchantReviewSummary(companyId, { from, to }), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not generate the merchant review summary. Please try again." }, { status: 503 });
  }
}
