import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  escapeEmailHtml,
  parseEmailAddressList,
  renderEmailTemplatePlaceholders,
} from "@/lib/email-templates/render";
import { sendErpSyncFailureAlertEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";
import { buildGrnPendingReportSnapshot, buildSummaryTableHtml, getCurrentColomboReportDate, normalizeGrnPendingTemplateBody, normalizeGrnPendingTemplateSubject } from "@/lib/grn-pending-email";
import { buildReceivableEmailPreview } from "@/lib/receivable-outstanding-email";
import { loadCachedReceivables, refreshReceivables } from "@/lib/receivable-outstanding";
import { GRN_PENDING_DAILY_KEY, INVENTORY_AGEING_DAILY_KEY, SUPPLIER_PAYABLE_OUTSTANDING_DAILY_KEY } from "@/lib/email-templates/catalog";
import { brandSummaryHtml, buildInventoryAgeingWorkbook, inventoryAgeingWarningHtml } from "@/lib/inventory-ageing/email";
import { loadInventoryAgeing } from "@/lib/inventory-ageing/load-new";
import { buildSupplierPayablesEmailPreview, buildSupplierPayablesEmailWorkbook } from "@/lib/supplier-payables-email";
import { loadCachedSupplierPayables, refreshSupplierPayables } from "@/lib/supplier-payables";
import { MARGIN_ISSUES_DAILY_KEY } from "@/lib/email-templates/catalog";
import { buildMarginIssuesEmailPreview, buildMarginIssuesWorkbook } from "@/lib/margin-issues-email";
import { loadMarginIssuesReport } from "@/lib/margin-issues";
import { requirePermission } from "@/lib/rbac";
import { loadStockHealthMailTestPlaceholders } from "@/lib/stock-health/summary-mail";
import { loadNewlyAddedReviewTestPlaceholders } from "@/lib/newly-added-review/send";
import { loadActiveAgainTestPlaceholders } from "@/lib/discontinued-items/active-again.server";
import { loadWeeklyReminderTestPlaceholders } from "@/lib/discontinued-items/weekly-reminder.server";
import { loadCallFollowUpTemplateTestPlaceholders } from "@/lib/call-follow-up-mail/send";
import { loadCallFollowUpFollowUpTestPlaceholders } from "@/lib/call-follow-up-mail/follow-up";
import { LIMITS, trimmedString } from "@/lib/validation";
import { MERCHANT_REVIEW_REPORT_KEY } from "@/lib/merchant-review-report-email-template";
import { loadReviewReportEmailPreview } from "@/lib/merchant-review-report-email";
import { PRICE_UPDATE_ANNOUNCEMENT_KEY } from "@/lib/email-templates/catalog";
import { priceUpdateEmailSample, renderPriceUpdateEmail } from "@/lib/price-updates/mail";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { META_ADS_REPORT_EMAIL_KEY, normalizeMetaAdsEmailBody } from "@/lib/meta-ads/email-template";
import { buildMetaAdsEmail } from "@/lib/meta-ads/email";

export const dynamic = "force-dynamic";
/** Stock Health / receivable tests may rebuild ERP data before sending. */
export const maxDuration = 300;

const testSendSchema = z.object({
  key: trimmedString(1, 64),
  name: trimmedString(1, 120),
  subject: trimmedString(0, LIMITS.emailTemplateSubject.max),
  bodyHtml: trimmedString(0, LIMITS.emailTemplateBody.max),
  recipients: z.string().max(LIMITS.emailTemplateRecipients.max).transform((s) => s.trim()),
  ccRecipients: z
    .string()
    .max(LIMITS.emailTemplateRecipients.max)
    .transform((s) => s.trim())
    .optional()
    .default(""),
});

const SAMPLE_PLACEHOLDERS: Record<string, string | number> = {
  companyName: "Cosmo OS",
  reportDate: new Date().toISOString().slice(0, 10),
  generatedAt: new Date().toLocaleString("en-LK", { timeZone: "Asia/Colombo" }),
  total: 12,
  notHandedOver: 4,
  notValued: 5,
  grnNotReceived: 3,
  staffName: "Sample Staff",
  resignationDate: new Date().toISOString().slice(0, 10),
  reason: "Test email",
  employeeNumber: "EMP-000",
  department: "Sample Department",
  designation: "Sample Designation",
  location: "Sample Location",
  itemCount: 10,
  erp1Label: "ERP 1",
  erp2Label: "ERP 2",
  erp1Count: 4,
  erp2Count: 6,
  erp1MissingStandardCount: 1,
  erp1MissingOgfCount: 1,
  erp1MissingBothCount: 2,
  erp2MissingStandardCount: 2,
  erp2MissingOgfCount: 1,
  erp2MissingBothCount: 3,
  erp1TableHtml: "<p>Sample ERP 1 table.</p>",
  erp2TableHtml: "<p>Sample ERP 2 table.</p>",
  standardMismatchCount: 1,
  standardMismatchTableHtml: "<p>Sample standard price mismatch table.</p>",
};

function htmlToPlain(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(request: NextRequest) {
  const auth = await requirePermission("settings.email_templates");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const userId = auth.context!.user!.id;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { companyId: true },
  });

  if (!user?.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = testSendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const toEmails = parseEmailAddressList(parsed.data.recipients);
  if ([PRICE_UPDATE_ANNOUNCEMENT_KEY, META_ADS_REPORT_EMAIL_KEY].includes(parsed.data.key) && isVaultOsDeployment()) {
    return NextResponse.json({ error: "Template not available" }, { status: 404 });
  }
  const ccEmails = parseEmailAddressList(parsed.data.ccRecipients);
  if (toEmails.length === 0) {
    return NextResponse.json({ error: "Add at least one To recipient before sending a test." }, { status: 400 });
  }

  let placeholders = SAMPLE_PLACEHOLDERS;
  let priceUpdateMail: ReturnType<typeof renderPriceUpdateEmail> | undefined;
  let attachments: Array<{ fileName: string; contentType: string; contentBase64: string }> | undefined;
  if (parsed.data.key === PRICE_UPDATE_ANNOUNCEMENT_KEY) {
    const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { name: true } });
    priceUpdateMail = renderPriceUpdateEmail(parsed.data, priceUpdateEmailSample(company?.name ?? ""));
  } else if (parsed.data.key === META_ADS_REPORT_EMAIL_KEY) {
    try {
      const actual = await buildMetaAdsEmail(user.companyId);
      placeholders = actual.placeholders;
      attachments = actual.attachments;
    } catch {
      return NextResponse.json({ error: "Could not generate the Meta Ads Excel attachment. Check META_ACCESS_TOKEN, META_AD_ACCOUNT_ID and Meta API availability before trying again." }, { status: 502 });
    }
  } else if (parsed.data.key === MERCHANT_REVIEW_REPORT_KEY) {
    try {
      const actual = await loadReviewReportEmailPreview(user.companyId);
      placeholders = actual.placeholders;
      attachments = [actual.attachment];
    } catch {
      return NextResponse.json({ error: "No completed saved review report is available. Wait for the overnight count before sending a test." }, { status: 409 });
    }
  } else if (parsed.data.key === GRN_PENDING_DAILY_KEY) {
    const reportDate = getCurrentColomboReportDate();
    const actual = await buildGrnPendingReportSnapshot(user.companyId, reportDate);
    placeholders = {
      ...SAMPLE_PLACEHOLDERS,
      companyName: actual.companyName,
      reportDate,
      generatedAt: actual.generatedAt,
      total: actual.summary.pendingTotal,
      notHandedOver: actual.summary.pending,
      notValued: actual.summary.notValued,
      awaitingReceive: actual.summary.awaitingReceive,
      pricingReview: actual.summary.pricingReview,
      grnNotReceived: actual.summary.notCompleted,
      marginApproval: actual.summary.marginApproval,
      paymentApproval: actual.summary.paymentApproval,
      paymentPending: actual.summary.paymentPending,
      summaryTableHtml: buildSummaryTableHtml(actual.summary),
      reportHtml: actual.reportHtml,
    };
    attachments = [{ fileName: actual.attachment.filename, contentType: actual.attachment.contentType, contentBase64: actual.attachment.buffer.toString("base64") }];
  } else if (parsed.data.key.startsWith("receivable_")) {
    const reportDate = getCurrentColomboReportDate();
    await refreshReceivables(user.companyId, reportDate);
    const actual = buildReceivableEmailPreview(await loadCachedReceivables(user.companyId, reportDate), parsed.data.key);
    placeholders = { ...SAMPLE_PLACEHOLDERS, reportDate, summaryTableHtml: actual.summaryTableHtml, rowCount: actual.rowCount, totalValue: actual.totalValue };
    attachments = [{ fileName: `${parsed.data.key}-${reportDate}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: actual.attachment.toString("base64") }];
  } else if (parsed.data.key === SUPPLIER_PAYABLE_OUTSTANDING_DAILY_KEY) {
    const reportDate = getCurrentColomboReportDate();
    await refreshSupplierPayables(user.companyId, reportDate);
    const actual = await loadCachedSupplierPayables(user.companyId, reportDate);
    const lineCount = actual.groups.reduce((sum, group) => sum + group.lines.length, 0);
    placeholders = { ...SAMPLE_PLACEHOLDERS, reportDate, summaryTableHtml: buildSupplierPayablesEmailPreview(actual.groups), supplierCount: actual.groups.length, lineCount };
    attachments = [{ fileName: `supplier-payable-outstanding-${reportDate}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: buildSupplierPayablesEmailWorkbook(actual.groups).toString("base64") }];
  } else if (parsed.data.key === INVENTORY_AGEING_DAILY_KEY) {
    const reportDate = getCurrentColomboReportDate();
    const report = await loadInventoryAgeing(user.companyId, reportDate);
    const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { name: true } });
    placeholders = {
      ...SAMPLE_PLACEHOLDERS,
      companyName: company?.name ?? "",
      reportDate,
      summaryTableHtml: brandSummaryHtml(report),
      warningHtml: inventoryAgeingWarningHtml(report),
    };
    attachments = [{ fileName: `inventory-ageing-${reportDate}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: buildInventoryAgeingWorkbook(report).toString("base64") }];
  } else if (parsed.data.key === MARGIN_ISSUES_DAILY_KEY) {
    const reportDate = getCurrentColomboReportDate();
    const report = await loadMarginIssuesReport(user.companyId, reportDate);
    const actual = buildMarginIssuesEmailPreview(report);
    placeholders = { ...SAMPLE_PLACEHOLDERS, reportDate, summaryTableHtml: actual.summaryTableHtml, skuCount: actual.skuCount, stockAvailable: actual.stockAvailable };
    attachments = [{ fileName: `margin-issues-${reportDate}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: buildMarginIssuesWorkbook(report).toString("base64") }];
  } else {
    // Stock Health weekly mails: today's real tables (Stock Health screen data) in the template,
    // with the same Excel attachments as the scheduled mail.
    const stockHealth = await loadStockHealthMailTestPlaceholders(user.companyId, parsed.data.key);
    if (stockHealth) {
      placeholders = { ...SAMPLE_PLACEHOLDERS, ...stockHealth.placeholders };
      attachments = stockHealth.attachments;
    }
    // Newly Added Priority Review / its follow-up: this month's real review in the template + its Excel.
    const newlyAdded = await loadNewlyAddedReviewTestPlaceholders(user.companyId, parsed.data.key);
    if (newlyAdded) {
      placeholders = { ...SAMPLE_PLACEHOLDERS, ...newlyAdded.placeholders };
      attachments = newlyAdded.attachments;
    }
    // Discontinued Items "active again": real flagged items (or a sample row); nothing marked as mailed.
    const activeAgain = await loadActiveAgainTestPlaceholders(user.companyId, parsed.data.key);
    if (activeAgain) placeholders = { ...SAMPLE_PLACEHOLDERS, ...activeAgain };
    // Item Drafting weekly reminder: today's real Waiting / Pending / Shopify Draft counts.
    const weeklyReminder = await loadWeeklyReminderTestPlaceholders(user.companyId, parsed.data.key);
    if (weeklyReminder) placeholders = { ...SAMPLE_PLACEHOLDERS, ...weeklyReminder };
    // Call Follow-up Mail: real summary + Excel for the first merchant with an email (sent to the To typed here).
    const callFollowUp = await loadCallFollowUpTemplateTestPlaceholders(user.companyId, parsed.data.key);
    if (callFollowUp) {
      placeholders = { ...SAMPLE_PLACEHOLDERS, ...callFollowUp.placeholders };
      attachments = callFollowUp.attachments;
    }
    // Call Follow-up follow-ups: latest run's saved first-mail counts vs today (+ Excel).
    const callFollowUpFollowUp = await loadCallFollowUpFollowUpTestPlaceholders(user.companyId, parsed.data.key);
    if (callFollowUpFollowUp) {
      placeholders = { ...SAMPLE_PLACEHOLDERS, ...callFollowUpFollowUp.placeholders };
      attachments = callFollowUpFollowUp.attachments;
    }
  }
  const templateSubject = parsed.data.key === GRN_PENDING_DAILY_KEY
    ? normalizeGrnPendingTemplateSubject(parsed.data.subject)
    : parsed.data.subject;
  const subject = `[TEST] ${priceUpdateMail?.subject ?? renderEmailTemplatePlaceholders(templateSubject, placeholders)}`;
  const templateBody = parsed.data.key === GRN_PENDING_DAILY_KEY
    ? normalizeGrnPendingTemplateBody(parsed.data.bodyHtml)
    : parsed.data.key === META_ADS_REPORT_EMAIL_KEY ? normalizeMetaAdsEmailBody(parsed.data.bodyHtml) : parsed.data.bodyHtml;
  const html = `<p style="color:#666;font-size:12px;">Test email for template <strong>${escapeEmailHtml(parsed.data.name)}</strong> (${escapeEmailHtml(parsed.data.key)}).</p>${priceUpdateMail?.html ?? renderEmailTemplatePlaceholders(templateBody, placeholders)}`;
  const plain = priceUpdateMail?.plain || htmlToPlain(html) || subject;

  const result = await sendErpSyncFailureAlertEmail({
    toEmails,
    ccEmails,
    subject,
    html,
    plain,
    attachments,
  });

  if (!result.success) {
    return NextResponse.json({ error: result.message ?? "Failed to send test email" }, { status: 502 });
  }

  return NextResponse.json({ success: true });
}
