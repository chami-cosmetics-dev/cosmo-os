import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseEmailAddressList } from "@/lib/email-templates/render";
import { MERCHANT_REVIEW_REPORT_KEY } from "@/lib/merchant-review-report-email-template";
import { merchantReviewReportSchedule } from "@/lib/merchant-review-report-schedule";
import { createScheduledReviewRun, processNextReviewRun } from "@/lib/merchant-review-report-runs";
import { sendDueReviewReports } from "@/lib/merchant-review-report-email";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  const schedule = merchantReviewReportSchedule(now);
  const errors: string[] = [];
  if (schedule) {
    const templates = await prisma.emailTemplate.findMany({ where: { key: MERCHANT_REVIEW_REPORT_KEY, recipients: { not: "" } }, select: { companyId: true, recipients: true } });
    for (const template of templates) if (parseEmailAddressList(template.recipients).length) {
      try { await createScheduledReviewRun(template.companyId, schedule); }
      catch { errors.push(`Could not prepare the review report for company ${template.companyId}. Check TrustShop configuration and report data.`); }
    }
  }
  // Send ready reports first at 09:00; a long counting batch must not delay those emails.
  const emails = await sendDueReviewReports(now);
  const count = await processNextReviewRun(now);
  return NextResponse.json({ count, emails, errors }, { status: errors.length || count.status === "failed" || emails.some((r) => r.status === "uncertain") ? 500 : 200 });
}
