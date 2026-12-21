import "server-only";
import { prisma } from "@/lib/prisma";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { invalidEmailEntries, logMailAttempt, recipientsText } from "@/lib/email-logs/mail-log-store";
import { sendErpSyncFailureAlertEmail } from "@/lib/maileroo";
import { metaConfig } from "./config";
import { MetaClient } from "./client";
import { retrieveReport } from "./report";
import { populateCatalogPrices } from "./catalog";
import { buildMetaWorkbook } from "./workbook";
import { isMetaAdsEmailDue, metaAdsEmailPeriod } from "./email-period";
import { META_ADS_REPORT_EMAIL_KEY, META_ADS_REPORT_EMAIL_TEMPLATE, normalizeMetaAdsEmailBody } from "./email-template";

/** Same generator and company-scoped Shopify pricing as the manual download. */
export async function buildMetaAdsEmail(companyId: string, now = new Date(), signal = AbortSignal.timeout(270_000)) {
  if (isVaultOsDeployment()) throw new Error("Meta Ads reports are not available in Vault OS.");
  const config = metaConfig();
  const period = metaAdsEmailPeriod(now);
  const client = new MetaClient(config, signal);
  const attachments = [];
  for (const account of config.accounts) {
    signal.throwIfAborted();
    const data = await retrieveReport(client, { account, from: period.from, to: period.to, summaryFrom: period.summaryFrom }, () => {});
    await populateCatalogPrices(data, client, companyId, signal);
    const buffer = await buildMetaWorkbook(data);
    signal.throwIfAborted();
    attachments.push({
      fileName: `Meta Ads Report ${period.from} to ${period.to}${config.accounts.length > 1 ? ` (${account})` : ""}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      contentBase64: Buffer.from(buffer).toString("base64"),
    });
  }
  return { placeholders: { periodStart: period.from, periodEnd: period.to, sendDate: period.sendDate }, attachments };
}

/** Store delivery metadata only; never persist advertising data or workbook contents. */
export async function sendScheduledMetaAdsEmails(now = new Date()) {
  if (isVaultOsDeployment() || !isMetaAdsEmailDue(now)) return [];
  const templates = await prisma.emailTemplate.findMany({ where: { key: META_ADS_REPORT_EMAIL_KEY, recipients: { not: "" } } });
  const { sendDate: mailDate } = metaAdsEmailPeriod(now);
  const signal = AbortSignal.timeout(270_000);
  const results: Array<{ companyId: string; status: string }> = [];
  for (const template of templates) {
    const companyId = template.companyId;
    const toEmails = parseEmailAddressList(template.recipients);
    const ccEmails = parseEmailAddressList(template.ccRecipients);
    if (!toEmails.length || invalidEmailEntries(template.recipients, template.ccRecipients).length) {
      results.push({ companyId, status: "invalid_recipients" });
      continue;
    }
    const recipients = recipientsText({ to: toEmails, cc: ccEmails });
    const key = { companyId, mailDate, part: META_ADS_REPORT_EMAIL_KEY };
    // Unique company/date/part plus conditional retry prevents overlapping cron deliveries.
    const created = await prisma.stockHealthSummaryMail.createMany({
      data: [{ ...key, status: "preparing", recipients }], skipDuplicates: true,
    });
    if (!created.count) {
      const retry = await prisma.stockHealthSummaryMail.updateMany({
        where: { ...key, status: "failed" }, data: { status: "preparing", recipients, error: null },
      });
      if (!retry.count) { results.push({ companyId, status: "already_reserved" }); continue; }
    }
    const log = await prisma.stockHealthSummaryMail.findUniqueOrThrow({ where: { companyId_mailDate_part: key }, select: { id: true } });
    let sending = false;
    try {
      const actual = await buildMetaAdsEmail(companyId, now, signal);
      const subject = renderEmailTemplatePlaceholders(template.subject || META_ADS_REPORT_EMAIL_TEMPLATE.subject, actual.placeholders);
      const html = renderEmailTemplatePlaceholders(normalizeMetaAdsEmailBody(template.bodyHtml), actual.placeholders);
      signal.throwIfAborted();
      await prisma.stockHealthSummaryMail.update({ where: { id: log.id }, data: { status: "sending" } });
      sending = true;
      const sent = await sendErpSyncFailureAlertEmail({
        toEmails, ccEmails, subject, html, plain: html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
        attachments: actual.attachments,
      });
      if (!sent.success) throw new Error("Delivery not confirmed");
      await prisma.stockHealthSummaryMail.update({ where: { id: log.id }, data: { status: "sent", error: null } });
      await logMailAttempt(log.id, "sent", { source: "cron", recipients, error: null, triggeredBy: null });
      results.push({ companyId, status: "sent" });
    } catch {
      // Never automatically retry a possibly accepted external send, including a DB failure after sending.
      const status = sending ? "uncertain" : "failed";
      const error = sending ? "Delivery was not confirmed. Check the mail provider before resending."
        : "Meta Ads report generation failed. Check the Meta configuration, API availability and report timeout before retrying.";
      await prisma.stockHealthSummaryMail.update({ where: { id: log.id }, data: { status, error } });
      await logMailAttempt(log.id, "failed", { source: "cron", recipients, error, triggeredBy: null });
      results.push({ companyId, status });
    }
  }
  return results;
}
