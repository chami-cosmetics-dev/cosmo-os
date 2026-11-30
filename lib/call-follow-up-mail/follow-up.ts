import "server-only";

import type { Prisma } from "@prisma/client";

import {
  buildCallFollowUpOverview,
  buildCallFollowUpSummary,
  callFollowUpExcelFileName,
  callWindowFor,
  emptyCountRow,
  formatPurchaseMonthLabel,
  isCallFollowUpFollowUpDue,
  isValidMonth,
  overviewRowsByKey,
  sumCountRows,
  type CallFollowUpCountRow,
  type CallFollowUpPhoneRow,
} from "@/lib/call-follow-up-mail/calc";
import {
  CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY,
  CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_FIXED_GREETING,
  CALL_FOLLOW_UP_FIXED_KEY,
  CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY,
  CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_LABEL,
  CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_SUMMARY_GROUP,
  CALL_FOLLOW_UP_SUMMARY_KEY,
  CALL_FOLLOW_UP_SUMMARY_ROW_ERROR_NUMBER,
  CALL_FOLLOW_UP_SUMMARY_ROW_NOT_ALLOCATED,
} from "@/lib/call-follow-up-mail/constants";
import { notifyCallFollowUpMailFailed } from "@/lib/call-follow-up-mail/failures";
import {
  buildCallFollowUpComparisonOverviewHtml,
  buildCallFollowUpComparisonOverviewSections,
  buildCallFollowUpComparisonTableHtml,
  htmlToPlainText,
  type CallFollowUpComparisonRow,
} from "@/lib/call-follow-up-mail/mail-html";
import {
  blockCallFollowUpLogResend,
  logCallFollowUpResendFailure,
  getCallFollowUpRun,
  parseCallFollowUpRunSnapshot,
  type CallFollowUpRunRow,
  type CallFollowUpRunSnapshot,
} from "@/lib/call-follow-up-mail/runs";
import {
  callFollowUpCardRecipients,
  callFollowUpResendBlockedMessage,
  colomboTimeHm,
  getCallFollowUpMailConfig,
  loadCallFollowUpMerchants,
  loadCallFollowUpRows,
} from "@/lib/call-follow-up-mail/send";
import { buildCallFollowUpWorkbook } from "@/lib/call-follow-up-mail/workbook";
import { parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Same retry limit as the first mails. */
const MAX_FAILED_ATTEMPTS = 3;
/** Longer than the cron route's maxDuration (800s). */
const RUN_LOCK_MS = 15 * 60 * 1000;

type SnapshotRecipient = CallFollowUpRunSnapshot["recipients"][number];

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

async function loadFollowUpTemplates(companyId: string) {
  const defaults = [
    CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE,
    CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE,
    CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE,
  ];
  const [stored, company] = await Promise.all([
    prisma.emailTemplate.findMany({
      where: { companyId, key: { in: defaults.map((t) => t.key) } },
      select: { key: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const pick = (d: { key: string; subject: string; bodyHtml: string }) => {
    const row = stored.find((t) => t.key === d.key);
    const to = parseEmailAddressList(row?.recipients ?? "");
    return {
      subject: row?.subject?.trim() ? row.subject : d.subject,
      bodyHtml: row?.bodyHtml?.trim() ? row.bodyHtml : d.bodyHtml,
      // Used by the summary follow-up only; merchant / fixed follow-ups use the run's recipients.
      to,
      cc: parseEmailAddressList(row?.ccRecipients ?? "").filter((email) => !to.includes(email)),
    };
  };
  return {
    merchant: pick(CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE),
    fixed: pick(CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE),
    summary: pick(CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE),
    companyName: company?.name ?? "",
  };
}

// ---------------------------------------------------------------------------
// Today's numbers (same calculation as the first mails and the summary)
// ---------------------------------------------------------------------------

type FollowUpData = {
  companyName: string;
  templates: Awaited<ReturnType<typeof loadFollowUpTemplates>>;
  snapshot: CallFollowUpRunSnapshot;
  purchaseMonth: string;
  firstDate: string;
  followUpDate: string;
  rowsByMerchant: Map<string, CallFollowUpPhoneRow[]>;
  /** Today's counts by key (merchant keys + the two NOT ALLOCATED keys). */
  nowRows: Record<string, CallFollowUpCountRow>;
};

async function loadFollowUpData(input: {
  companyId: string;
  snapshot: CallFollowUpRunSnapshot;
  purchaseMonth: string;
  firstDate: string;
  followUpDate: string;
}): Promise<FollowUpData> {
  const merchants = input.snapshot.recipients.filter((r) => r.group !== "fixed");
  const [{ aliasToRoster }, templates] = await Promise.all([
    loadCallFollowUpMerchants(input.companyId),
    loadFollowUpTemplates(input.companyId),
  ]);
  // Same merchants as the first mail: anything not one of them goes to the fixed-email bucket.
  const rowsByMerchant = await loadCallFollowUpRows({
    companyId: input.companyId,
    purchaseMonth: input.purchaseMonth,
    todayYmd: input.followUpDate,
    merchantKeys: new Set(merchants.map((m) => m.key)),
    aliasToRoster,
  });
  const overview = buildCallFollowUpOverview({
    merchants: merchants.map((m) => ({
      key: m.key,
      name: m.name,
      group: m.group === "shop" ? "shop" : "online",
      rows: rowsByMerchant.get(m.key) ?? [],
    })),
    fixedRows: rowsByMerchant.get(CALL_FOLLOW_UP_FIXED_KEY) ?? [],
  });
  return {
    companyName: templates.companyName,
    templates,
    snapshot: input.snapshot,
    purchaseMonth: input.purchaseMonth,
    firstDate: input.firstDate,
    followUpDate: input.followUpDate,
    rowsByMerchant,
    nowRows: overviewRowsByKey(overview),
  };
}

const FIXED_KEYS = [CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY, CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY];

function countsFor(rows: Record<string, CallFollowUpCountRow>, recipient: { key: string; group: string }) {
  return recipient.group === "fixed" ? sumCountRows(FIXED_KEYS.map((k) => rows[k])) : (rows[recipient.key] ?? emptyCountRow());
}

// ---------------------------------------------------------------------------
// Mails
// ---------------------------------------------------------------------------

type BuiltFollowUpMail = {
  subject: string;
  html: string;
  plain: string;
  first: CallFollowUpCountRow;
  now: CallFollowUpCountRow;
  followUpCount: number;
  /** Excel: fixed-email follow-up only. */
  attachment: { fileName: string; contentType: string; contentBase64: string } | null;
};

function followUpPlaceholders(data: FollowUpData, recipient: SnapshotRecipient, first: CallFollowUpCountRow, now: CallFollowUpCountRow, followUpCount: number) {
  const window = callWindowFor(data.purchaseMonth, data.followUpDate);
  return {
    companyName: data.companyName,
    merchantName: recipient.name,
    greetingName: recipient.group === "fixed" ? CALL_FOLLOW_UP_FIXED_GREETING : recipient.name,
    purchaseMonth: data.purchaseMonth,
    purchaseMonthLabel: formatPurchaseMonthLabel(data.purchaseMonth),
    firstMailDate: data.firstDate,
    followUpDate: data.followUpDate,
    callWindowFrom: window.fromYmd,
    callWindowTo: window.toYmd,
    firstGrandTotal: first.grandTotal,
    followUpGrandTotal: now.grandTotal,
    followUpCount,
    comparisonTableHtml: buildCallFollowUpComparisonTableHtml({
      first,
      now,
      firstDate: data.firstDate,
      followUpDate: data.followUpDate,
    }),
  };
}

/**
 * Merchant follow-up: "Count" table only. Fixed-email follow-up: the same table + an Excel of the
 * numbers still N/A / Not Responding / Busy.
 */
async function buildFollowUpMail(data: FollowUpData, recipient: SnapshotRecipient): Promise<BuiltFollowUpMail> {
  const first = countsFor(data.snapshot.rows, recipient);
  const now = countsFor(data.nowRows, recipient);
  const rows =
    data.rowsByMerchant.get(recipient.group === "fixed" ? CALL_FOLLOW_UP_FIXED_KEY : recipient.key) ?? [];
  const excelRows = buildCallFollowUpSummary(rows).followUpRows;
  const buffer = recipient.group === "fixed" ? await buildCallFollowUpWorkbook(excelRows, "status") : null;
  const template = recipient.group === "fixed" ? data.templates.fixed : data.templates.merchant;
  const placeholders = followUpPlaceholders(data, recipient, first, now, excelRows.length);
  const subject = renderEmailTemplatePlaceholders(template.subject, placeholders);
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  return {
    subject,
    html,
    plain: htmlToPlainText(html) || subject,
    first,
    now,
    followUpCount: excelRows.length,
    attachment: buffer
      ? {
          fileName: callFollowUpExcelFileName(recipient.name, data.followUpDate),
          contentType: XLSX_CONTENT_TYPE,
          contentBase64: buffer.toString("base64"),
        }
      : null,
  };
}

/** Follow-up only when the first mail had customers and there still are some today. */
function hasFollowUpCustomers(data: FollowUpData, recipient: SnapshotRecipient): boolean {
  return countsFor(data.snapshot.rows, recipient).grandTotal > 0 && countsFor(data.nowRows, recipient).grandTotal > 0;
}

function summaryPlaceholders(data: FollowUpData) {
  const window = callWindowFor(data.purchaseMonth, data.followUpDate);
  const row = (key: string, name: string): CallFollowUpComparisonRow => ({
    name,
    first: data.snapshot.rows[key],
    now: data.nowRows[key],
  });
  const tables = {
    online: data.snapshot.recipients.filter((r) => r.group === "online").map((r) => row(r.key, r.name)),
    shop: data.snapshot.recipients.filter((r) => r.group === "shop").map((r) => row(r.key, r.name)),
    notAllocated: [
      row(CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY, CALL_FOLLOW_UP_SUMMARY_ROW_ERROR_NUMBER),
      row(CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY, CALL_FOLLOW_UP_SUMMARY_ROW_NOT_ALLOCATED),
    ],
  };
  // Heading + table each; ONLINE / SHOP without customers on either date are left out ("").
  const sections = buildCallFollowUpComparisonOverviewSections(tables, data.firstDate, data.followUpDate);
  return {
    companyName: data.companyName,
    purchaseMonth: data.purchaseMonth,
    purchaseMonthLabel: formatPurchaseMonthLabel(data.purchaseMonth),
    firstMailDate: data.firstDate,
    followUpDate: data.followUpDate,
    callWindowFrom: window.fromYmd,
    callWindowTo: window.toYmd,
    onlineTableHtml: sections.online,
    shopTableHtml: sections.shop,
    notAllocatedTableHtml: sections.notAllocated,
    summaryTablesHtml: buildCallFollowUpComparisonOverviewHtml(tables, data.firstDate, data.followUpDate),
  };
}

function buildSummaryFollowUpMail(data: FollowUpData) {
  const placeholders = summaryPlaceholders(data);
  const template = data.templates.summary;
  const subject = renderEmailTemplatePlaceholders(template.subject, placeholders);
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  return { subject, html, plain: htmlToPlainText(html) || subject, to: template.to, cc: template.cc };
}

// ---------------------------------------------------------------------------
// Send + log
// ---------------------------------------------------------------------------

async function sendAndLogFollowUpMail(input: {
  companyId: string;
  runId: string;
  data: FollowUpData;
  recipient: SnapshotRecipient;
  to: string[];
  cc: string[];
  source: "cron" | "resend";
}): Promise<{ ok: boolean; error?: string; logId: string }> {
  const mail = await buildFollowUpMail(input.data, input.recipient);
  const cc = input.cc.filter((email) => !input.to.includes(email));
  const sendResult = await sendStockHealthSummaryEmail({
    toEmails: input.to,
    ccEmails: cc,
    subject: mail.subject,
    html: mail.html,
    plain: mail.plain,
    attachments: mail.attachment ? [mail.attachment] : [],
  });
  const error = sendResult.success ? undefined : (sendResult.message ?? "Email send failed").slice(0, 1000);
  const log = await prisma.callFollowUpMailSendLog.create({
    select: { id: true },
    data: {
      companyId: input.companyId,
      sendingDate: input.data.followUpDate,
      purchaseMonth: input.data.purchaseMonth,
      merchantKey: input.recipient.key,
      merchantLabel: input.recipient.name,
      merchantGroup: input.recipient.group,
      status: sendResult.success ? "sent" : "failed",
      source: input.source,
      toEmail: input.to.join(", ").slice(0, 1000) || null,
      ccEmails: cc as Prisma.InputJsonValue,
      subject: mail.subject.slice(0, 500),
      summaryJson: {
        grandTotal: mail.now.grandTotal,
        followUpCount: mail.followUpCount,
        firstGrandTotal: mail.first.grandTotal,
        firstMailDate: input.data.firstDate,
        attachment: mail.attachment?.fileName ?? null,
      } as Prisma.InputJsonValue,
      errorSummary: error ?? null,
      runId: input.runId,
      mailKind: "followup",
    },
  });
  return { ok: sendResult.success, error, logId: log.id };
}

async function sendAndLogSummaryFollowUpMail(input: {
  companyId: string;
  runId: string;
  data: FollowUpData;
  source: "cron" | "resend";
}): Promise<{ ok: boolean; error?: string; logId: string }> {
  const mail = buildSummaryFollowUpMail(input.data);
  let ok = false;
  let error: string | undefined;
  if (mail.to.length === 0) {
    error = "No recipients — set To on Settings → Email Templates → Call Follow-up Summary - Follow-up.";
  } else {
    const sendResult = await sendStockHealthSummaryEmail({
      toEmails: mail.to,
      ccEmails: mail.cc,
      subject: mail.subject,
      html: mail.html,
      plain: mail.plain,
    });
    ok = sendResult.success;
    if (!ok) error = (sendResult.message ?? "Email send failed").slice(0, 1000);
  }
  const log = await prisma.callFollowUpMailSendLog.create({
    select: { id: true },
    data: {
      companyId: input.companyId,
      sendingDate: input.data.followUpDate,
      purchaseMonth: input.data.purchaseMonth,
      merchantKey: CALL_FOLLOW_UP_SUMMARY_KEY,
      merchantLabel: CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_LABEL,
      merchantGroup: CALL_FOLLOW_UP_SUMMARY_GROUP,
      status: ok ? "sent" : "failed",
      source: input.source,
      toEmail: mail.to.join(", ").slice(0, 1000) || null,
      ccEmails: mail.cc as Prisma.InputJsonValue,
      subject: mail.subject.slice(0, 500),
      summaryJson: { firstMailDate: input.data.firstDate } as Prisma.InputJsonValue,
      errorSummary: error ?? null,
      runId: input.runId,
      mailKind: "followup",
    },
  });
  return { ok, error, logId: log.id };
}

// ---------------------------------------------------------------------------
// Scheduled follow-up (cron)
// ---------------------------------------------------------------------------

export type CallFollowUpFollowUpResult = {
  runId: string;
  companyId: string;
  status: "ran" | "skipped_locked" | "error";
  sent: number;
  failed: number;
  done: boolean;
};

/** Every run whose follow-up is due (any company). Called by the Call Follow-up Mail cron. */
export async function runDueCallFollowUpFollowUps(now: Date = new Date()): Promise<CallFollowUpFollowUpResult[]> {
  const todayYmd = formatAppIsoDate(now);
  const timeHm = colomboTimeHm(now);
  const candidates = await prisma.callFollowUpMailRun.findMany({
    where: { followUpEnabled: true, followUpDoneAt: null, firstSentDate: { not: null } },
    select: { id: true, followUpEnabled: true, firstSentDate: true, followUpDays: true, followUpDoneAt: true, sendTime: true },
  });
  const results: CallFollowUpFollowUpResult[] = [];
  for (const candidate of candidates) {
    if (!isCallFollowUpFollowUpDue(candidate, todayYmd, timeHm)) continue;
    try {
      results.push(await runFollowUp(candidate.id, now));
    } catch (error) {
      console.error("Call Follow-up follow-up failed for run", candidate.id, error);
      results.push({ runId: candidate.id, companyId: "", status: "error", sent: 0, failed: 0, done: false });
    }
  }
  return results;
}

async function runFollowUp(runId: string, now: Date): Promise<CallFollowUpFollowUpResult> {
  const lock = await prisma.callFollowUpMailRun.updateMany({
    where: { id: runId, OR: [{ followUpLockedUntil: null }, { followUpLockedUntil: { lt: now } }] },
    data: { followUpLockedUntil: new Date(now.getTime() + RUN_LOCK_MS) },
  });
  if (lock.count === 0) {
    return { runId, companyId: "", status: "skipped_locked", sent: 0, failed: 0, done: false };
  }
  try {
    const run = await getCallFollowUpRun(runId);
    if (!run || !run.firstSentDate) {
      return { runId, companyId: run?.companyId ?? "", status: "ran", sent: 0, failed: 0, done: false };
    }
    return await sendRunFollowUps(run, formatAppIsoDate(now));
  } finally {
    await prisma.callFollowUpMailRun.update({ where: { id: runId }, data: { followUpLockedUntil: null } });
  }
}

async function sendRunFollowUps(run: CallFollowUpRunRow, todayYmd: string): Promise<CallFollowUpFollowUpResult> {
  const result: CallFollowUpFollowUpResult = {
    runId: run.id,
    companyId: run.companyId,
    status: "ran",
    sent: 0,
    failed: 0,
    done: false,
  };
  const logs = await prisma.callFollowUpMailSendLog.findMany({
    where: { runId: run.id, mailKind: "followup" },
    select: { merchantKey: true, status: true, source: true },
  });
  // Any source: a successful Resend also counts as sent (no duplicate).
  const alreadySent = new Set(logs.filter((l) => l.status === "sent").map((l) => l.merchantKey));
  const failedCount = new Map<string, number>();
  for (const log of logs) {
    if (log.status === "failed" && log.source === "cron") {
      failedCount.set(log.merchantKey, (failedCount.get(log.merchantKey) ?? 0) + 1);
    }
  }

  const snapshot = parseCallFollowUpRunSnapshot(run.snapshotJson);
  const data = await loadFollowUpData({
    companyId: run.companyId,
    snapshot,
    purchaseMonth: run.purchaseMonth,
    // Everyone is compared with the run's date, so it is fair for the whole group.
    firstDate: run.firstSentDate!,
    followUpDate: todayYmd,
  });

  let pending = false;
  // Same merchants and recipients as the first mail (saved with the run). No email then → no follow-up.
  for (const recipient of snapshot.recipients) {
    if (recipient.to.length === 0) continue;
    // No customers in the first mail or none left today: no follow-up, no log row, not a failure.
    if (!hasFollowUpCustomers(data, recipient)) continue;
    if (alreadySent.has(recipient.key)) continue;
    const failures = failedCount.get(recipient.key) ?? 0;
    if (failures >= MAX_FAILED_ATTEMPTS) continue;
    const sent = await sendAndLogFollowUpMail({
      companyId: run.companyId,
      runId: run.id,
      data,
      recipient,
      to: recipient.to,
      cc: recipient.cc,
      source: "cron",
    });
    if (sent.ok) result.sent += 1;
    else {
      result.failed += 1;
      if (failures + 1 < MAX_FAILED_ATTEMPTS) pending = true;
      if (failures === 0) {
        await notifyCallFollowUpMailFailed({
          companyId: run.companyId,
          logId: sent.logId,
          merchantName: `Follow-up: ${recipient.name}`,
          purchaseMonth: run.purchaseMonth,
          sendingDate: todayYmd,
          error: sent.error ?? null,
        }).catch((err) => console.error("Call Follow-up follow-up failure notification failed:", err));
      }
    }
  }

  // Summary follow-up after the merchant follow-ups; its own retries. No To → logged once.
  const summaryFailures = failedCount.get(CALL_FOLLOW_UP_SUMMARY_KEY) ?? 0;
  const summaryTo = data.templates.summary.to;
  if (
    !alreadySent.has(CALL_FOLLOW_UP_SUMMARY_KEY) &&
    summaryFailures < MAX_FAILED_ATTEMPTS &&
    !(summaryTo.length === 0 && summaryFailures > 0)
  ) {
    const sent = await sendAndLogSummaryFollowUpMail({
      companyId: run.companyId,
      runId: run.id,
      data,
      source: "cron",
    });
    if (sent.ok) result.sent += 1;
    else {
      result.failed += 1;
      if (summaryTo.length > 0 && summaryFailures + 1 < MAX_FAILED_ATTEMPTS) pending = true;
      if (summaryFailures === 0) {
        await notifyCallFollowUpMailFailed({
          companyId: run.companyId,
          logId: sent.logId,
          merchantName: CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_LABEL,
          purchaseMonth: run.purchaseMonth,
          sendingDate: todayYmd,
          error: sent.error ?? null,
        }).catch((err) => console.error("Call Follow-up summary follow-up notification failed:", err));
      }
    }
  }

  if (!pending) {
    await prisma.callFollowUpMailRun.update({ where: { id: run.id }, data: { followUpDoneAt: new Date() } });
    result.done = true;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Resend (log tab): saved first-mail counts vs today, current card / template To / CC
// ---------------------------------------------------------------------------

export async function resendCallFollowUpFollowUpFromLog(input: {
  companyId: string;
  logId: string;
  log: { merchantKey: string; merchantLabel: string; purchaseMonth: string; runId: string | null };
}): Promise<{ ok: boolean; error?: string; merchantName?: string }> {
  const { log } = input;
  const run = log.runId ? await getCallFollowUpRun(log.runId) : null;
  if (!run || run.companyId !== input.companyId) return { ok: false, error: "The run of this follow-up was not found." };
  const snapshot = parseCallFollowUpRunSnapshot(run.snapshotJson);
  const todayYmd = formatAppIsoDate(new Date());
  const data = await loadFollowUpData({
    companyId: input.companyId,
    snapshot,
    purchaseMonth: run.purchaseMonth,
    firstDate: run.firstSentDate ?? run.sendingDate,
    followUpDate: todayYmd,
  });

  if (log.merchantKey === CALL_FOLLOW_UP_SUMMARY_KEY) {
    // No To: sendAndLogSummaryFollowUpMail logs it as a failed resend, with the reason.
    const sent = await sendAndLogSummaryFollowUpMail({
      companyId: input.companyId,
      runId: run.id,
      data,
      source: "resend",
    });
    return { ok: sent.ok, error: sent.error, merchantName: CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_LABEL };
  }

  const recipient = snapshot.recipients.find((r) => r.key === log.merchantKey);
  if (!recipient) {
    const error = `${log.merchantLabel} is not in this run.`;
    await logCallFollowUpResendFailure(input.logId, error);
    return { ok: false, error };
  }
  // To / CC from the card as it is now, so a corrected address takes effect.
  const [config, { merchants }] = await Promise.all([
    getCallFollowUpMailConfig(input.companyId),
    loadCallFollowUpMerchants(input.companyId),
  ]);
  const current = callFollowUpCardRecipients(config, merchants).find((r) => r.key === recipient.key);
  if (!current || current.to.length === 0) {
    const error = `${recipient.name} has no email on the Call Follow-up Mail card.`;
    await logCallFollowUpResendFailure(input.logId, error);
    return { ok: false, error };
  }
  if (!hasFollowUpCustomers(data, recipient)) {
    const reason = callFollowUpResendBlockedMessage(recipient.group);
    await blockCallFollowUpLogResend(input.logId, reason);
    return { ok: false, error: reason };
  }
  const sent = await sendAndLogFollowUpMail({
    companyId: input.companyId,
    runId: run.id,
    data,
    recipient,
    to: current.to,
    cc: current.cc,
    source: "resend",
  });
  return { ok: sent.ok, error: sent.error, merchantName: recipient.name };
}

// ---------------------------------------------------------------------------
// Email Templates → "Send test mail"
// ---------------------------------------------------------------------------

/**
 * Real data. Latest run of the company: its saved first-mail counts vs today. No run yet: today's
 * numbers in both columns (card month, else last month).
 */
export async function loadCallFollowUpFollowUpTestPlaceholders(
  companyId: string,
  key: string
): Promise<{
  placeholders: Record<string, string | number>;
  attachments: NonNullable<BuiltFollowUpMail["attachment"]>[];
} | null> {
  const isMerchant = key === CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE.key;
  const isFixed = key === CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE.key;
  const isSummary = key === CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE.key;
  if (!isMerchant && !isFixed && !isSummary) return null;

  const todayYmd = formatAppIsoDate(new Date());
  const latest = await prisma.callFollowUpMailRun.findFirst({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const run = latest ? await getCallFollowUpRun(latest.id) : null;

  let data: FollowUpData;
  if (run) {
    data = await loadFollowUpData({
      companyId,
      snapshot: parseCallFollowUpRunSnapshot(run.snapshotJson),
      purchaseMonth: run.purchaseMonth,
      firstDate: run.firstSentDate ?? run.sendingDate,
      followUpDate: todayYmd,
    });
  } else {
    const config = await getCallFollowUpMailConfig(companyId);
    const { merchants } = await loadCallFollowUpMerchants(companyId);
    const purchaseMonth = isValidMonth(config.purchaseMonth) ? config.purchaseMonth : previousMonth(todayYmd);
    const snapshot: CallFollowUpRunSnapshot = {
      version: 1,
      recipients: callFollowUpCardRecipients(config, merchants),
      rows: {},
      lockedKeys: [],
    };
    data = await loadFollowUpData({ companyId, snapshot, purchaseMonth, firstDate: todayYmd, followUpDate: todayYmd });
    snapshot.rows = data.nowRows;
  }

  if (isSummary) return { placeholders: summaryPlaceholders(data), attachments: [] };
  const recipients = data.snapshot.recipients;
  const withCustomers = (r: SnapshotRecipient) => hasFollowUpCustomers(data, r);
  const recipient = isFixed
    ? recipients.find((r) => r.group === "fixed")
    : (recipients.find((r) => r.group !== "fixed" && r.to.length > 0 && withCustomers(r)) ??
      recipients.find((r) => r.group !== "fixed" && withCustomers(r)) ??
      recipients.find((r) => r.group !== "fixed"));
  if (!recipient) return null;
  const mail = await buildFollowUpMail(data, recipient);
  return {
    placeholders: followUpPlaceholders(data, recipient, mail.first, mail.now, mail.followUpCount),
    attachments: mail.attachment ? [mail.attachment] : [],
  };
}

function previousMonth(todayYmd: string): string {
  const [y, m] = todayYmd.split("-").map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, "0")}`;
}
