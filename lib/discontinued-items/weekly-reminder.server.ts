import "server-only";

import { Prisma } from "@prisma/client";

import { OPEN_CYCLE } from "@/lib/discontinued-items/cycles";
import { clearTestDataIfLive } from "@/lib/discontinued-items/purchasing-approval.server";
import {
  hasWeeklyReminderWork,
  weeklyReminderPlain,
  weeklyReminderPlaceholders,
  WEEKLY_REMINDER_LOG_PART,
  WEEKLY_REMINDER_MAIL_TEMPLATE,
  WEEKLY_REMINDER_SKIPPED_REASON,
  WEEKLY_REMINDER_SKIPPED_STATUS,
  weeklyReminderSkippedMessage,
  type WeeklyReminderCounts,
} from "@/lib/discontinued-items/weekly-reminder";
import {
  claimMailForResend,
  errorText,
  invalidEmailEntries,
  markMailFailed,
  markMailSent,
  recipientProblem,
  recipientsText,
  recordScheduledMailFailure,
  type MailRecipients,
} from "@/lib/email-logs/mail-log-store";
import { parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { formatAppDateTime, formatAppIsoDate } from "@/lib/format-datetime";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";

/** Reminder-state row kept when a Monday had nothing to send (no migration: existing table). */
const SKIPPED_STATE_KEY = "weekly_reminder_skipped";

/** 0 = Sunday … 1 = Monday, for a "YYYY-MM-DD" calendar day. */
function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

/**
 * What is waiting right now, from the saved status of each SKU's latest open cycle (the same
 * rows the Item Drafting bubbles count): Waiting = nothing disabled yet and not on the 4-day
 * hold; Pending = disabled in one ERP only; Shopify Draft = approved, not drafted yet.
 */
export async function loadWeeklyReminderCounts(): Promise<WeeklyReminderCounts> {
  await clearTestDataIfLive();
  const [waiting, pending, pendingErp1Left, pendingErp2Left, shopifyDraft] = await Promise.all([
    prisma.discontinuedItem.count({ where: { ...OPEN_CYCLE, stage: "AWAITING_APPROVAL", onHold: { not: true } } }),
    prisma.discontinuedItem.count({ where: { ...OPEN_CYCLE, stage: "PENDING" } }),
    prisma.discontinuedItem.count({ where: { ...OPEN_CYCLE, stage: "PENDING", erp1DisabledDate: null } }),
    prisma.discontinuedItem.count({ where: { ...OPEN_CYCLE, stage: "PENDING", erp2DisabledDate: null } }),
    prisma.discontinuedItem.count({ where: { ...OPEN_CYCLE, stage: "SHOPIFY_DRAFT", draftClickedDate: null } }),
  ]);
  return { waiting, pending, pendingErp1Left, pendingErp2Left, shopifyDraft };
}

/** Saved Email Template (Settings → Email Templates); blank Subject / Body → the default. */
async function loadTemplate(companyId: string) {
  const [stored, company] = await Promise.all([
    prisma.emailTemplate.findUnique({
      where: { companyId_key: { companyId, key: WEEKLY_REMINDER_MAIL_TEMPLATE.key } },
      select: { name: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const to = parseEmailAddressList(stored?.recipients);
  const cc = parseEmailAddressList(stored?.ccRecipients).filter((email) => !to.includes(email));
  return {
    name: stored?.name || WEEKLY_REMINDER_MAIL_TEMPLATE.name,
    subject: stored?.subject?.trim() ? stored.subject : WEEKLY_REMINDER_MAIL_TEMPLATE.subject,
    bodyHtml: stored?.bodyHtml?.trim() ? stored.bodyHtml : WEEKLY_REMINDER_MAIL_TEMPLATE.bodyHtml,
    recipients: { to, cc } as MailRecipients,
    invalidRecipients: invalidEmailEntries(stored?.recipients, stored?.ccRecipients),
    companyName: company?.name ?? "",
  };
}

function buildMail(
  counts: WeeklyReminderCounts,
  template: Awaited<ReturnType<typeof loadTemplate>>,
  reportDate: string,
  test: boolean,
) {
  const placeholders = weeklyReminderPlaceholders(counts, {
    companyName: template.companyName,
    reportDate,
    generatedAt: formatAppDateTime(new Date()),
  });
  const subject = `${test ? "[TEST] " : ""}${renderEmailTemplatePlaceholders(template.subject, placeholders)}`;
  const body = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  const banner = test
    ? `<p style="margin:0 0 10px;font-size:14px;color:#b91c1c;font-family:Arial,Helvetica,sans-serif;"><strong>TEST MAIL</strong> — not the scheduled send.</p>`
    : "";
  return {
    subject,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">${banner}${body}</div>`,
    plain: `${test ? "TEST MAIL — not the scheduled send.\n\n" : ""}${weeklyReminderPlain(counts)}`,
  };
}

/** A reminder mail went out: the "no pending work" dashboard note is done. */
async function clearSkippedNote(): Promise<void> {
  await prisma.discontinuedItemReminderState
    .deleteMany({ where: { key: SKIPPED_STATE_KEY } })
    .catch((error) => console.error("[discontinued-weekly-reminder] clearing the dashboard note failed:", error));
}

export type WeeklyReminderResult = {
  companyId: string;
  mailDate: string;
  status: "sent" | "failed" | "skipped_no_work" | "skipped_already_sent" | "skipped_wrong_day";
  error?: string;
  purchasing?: number;
  shopifyDraft?: number;
};

const logKey = (companyId: string, mailDate: string) => ({
  companyId_mailDate_part: { companyId, mailDate, part: WEEKLY_REMINDER_LOG_PART },
});

/** Claims this Monday's send (a failed one can be claimed again). Null = someone else has it. */
async function claimSend(companyId: string, mailDate: string, recipients: MailRecipients): Promise<string | null> {
  const data = { status: "sending", recipients: recipientsText(recipients), error: null };
  try {
    const row = await prisma.stockHealthSummaryMail.create({
      data: { companyId, mailDate, part: WEEKLY_REMINDER_LOG_PART, ...data },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
  }
  const { count } = await prisma.stockHealthSummaryMail.updateMany({
    where: { companyId, mailDate, part: WEEKLY_REMINDER_LOG_PART, status: { in: ["failed", WEEKLY_REMINDER_SKIPPED_STATUS] } },
    data,
  });
  if (count === 0) return null;
  return (await prisma.stockHealthSummaryMail.findUnique({ where: logKey(companyId, mailDate), select: { id: true } }))?.id ?? null;
}

/**
 * Monday 10:00 AM (Asia/Colombo) for one company. Both sides empty → no mail and no log row; the
 * day is remembered so the dashboard can say so. Otherwise one mail per Monday to the Email
 * Template's To / CC; every outcome (no recipients, send error) is logged with Resend.
 */
export async function sendScheduledWeeklyReminder(
  companyId: string,
  today = formatAppIsoDate(new Date()),
): Promise<WeeklyReminderResult> {
  const base = { companyId, mailDate: today };
  if (weekdayOf(today) !== 1) return { ...base, status: "skipped_wrong_day" };

  const existing = await prisma.stockHealthSummaryMail.findUnique({ where: logKey(companyId, today), select: { status: true } });
  if (existing && existing.status !== "failed" && existing.status !== WEEKLY_REMINDER_SKIPPED_STATUS) {
    return { ...base, status: "skipped_already_sent" };
  }

  const counts = await loadWeeklyReminderCounts();
  if (!hasWeeklyReminderWork(counts)) {
    const skipped = { status: WEEKLY_REMINDER_SKIPPED_STATUS, recipients: "", error: WEEKLY_REMINDER_SKIPPED_REASON };
    // Logged (Email Logs → Stock Mails) so it can be checked later whether the mail went or not.
    await prisma.stockHealthSummaryMail.upsert({
      where: logKey(companyId, today),
      create: { companyId, mailDate: today, part: WEEKLY_REMINDER_LOG_PART, ...skipped },
      update: skipped,
    });
    // The dashboard note stays until the next reminder mail is sent.
    await prisma.discontinuedItemReminderState.upsert({
      where: { key: SKIPPED_STATE_KEY },
      create: { key: SKIPPED_STATE_KEY, lastSentAt: new Date(), lastCount: 0 },
      update: { lastSentAt: new Date(), lastCount: 0 },
    });
    console.log(`[discontinued-weekly-reminder] nothing pending for ${today} (company ${companyId}) — mail not sent.`);
    return { ...base, status: "skipped_no_work" };
  }
  const template = await loadTemplate(companyId);
  const attempt = { source: "cron" as const, recipients: recipientsText(template.recipients), triggeredBy: null };
  const problem = recipientProblem({ templateName: template.name, to: template.recipients.to, invalid: template.invalidRecipients });
  const result = (status: WeeklyReminderResult["status"], error?: string): WeeklyReminderResult => ({
    ...base,
    status,
    error,
    purchasing: counts.waiting + counts.pending,
    shopifyDraft: counts.shopifyDraft,
  });
  if (problem) {
    await recordScheduledMailFailure(companyId, today, WEEKLY_REMINDER_LOG_PART, { ...attempt, error: problem });
    return result("failed", problem);
  }

  const mailId = await claimSend(companyId, today, template.recipients);
  if (!mailId) return result("skipped_already_sent");
  const mail = buildMail(counts, template, today, false);
  const send = await sendStockHealthSummaryEmail({ toEmails: template.recipients.to, ccEmails: template.recipients.cc, ...mail });
  if (!send.success) {
    const error = send.message || "Send failed";
    await markMailFailed(mailId, { ...attempt, error });
    return result("failed", error);
  }
  await markMailSent(mailId, { ...attempt, error: null });
  await clearSkippedNote();
  return result("sent");
}

export async function sendScheduledWeeklyReminderForAllCompanies(today = formatAppIsoDate(new Date())): Promise<WeeklyReminderResult[]> {
  const companies = await prisma.company.findMany({ select: { id: true } });
  const results: WeeklyReminderResult[] = [];
  for (const company of companies) {
    try {
      results.push(await sendScheduledWeeklyReminder(company.id, today));
    } catch (error) {
      console.error(`[discontinued-weekly-reminder] failed for company ${company.id}:`, error);
      results.push({ companyId: company.id, mailDate: today, status: "failed", error: errorText(error) });
    }
  }
  return results;
}

/** Email Logs → Stock Mails → Resend: rebuilds with today's counts, to the template's current To / CC. */
export async function resendWeeklyReminderMail(input: {
  companyId: string;
  mailId: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimMailForResend(input);
  if (!claim.ok) return claim;
  const { row } = claim;
  const template = await loadTemplate(input.companyId);
  const attempt = { source: "resend" as const, recipients: recipientsText(template.recipients), triggeredBy: input.triggeredBy };
  const problem = recipientProblem({ templateName: template.name, to: template.recipients.to, invalid: template.invalidRecipients });
  if (problem) {
    await markMailFailed(row.id, { ...attempt, error: problem });
    return { ok: false, error: problem };
  }
  try {
    const counts = await loadWeeklyReminderCounts();
    const mail = buildMail(counts, template, row.mailDate, false);
    const send = await sendStockHealthSummaryEmail({ toEmails: template.recipients.to, ccEmails: template.recipients.cc, ...mail });
    if (!send.success) {
      const error = send.message || "Send failed";
      await markMailFailed(row.id, { ...attempt, error });
      return { ok: false, error };
    }
    await markMailSent(row.id, { ...attempt, error: null });
    await clearSkippedNote();
    return { ok: true };
  } catch (error) {
    const reason = `Could not build the mail: ${errorText(error)}`;
    await markMailFailed(row.id, { ...attempt, error: reason }).catch(() => {});
    return { ok: false, error: reason };
  }
}

/** Settings → Email Templates "Send test mail": today's real counts fill the template. */
export async function loadWeeklyReminderTestPlaceholders(
  companyId: string,
  key: string,
): Promise<Record<string, string> | null> {
  if (key !== WEEKLY_REMINDER_MAIL_TEMPLATE.key) return null;
  const [counts, company] = await Promise.all([
    loadWeeklyReminderCounts(),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  return weeklyReminderPlaceholders(counts, {
    companyName: company?.name ?? "",
    reportDate: formatAppIsoDate(new Date()),
    generatedAt: formatAppDateTime(new Date()),
  });
}

/**
 * The yellow note for managers: the latest Monday found both sides empty and no reminder mail has
 * gone out since. It stays until the next reminder mail is sent (a later empty Monday replaces its date).
 */
export async function loadWeeklyReminderBanner(): Promise<{ show: boolean; message: string }> {
  const state = await prisma.discontinuedItemReminderState.findUnique({ where: { key: SKIPPED_STATE_KEY } });
  if (!state) return { show: false, message: "" };
  return { show: true, message: weeklyReminderSkippedMessage(formatAppIsoDate(state.lastSentAt)) };
}
