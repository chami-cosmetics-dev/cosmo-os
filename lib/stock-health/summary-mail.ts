import "server-only";

import { Prisma } from "@prisma/client";

import { parseEmailAddressList } from "@/lib/email-templates/render";
import {
  claimMailForResend,
  errorText,
  invalidEmailEntries,
  logMailAttempt,
  MAIL_STUCK_MS,
  markMailFailed,
  recipientProblem,
  recipientsText,
  recordScheduledMailFailure,
  type AttemptInput,
  type MailRecipients,
} from "@/lib/email-logs/mail-log-store";
import { formatAppDate, formatAppDateTime, formatAppIsoDate } from "@/lib/format-datetime";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";
import { summarizeShopStockLocationByPriority } from "@/lib/shop-stock-status/calc";
import { ONLINE_STOCK_COLUMNS, SHOP_STOCK_COLUMNS } from "@/lib/shop-stock-status/config";
import type { ShopStockStatus } from "@/lib/shop-stock-status/config";
import { loadShopStockStatus } from "@/lib/shop-stock-status/load";
import { buildShopStockStatusWorkbook } from "@/lib/shop-stock-status/workbook";
import { notCountedReasonOf, summarizeByStatus, summarizeRopStatus } from "@/lib/stock-health/calc";
import { buildDiscontinueMovement, type SkuStatus } from "@/lib/stock-health/discontinue-movement";
import {
  buildRopStatusWorkbook,
  buildWeeklySummaryWorkbook,
  XLSX_CONTENT_TYPE,
  type StockHealthWorkbook,
} from "@/lib/stock-health/export-workbooks";
import {
  currentMonthName,
  loadStockHealthRopData,
  type StockHealthRopData,
} from "@/lib/stock-health/rop-status";
import {
  buildStockHealthSummaryMail,
  STOCK_HEALTH_MAIL_TEMPLATES,
  stockHealthMailPlaceholders,
  STOCK_HEALTH_MAIL_PARTS,
  type StockHealthMailPart,
  type StockHealthSummaryMailData,
} from "@/lib/stock-health/summary-mail-html";
import {
  loadPreviousStockHealthSnapshot,
  loadStockHealthSkuSnapshot,
  stockHealthSkuSnapshotWrites,
  stockHealthSnapshotWrites,
} from "@/lib/stock-health/weekly-summary";

export type { MailRecipients };

export type StockHealthMailTemplate = {
  key: string;
  name: string;
  subject: string;
  bodyHtml: string;
  recipients: MailRecipients;
  /** Entries in the template's To / CC that are not valid email addresses (e.g. a typo). */
  invalidRecipients: string[];
};

/**
 * Why a mail cannot go out to its Email Template's To / CC — an invalid address, or no To —
 * or null when it can. Logged as the failure reason.
 */
export function stockHealthRecipientProblem(template: StockHealthMailTemplate): string | null {
  return recipientProblem({
    templateName: template.name,
    to: template.recipients.to,
    invalid: template.invalidRecipients,
  });
}

/**
 * One mail's Email Template (Settings → Email Templates): To / CC as saved there (none until
 * someone adds them), Subject / Body as saved or the default.
 */
export async function loadStockHealthMailTemplate(
  companyId: string,
  part: StockHealthMailPart,
): Promise<StockHealthMailTemplate> {
  const defaults = STOCK_HEALTH_MAIL_TEMPLATES[part];
  const stored = await prisma.emailTemplate.findUnique({
    where: { companyId_key: { companyId, key: defaults.key } },
    select: { name: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
  });
  const to = parseEmailAddressList(stored?.recipients);
  const cc = parseEmailAddressList(stored?.ccRecipients).filter((email) => !to.includes(email));
  return {
    key: defaults.key,
    name: stored?.name || (part === "weekly" ? "Stock Health Weekly Summary" : "Stock Availability Status"),
    subject: stored?.subject?.trim() || defaults.subject,
    bodyHtml: stored?.bodyHtml?.trim() || defaults.bodyHtml,
    recipients: { to, cc },
    invalidRecipients: invalidEmailEntries(stored?.recipients, stored?.ccRecipients),
  };
}

/** A YYYY-MM-DD Colombo day → display date (same format as the screen). */
function dateLabelOf(isoDate: string): string {
  return formatAppDate(`${isoDate}T12:00:00+05:30`);
}

type MailAttachment = { fileName: string; contentType: string; contentBase64: string };
type BuiltMail = { subject: string; html: string; plain: string; attachments: MailAttachment[] };

function xlsxAttachment({ fileName, buffer }: StockHealthWorkbook): MailAttachment {
  return { fileName, contentType: XLSX_CONTENT_TYPE, contentBase64: buffer.toString("base64") };
}

type MailWorkbookInputs = { data: StockHealthRopData; shopStock: ShopStockStatus };

/**
 * Each mail's Excel attachments — the same files as the screens' Export buttons, built from the
 * mail's own data load:
 * - Weekly Summary → Stock Health Weekly Summary "Download breakdown"
 * - Stock Availability Status → ROP Status "Download breakdown" + Shop Stock Status
 *   "Export (SHOP + ONLINE)"
 */
const MAIL_WORKBOOKS: Record<
  StockHealthMailPart,
  (inputs: MailWorkbookInputs) => Promise<StockHealthWorkbook[]>
> = {
  weekly: async ({ data }) => [buildWeeklySummaryWorkbook(data)],
  rop: async ({ data, shopStock }) => [
    buildRopStatusWorkbook(data),
    await buildShopStockStatusWorkbook(shopStock),
  ],
};

/**
 * Both mails' figures, from the same functions as the screen: Weekly Summary =
 * `summarizeByStatus`, ROP Status = `summarizeRopStatus`, over one load of the live ERP data,
 * so both mails use the same stock. `refresh` regenerates the ERP stock report.
 */
async function loadMailInputs(
  companyId: string,
  mailDate: string,
  options: { refresh: boolean; test: boolean },
): Promise<{
  current: ReturnType<typeof summarizeByStatus>;
  skuStatuses: SkuStatus[];
  mailData: StockHealthSummaryMailData;
  data: StockHealthRopData;
  shopStock: ShopStockStatus;
}> {
  const [data, previous, company] = await Promise.all([
    loadStockHealthRopData(companyId, { refresh: options.refresh }),
    loadPreviousStockHealthSnapshot(companyId, mailDate),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const current = summarizeByStatus(data.items, data.stockBySku, data.excluded);
  // Each counted Common SKU's priority now (the same rows as the Weekly Summary counts).
  const skuStatuses: SkuStatus[] = data.ropRows.map((row) => ({
    commonSku: row.commonSku,
    status: row.status,
    itemName: [...row.variants].sort((a, b) => a.sku.localeCompare(b.sku)).find((v) => v.itemName)?.itemName ?? null,
  }));
  const previousSkus = previous ? await loadStockHealthSkuSnapshot(companyId, previous.snapshotDate) : [];
  // After the load above (not alongside it), so it reads the same — just refreshed — ERP data.
  const shopStock = await loadShopStockStatus(companyId);
  const locations: StockHealthSummaryMailData["locations"] = [
    ...SHOP_STOCK_COLUMNS.filter((c) => c.key !== "online").map((c) => ({
      type: "Shop" as const,
      label: c.label,
      byPriority: summarizeShopStockLocationByPriority(shopStock.tabs.shops, c.key),
    })),
    ...ONLINE_STOCK_COLUMNS.map((c) => ({
      type: "Online" as const,
      label: c.label,
      byPriority: summarizeShopStockLocationByPriority(shopStock.tabs.online, c.key),
    })),
  ];
  const mailData: StockHealthSummaryMailData = {
    dateLabel: dateLabelOf(mailDate),
    month: currentMonthName(),
    stockAsOf: formatAppDateTime(data.fetchedAt),
    sentAt: formatAppDateTime(new Date()),
    current,
    previous: previous && { dateLabel: dateLabelOf(previous.snapshotDate), rows: previous.rows },
    rop: summarizeRopStatus(data.ropRows),
    test: options.test,
    companyName: company?.name ?? "",
    locations,
    // null = no item-level snapshot from last week yet → the mail says tracking starts next week.
    discontinue:
      previous && previousSkus.length > 0
        ? {
            previousDateLabel: dateLabelOf(previous.snapshotDate),
            movement: buildDiscontinueMovement(previousSkus, skuStatuses, (sku) =>
              notCountedReasonOf(sku, data.items, data.stockBySku, data.excluded),
            ),
          }
        : null,
  };
  return { current, skuStatuses, mailData, data, shopStock };
}

/** Both mails built from one data load, each with its Email Template's Subject / Body. */
async function loadMailData(
  companyId: string,
  mailDate: string,
  options: { refresh: boolean; test: boolean; attachFor: readonly StockHealthMailPart[] },
  templates: Record<StockHealthMailPart, StockHealthMailTemplate>,
): Promise<{
  current: ReturnType<typeof summarizeByStatus>;
  skuStatuses: SkuStatus[];
  mails: Record<StockHealthMailPart, BuiltMail>;
}> {
  const { current, skuStatuses, mailData, data, shopStock } = await loadMailInputs(companyId, mailDate, options);
  const build = async (part: StockHealthMailPart): Promise<BuiltMail> => ({
    ...buildStockHealthSummaryMail(mailData, part, templates[part]),
    // Only the mails actually being sent get their Excel files built.
    attachments: options.attachFor.includes(part)
      ? (await MAIL_WORKBOOKS[part]({ data, shopStock })).map(xlsxAttachment)
      : [],
  });
  const [weekly, rop] = await Promise.all([build("weekly"), build("rop")]);
  return { current, skuStatuses, mails: { weekly, rop } };
}

async function loadBothTemplates(companyId: string): Promise<Record<StockHealthMailPart, StockHealthMailTemplate>> {
  const [weekly, rop] = await Promise.all([
    loadStockHealthMailTemplate(companyId, "weekly"),
    loadStockHealthMailTemplate(companyId, "rop"),
  ]);
  return { weekly, rop };
}

/**
 * Settings → Email Templates "Send test mail" for the two Stock Health keys: the real
 * placeholder values (today's tables, screen cache), to fill the template being edited, plus
 * the same Excel attachments the scheduled mail carries.
 */
export async function loadStockHealthMailTestPlaceholders(
  companyId: string,
  key: string,
): Promise<{ placeholders: Record<string, string>; attachments: MailAttachment[] } | null> {
  const part = STOCK_HEALTH_MAIL_PARTS.find((x) => STOCK_HEALTH_MAIL_TEMPLATES[x].key === key);
  if (!part) return null;
  const { mailData, data, shopStock } = await loadMailInputs(companyId, formatAppIsoDate(new Date()), {
    refresh: false,
    test: true,
  });
  return {
    placeholders: stockHealthMailPlaceholders(mailData, part),
    attachments: (await MAIL_WORKBOOKS[part]({ data, shopStock })).map(xlsxAttachment),
  };
}

export type StockHealthSummaryMailResult = {
  companyId: string;
  /** weekly = mail 1 (Weekly Summary), rop = mail 2 (Stock Availability Status). */
  part: StockHealthMailPart;
  status:
    | "sent"
    | "failed"
    | "skipped_wrong_day"
    | "skipped_no_recipients"
    | "skipped_already_sent"
    | "preview";
  mailDate: string;
  recipientCount: number;
  subject?: string;
  /** Only for preview. */
  html?: string;
  error?: string;
};

/**
 * The day each mail goes out (Asia/Colombo, 9:00 AM — see vercel.json): mail 2 on Monday,
 * mail 1 on Tuesday. 1 = Monday … 7 = Sunday.
 */
export const STOCK_HEALTH_MAIL_DAYS: Record<StockHealthMailPart, { weekday: number; label: string }> = {
  weekly: { weekday: 2, label: "Tuesday" },
  rop: { weekday: 1, label: "Monday" },
};

/** 1 = Monday … 7 = Sunday, for a YYYY-MM-DD date. */
function weekdayOf(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay() || 7;
}

const logKey = (companyId: string, mailDate: string, part: StockHealthMailPart) => ({
  companyId_mailDate_part: { companyId, mailDate, part },
});

/** Kept for the log loader; the same as MAIL_STUCK_MS. */
export const STOCK_HEALTH_MAIL_STUCK_MS = MAIL_STUCK_MS;

/**
 * Claims today's send of one mail. A row per company + day + mail is created before sending;
 * a second run finds it and stops. Only a failed send is claimed again. A run that dies
 * between the claim and the send leaves "sending" — never retried automatically, so no double
 * send (the log offers Resend for it after STOCK_HEALTH_MAIL_STUCK_MS). Returns the row id.
 */
async function claimSend(
  companyId: string,
  mailDate: string,
  part: StockHealthMailPart,
  recipients: MailRecipients,
): Promise<string | null> {
  const data = { status: "sending", recipients: recipientsText(recipients), error: null };
  try {
    const row = await prisma.stockHealthSummaryMail.create({
      data: { companyId, mailDate, part, ...data },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
  }
  const { count } = await prisma.stockHealthSummaryMail.updateMany({
    where: { companyId, mailDate, part, status: "failed" },
    data,
  });
  if (count !== 1) return null;
  const row = await prisma.stockHealthSummaryMail.findUnique({ where: logKey(companyId, mailDate, part), select: { id: true } });
  return row?.id ?? null;
}

/** True when this mail was already sent (or is being sent) today — only a failed one is retried. */
async function alreadySent(companyId: string, mailDate: string, part: StockHealthMailPart): Promise<boolean> {
  const row = await prisma.stockHealthSummaryMail.findUnique({
    where: logKey(companyId, mailDate, part),
    select: { status: true },
  });
  return row !== null && row.status !== "failed";
}

/**
 * Sends a claimed mail ("sending" row) and records the outcome: the row's status + one attempt.
 * Mail 1 (Weekly Summary) also saves its snapshot when `saveSnapshot`, in the same transaction
 * that marks it sent.
 */
async function deliverClaimedMail(input: {
  mailId: string;
  companyId: string;
  mailDate: string;
  part: StockHealthMailPart;
  recipients: MailRecipients;
  mail: BuiltMail;
  current: ReturnType<typeof summarizeByStatus>;
  skuStatuses: SkuStatus[];
  saveSnapshot: boolean;
  source: AttemptInput["source"];
  triggeredBy: string | null;
  /** Extra note on the sent attempt (e.g. resent with today's stock). */
  note?: string;
}): Promise<{ ok: boolean; error?: string; note?: string }> {
  const { mailId, companyId, mailDate, part } = input;
  const recipients = recipientsText(input.recipients);
  const base = { source: input.source, recipients, triggeredBy: input.triggeredBy };

  const { send, attachmentsDropped } = await sendWithAttachmentFallback(input.recipients, input.mail, part);
  if (!send.success) {
    const error = send.message || "Send failed";
    await markMailFailed(mailId, { ...base, error });
    console.error(`[stock-health-mail] ${part} mail failed for ${mailDate} (company ${companyId}):`, error);
    return { ok: false, error };
  }

  const notes = [input.note, attachmentsDropped && `Sent without Excel attachments: ${attachmentsDropped}`];
  const markSentData = { status: "sent", error: null, recipients };
  try {
    const markSent = prisma.stockHealthSummaryMail.update({ where: { id: mailId }, data: markSentData });
    await prisma.$transaction(
      input.saveSnapshot
        ? [
            ...stockHealthSnapshotWrites(companyId, mailDate, input.current),
            ...stockHealthSkuSnapshotWrites(companyId, mailDate, input.skuStatuses),
            markSent,
          ]
        : [markSent],
    );
  } catch (error) {
    // The mail went out: still mark it sent (it must not be offered for Resend), without the snapshot.
    console.error(`[stock-health-mail] ${part} mail sent, but saving failed (${mailDate}, company ${companyId}):`, error);
    notes.push(`Sent, but saving the weekly snapshot failed: ${errorText(error)}`);
    await prisma.stockHealthSummaryMail
      .update({ where: { id: mailId }, data: markSentData })
      .catch((e) => console.error(`[stock-health-mail] marking ${part} mail sent failed (mail ${mailId}):`, e));
  }
  const note = notes.filter(Boolean).join(" ") || undefined;
  await logMailAttempt(mailId, "sent", { ...base, error: note ?? null });
  console.log(`[stock-health-mail] ${part} mail sent for ${mailDate} (company ${companyId}, ${input.source}).`);
  return { ok: true, note };
}

/**
 * One scheduled mail for one company, once per day: mail 2 (Stock Availability Status) on Monday,
 * mail 1 (Weekly Summary) on Tuesday, each with fresh ERP stock, to
 * that mail's Email Template To / CC (Settings → Email Templates). When mail 1 goes out, this week's Weekly Summary (totals + each
 * item's priority) is saved as the snapshot next week's mail 1 compares against.
 *
 * Every outcome on the right day is logged (Email Logs → Stock Health Mails): no / invalid
 * recipients and an ERP load error count as failed, with the reason, so the mail can be resent.
 */
export async function sendScheduledStockHealthMail(
  companyId: string,
  part: StockHealthMailPart,
  mailDate = formatAppIsoDate(new Date()),
): Promise<StockHealthSummaryMailResult> {
  const result = (
    status: StockHealthSummaryMailResult["status"],
    extra: Partial<StockHealthSummaryMailResult> = {},
  ): StockHealthSummaryMailResult => ({ companyId, part, mailDate, status, recipientCount: 0, ...extra });

  if (weekdayOf(mailDate) !== STOCK_HEALTH_MAIL_DAYS[part].weekday) return result("skipped_wrong_day");

  const templates = await loadBothTemplates(companyId);
  const template = templates[part];
  const recipients = template.recipients;
  const recipientCount = recipients.to.length + recipients.cc.length;
  if (await alreadySent(companyId, mailDate, part)) {
    console.log(`[stock-health-mail] ${part} mail already sent for ${mailDate} (company ${companyId}) — skipped.`);
    return result("skipped_already_sent", { recipientCount });
  }
  const attempt = { source: "cron" as const, recipients: recipientsText(recipients), triggeredBy: null };

  const problem = stockHealthRecipientProblem(template);
  if (problem) {
    console.warn(`[stock-health-mail] "${template.name}" (${template.key}) not sent (company ${companyId}, ${mailDate}): ${problem}`);
    await recordScheduledMailFailure(companyId, mailDate, part, { ...attempt, error: problem });
    return result("failed", { recipientCount, error: problem });
  }

  // The slow ERP load happens before the claim, so the claim → send window is short.
  let loaded: Awaited<ReturnType<typeof loadMailData>>;
  try {
    loaded = await loadMailData(companyId, mailDate, { refresh: true, test: false, attachFor: [part] }, templates);
  } catch (error) {
    const reason = `Could not build the mail (ERP stock / data load failed): ${errorText(error)}`;
    console.error(`[stock-health-mail] ${part} mail failed for ${mailDate} (company ${companyId}):`, error);
    await recordScheduledMailFailure(companyId, mailDate, part, { ...attempt, error: reason });
    return result("failed", { recipientCount, error: reason });
  }
  const mail = loaded.mails[part];
  const mailId = await claimSend(companyId, mailDate, part, recipients);
  if (!mailId) return result("skipped_already_sent", { recipientCount });

  const delivered = await deliverClaimedMail({
    mailId,
    companyId,
    mailDate,
    part,
    recipients,
    mail,
    current: loaded.current,
    skuStatuses: loaded.skuStatuses,
    saveSnapshot: part === "weekly",
    source: "cron",
    triggeredBy: null,
  });
  return delivered.ok
    ? result("sent", { recipientCount, subject: mail.subject, ...(delivered.note && { error: delivered.note }) })
    : result("failed", { recipientCount, subject: mail.subject, error: delivered.error });
}

/** Whole days from one YYYY-MM-DD date to another. */
function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

function isStockHealthMailPart(part: string): part is StockHealthMailPart {
  return (STOCK_HEALTH_MAIL_PARTS as readonly string[]).includes(part);
}

/**
 * Email Logs → Stock Health Mails → Resend: sends a failed mail (or one stuck at
 * "sending") again on the same log row, rebuilt with today's ERP stock under its original mail
 * date, to its Email Template's current To / CC. Each try adds an attempt; once one succeeds the
 * row is sent (read-only). Mail 1 saves its weekly snapshot only when resent within 7 days of its
 * date, so a late resend never overwrites an older week with today's figures.
 */
export async function resendStockHealthSummaryMail(input: {
  companyId: string;
  mailId: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; error?: string; note?: string }> {
  const claim = await claimMailForResend(input);
  if (!claim.ok) return { ok: false, error: claim.error };
  const { row } = claim;
  if (!isStockHealthMailPart(row.part)) return { ok: false, error: "Log row not found." };

  const part = row.part;
  const attempt = { source: "resend" as const, recipients: row.recipients, triggeredBy: input.triggeredBy };
  try {
    const templates = await loadBothTemplates(input.companyId);
    const template = templates[part];
    attempt.recipients = recipientsText(template.recipients);
    const problem = stockHealthRecipientProblem(template);
    if (problem) {
      await markMailFailed(row.id, { ...attempt, error: problem });
      return { ok: false, error: problem };
    }
    const loaded = await loadMailData(
      input.companyId,
      row.mailDate,
      { refresh: true, test: false, attachFor: [part] },
      templates,
    );
    const today = formatAppIsoDate(new Date());
    return await deliverClaimedMail({
      mailId: row.id,
      companyId: input.companyId,
      mailDate: row.mailDate,
      part,
      recipients: template.recipients,
      mail: loaded.mails[part],
      current: loaded.current,
      skuStatuses: loaded.skuStatuses,
      saveSnapshot: part === "weekly" && daysBetween(row.mailDate, today) < 7,
      source: "resend",
      triggeredBy: input.triggeredBy,
      note: row.mailDate === today ? undefined : `Resent on ${dateLabelOf(today)} with that day's ERP stock.`,
    });
  } catch (error) {
    const reason = `Could not build the mail (ERP stock / data load failed): ${errorText(error)}`;
    console.error(`[stock-health-mail] ${part} resend failed (mail ${row.id}):`, error);
    await markMailFailed(row.id, { ...attempt, error: reason }).catch((e) =>
      console.error(`[stock-health-mail] marking ${part} resend failed (mail ${row.id}):`, e),
    );
    return { ok: false, error: reason };
  }
}

/** Where each mail's Excel files can be downloaded instead, for the fallback note. */
const ATTACHMENT_SOURCES: Record<StockHealthMailPart, string> = {
  weekly: "Stock Health → Weekly Summary → Download breakdown",
  rop: "Stock Health → ROP Status → Download breakdown, and Shop Stock Status → Export (SHOP + ONLINE)",
};

/**
 * Scheduled sends only: when the mail with its Excel files is rejected (e.g. too large), send it
 * once more without them and with a note saying where to download them, so the summary still
 * goes out. `attachmentsDropped` is the first send's error when that happened.
 */
async function sendWithAttachmentFallback(
  recipients: MailRecipients,
  mail: BuiltMail,
  part: StockHealthMailPart,
): Promise<{ send: { success: boolean; message?: string }; attachmentsDropped: string | null }> {
  const base = { toEmails: recipients.to, ccEmails: recipients.cc };
  const first = await sendStockHealthSummaryEmail({ ...base, ...mail });
  if (first.success || mail.attachments.length === 0) return { send: first, attachmentsDropped: null };

  const reason = first.message ?? "Send failed";
  console.warn(`[stock-health-mail] ${part} mail rejected with attachments (${reason}) — retrying without them.`);
  const note = `The Excel attachments could not be included in this mail. Please download them from ${ATTACHMENT_SOURCES[part]}.`;
  const retry = await sendStockHealthSummaryEmail({
    ...base,
    subject: mail.subject,
    html: `<p style="color:#9a3412;font-size:13px;margin:0 0 12px;">${note}</p>${mail.html}`,
    plain: `${note}\n\n${mail.plain}`,
    attachments: [],
  });
  return {
    send: retry.success ? retry : { success: false, message: `${reason}; retry without attachments: ${retry.message ?? "failed"}` },
    attachmentsDropped: retry.success ? reason : null,
  };
}

/** Cron: one mail for every company with an ERP. */
export async function sendScheduledStockHealthMailForAllCompanies(
  part: StockHealthMailPart,
): Promise<StockHealthSummaryMailResult[]> {
  const mailDate = formatAppIsoDate(new Date());
  const companies = await prisma.company.findMany({
    where: { erpnextInstances: { some: {} } },
    select: { id: true },
  });
  const results: StockHealthSummaryMailResult[] = [];
  for (const company of companies) {
    try {
      results.push(await sendScheduledStockHealthMail(company.id, part, mailDate));
    } catch (error) {
      console.error(`[stock-health-mail] ${part} mail failed for company ${company.id}:`, error);
      results.push({
        companyId: company.id,
        part,
        mailDate,
        status: "failed",
        recipientCount: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

/**
 * Test mails on demand: today's figures (the screen's cached ERP data), compared against the
 * last saved snapshot. Save no snapshot and do not count as the scheduled send. `preview` returns
 * one mail's HTML without sending.
 */
export async function sendTestStockHealthSummaryMail(
  companyId: string,
  /** Who gets the test mails: these addresses, or "template" = each mail's template To + CC. */
  recipients: MailRecipients | "template",
  options: { parts?: readonly StockHealthMailPart[]; preview?: StockHealthMailPart } = {},
): Promise<StockHealthSummaryMailResult[]> {
  const mailDate = formatAppIsoDate(new Date());
  const templates = await loadBothTemplates(companyId);
  // Preview shows the HTML only; test sends carry the same attachments as the real mails.
  const attachFor = options.preview ? [] : (options.parts ?? STOCK_HEALTH_MAIL_PARTS);
  const { mails } = await loadMailData(
    companyId,
    mailDate,
    { refresh: false, test: true, attachFor },
    templates,
  );
  const recipientsFor = (part: StockHealthMailPart) =>
    recipients === "template" ? templates[part].recipients : recipients;

  if (options.preview) {
    const mail = mails[options.preview];
    return [
      { companyId, mailDate, recipientCount: 0, part: options.preview, status: "preview", subject: mail.subject, html: mail.html },
    ];
  }

  const results: StockHealthSummaryMailResult[] = [];
  for (const part of options.parts ?? STOCK_HEALTH_MAIL_PARTS) {
    const mail = mails[part];
    const { to, cc } = recipientsFor(part);
    const base = { companyId, mailDate, part, recipientCount: to.length + cc.length, subject: mail.subject };
    if (to.length === 0) {
      results.push({ ...base, status: "skipped_no_recipients" });
      continue;
    }
    const send = await sendStockHealthSummaryEmail({ toEmails: to, ccEmails: cc, ...mail });
    results.push(send.success ? { ...base, status: "sent" } : { ...base, status: "failed", error: send.message });
  }
  return results;
}
