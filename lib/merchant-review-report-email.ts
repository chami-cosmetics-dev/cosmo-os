import "server-only";
import { trustShopBrand } from "@/lib/trustshop-brand";
import { prisma } from "@/lib/prisma";
import { escapeEmailHtml as esc, parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { MERCHANT_REVIEW_REPORT_KEY, MERCHANT_REVIEW_REPORT_TEMPLATE } from "@/lib/merchant-review-report-email-template";
import { sendErpSyncFailureAlertEmail } from "@/lib/maileroo";
import { buildMerchantReviewSummaryWorkbook } from "@/lib/merchant-review-summary-excel";
import { reviewSummaryColumns, type MerchantReviewSummary, type ReviewSummaryRow } from "@/lib/merchant-review-summary";
import { loadSavedReviewRun, type MerchantReviewReportRun } from "@/lib/merchant-review-report-runs";

const dateLabel = (date: string) => date.split("-").reverse().join(".");
export function reviewSummaryEmailTable(report: MerchantReviewSummary) {
  const cell = (value: string | number, bg = "#ffffff", bold = false) => `<td style="border:1px solid #b8b8b8;padding:5px 7px;background:${bg};${bold ? "font-weight:bold;" : ""}">${esc(String(value))}</td>`;
  const row = (r: ReviewSummaryRow, total = false) => `<tr>${cell(r.merchant, total ? "#fff2cc" : "#fce4d6", total)}${reviewSummaryColumns.map(({ key }) => cell(key === "percentage" ? (r.percentage === null ? "—" : `${Math.round(r.percentage * 100)}%`) : r[key]!, total ? "#fff2cc" : "#ffffff", total)).join("")}</tr>`;
  const th = (label: string, span = "") => `<th ${span} style="border:1px solid #b8b8b8;padding:7px;background:#c6efce;color:#111">${esc(label)}</th>`;
  const month = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(report.range.from));
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font:12px Arial,sans-serif;color:#111;background:#fff;width:100%"><thead><tr>${th("Merchant", 'rowspan="3"')}${th(`${month} Completed orders`, 'colspan="5"')}${reviewSummaryColumns.slice(5).map((c) => th(c.label, 'rowspan="3"')).join("")}</tr><tr>${th(trustShopBrand().appName.toUpperCase(), 'colspan="5"')}</tr><tr>${reviewSummaryColumns.slice(0, 5).map((c) => th(c.label)).join("")}</tr></thead><tbody>${report.rows.map((r) => row(r)).join("")}${row(report.total, true)}<tr>${cell("Customer", "#fce4d6")}${Array.from({ length: 8 }, () => cell("")).join("")}${cell(report.customer.count ?? "Pending")}${cell("")}</tr><tr>${cell("Grand Total", "#fff2cc", true)}${Array.from({ length: 8 }, () => cell("", "#fff2cc")).join("")}${cell(report.customer.count === null ? "Pending" : report.total.reviewsCollected + report.customer.count, "#fff2cc", true)}${cell("", "#fff2cc")}</tr></tbody></table>`;
}

export async function buildReviewReportEmail(run: MerchantReviewReportRun) {
  if (run.status !== "ready" || run.report.customer.status !== "ready") throw new Error("The saved review count is not complete.");
  const monthName = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(run.fromDate));
  const report = run.report;
  const placeholders = {
    monthName, periodLabel: run.kind === "monthly" ? "Monthly" : "Month to Date", asOfDate: dateLabel(run.scheduledDate),
    periodStart: dateLabel(run.fromDate), periodEnd: dateLabel(run.toDate), cutoff: `${dateLabel(run.scheduledDate)} 00:00`,
    summaryTableHtml: reviewSummaryEmailTable(report),
    countNote: `Customer = ${report.customer.totalReviews} TrustShop reviews minus ${report.cosmoReviewCount} saved written/claimed reviews. ${report.customer.productsChecked} products checked. Merchant-level users and DM General only.${report.excludedCosmoReviewCount ? ` ${report.excludedCosmoReviewCount} saved reviews for other staff are excluded from the merchant rows and Grand Total.` : ""}`,
  };
  const buffer = await buildMerchantReviewSummaryWorkbook(report).xlsx.writeBuffer();
  return { placeholders, attachment: { fileName: `website-reviews-${run.fromDate}-to-${run.toDate}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: Buffer.from(buffer).toString("base64") } };
}

export async function loadReviewReportEmailPreview(companyId: string) {
  const run = await loadSavedReviewRun(companyId);
  if (!run) throw new Error("No completed saved review report is available yet. Wait for the scheduled count before sending a test.");
  return buildReviewReportEmail(run);
}

export async function sendDueReviewReports(now = new Date()) {
  const due = await prisma.$queryRaw<MerchantReviewReportRun[]>`SELECT * FROM "MerchantReviewReportRun"
    WHERE "status" = 'ready' AND "sendStatus" = 'pending' AND "sendAt" <= ${now} ORDER BY "sendAt" LIMIT 5`;
  const results = [];
  for (const run of due) {
    const template = await prisma.emailTemplate.findUnique({ where: { companyId_key: { companyId: run.companyId, key: MERCHANT_REVIEW_REPORT_KEY } } });
    const toEmails = parseEmailAddressList(template?.recipients ?? "");
    if (!toEmails.length) { results.push({ id: run.id, status: "no_recipients" }); continue; }
    // Build before reserving the external send so a workbook error can be retried safely.
    const { placeholders, attachment } = await buildReviewReportEmail(run);
    const subject = renderEmailTemplatePlaceholders(template?.subject || MERCHANT_REVIEW_REPORT_TEMPLATE.subject, placeholders);
    const html = renderEmailTemplatePlaceholders(template?.bodyHtml || MERCHANT_REVIEW_REPORT_TEMPLATE.bodyHtml, placeholders);
    const reserved = await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "sendStatus" = 'sending', "updatedAt" = NOW()
      WHERE "id" = ${run.id} AND "sendStatus" = 'pending' AND "status" = 'ready'`;
    if (!reserved) continue;
    try {
      const sent = await sendErpSyncFailureAlertEmail({ toEmails, ccEmails: parseEmailAddressList(template?.ccRecipients ?? ""), subject, html,
        plain: `${trustShopBrand().storeName} website review summary: ${run.fromDate} to ${run.toDate}. Midnight cutoff ${run.scheduledDate}. See the attached workbook.`, attachments: [attachment] });
      if (!sent.success) throw new Error("Email delivery was not confirmed. Check email logs before resending.");
      await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "sendStatus" = 'sent', "sentAt" = NOW(), "updatedAt" = NOW(), "lastError" = NULL WHERE "id" = ${run.id}`;
      results.push({ id: run.id, status: "sent" });
    } catch {
      // An uncertain provider response must not trigger duplicate emails on the next cron tick.
      await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "sendStatus" = 'uncertain', "lastError" = 'Email delivery was not confirmed; check provider logs before resending.', "updatedAt" = NOW() WHERE "id" = ${run.id}`;
      results.push({ id: run.id, status: "uncertain" });
    }
  }
  return results;
}
