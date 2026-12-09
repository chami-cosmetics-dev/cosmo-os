import "server-only";

import type { Prisma } from "@prisma/client";

import {
  ACTIVE_AGAIN_SETTING_KEY,
  activeAgainPlaceholders,
  activeAgainReason,
  NOT_DRAFTED,
  isWeeklyRunDue,
  parseActiveAgainSchedule,
  weeklySlot,
  type ActiveAgainMailRow,
  type ActiveAgainSchedule,
} from "@/lib/discontinued-items/active-again";
import { ACTIVE_AGAIN_MAIL_TEMPLATE } from "@/lib/discontinued-items/active-again-mail-template";
import { LATEST_CYCLE } from "@/lib/discontinued-items/cycles";
import { EXCLUDED_SKU_CLOSED_BY } from "@/lib/discontinued-items/excluded-close";
import {
  clearActiveAgainMailFailed,
  notifyActiveAgainMailFailed,
} from "@/lib/discontinued-items/notifications";
import { clearTestDataIfLive } from "@/lib/discontinued-items/purchasing-approval.server";
import {
  shopifyStoreHandle,
  syncedProductsBySku,
} from "@/lib/discontinued-items/verification.server";
import {
  claimMailForResend,
  errorText,
  invalidEmailEntries,
  MAIL_STUCK_MS,
  markMailFailed,
  markMailSent,
  recipientProblem,
  recipientsText,
  type AttemptInput,
} from "@/lib/email-logs/mail-log-store";
import { parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { formatAppDateTime, formatAppIsoDate, formatAppIsoDateTime } from "@/lib/format-datetime";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";
import { skuKey } from "@/lib/stock-health/calc";
import { getLiveStockHealthData } from "@/lib/stock-health/weekly-summary";

type StoredSetting = ActiveAgainSchedule & {
  lastRunWeek: string | null;
  /**
   * Lines closed "enabled again in ERP" taken into the weekly mail at its weekly run (kept until
   * mailed, so a failed send retries the same batch; lines closed later wait for the next week).
   */
  erpBatch?: string[];
};

export async function getActiveAgainSetting(): Promise<StoredSetting & { updatedBy: string | null; updatedAt: string | null }> {
  const row = await prisma.discontinuedItemSetting.findUnique({ where: { key: ACTIVE_AGAIN_SETTING_KEY } });
  const value = (row?.value ?? {}) as { lastRunWeek?: unknown; erpBatch?: unknown };
  return {
    ...parseActiveAgainSchedule(row?.value),
    lastRunWeek: typeof value.lastRunWeek === "string" ? value.lastRunWeek : null,
    erpBatch: Array.isArray(value.erpBatch) ? value.erpBatch.filter((id): id is string => typeof id === "string") : [],
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

async function writeSetting(value: StoredSetting, updatedBy?: string) {
  const json = value as unknown as Prisma.InputJsonValue;
  await prisma.discontinuedItemSetting.upsert({
    where: { key: ACTIVE_AGAIN_SETTING_KEY },
    create: { key: ACTIVE_AGAIN_SETTING_KEY, value: json, updatedBy: updatedBy ?? null },
    update: { value: json, ...(updatedBy ? { updatedBy } : {}) },
  });
}

/** Saves the day / time (the week's run marker is kept, so a change never runs a week twice). */
export async function saveActiveAgainSchedule(schedule: ActiveAgainSchedule, updatedBy: string) {
  const current = await getActiveAgainSetting();
  await writeSetting(
    { ...parseActiveAgainSchedule(schedule), lastRunWeek: current.lastRunWeek, erpBatch: current.erpBatch },
    updatedBy,
  );
  return getActiveAgainSetting();
}

/** The company whose Email Template / ERP data is used: the one owning the Shopify store location. */
export async function mailCompanyId(): Promise<string | null> {
  const store = await shopifyStoreHandle();
  if (store) {
    const location = await prisma.companyLocation.findFirst({
      where: { shopifyAdminStoreHandle: { contains: store, mode: "insensitive" } },
      select: { companyId: true },
    });
    if (location) return location.companyId;
  }
  const company = await prisma.company.findFirst({
    where: { erpnextInstances: { some: {} } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return company?.id ?? null;
}

/**
 * READ-ONLY detection: done items (drafted + verified pass, incl. already drafted in Shopify)
 * whose synced Shopify product status (matched by SKU) is Active again → made_active_again = yes,
 * active_date = now. Items already flagged are never checked again. Throws when no Shopify store
 * is set (nothing is flagged; the run is retried).
 */
export async function detectActiveAgain(now: Date = new Date()): Promise<number> {
  const items = await prisma.discontinuedItem.findMany({
    // Only each SKU's latest cycle: an older cycle is history and never re-flagged.
    where: { ...LATEST_CYCLE, stage: "DONE", verification: "PASS", madeActiveAgain: false },
    select: { id: true, sku: true },
  });
  if (items.length === 0) return 0;
  const store = await shopifyStoreHandle();
  if (!store) throw new Error("No Shopify store is set on the company locations.");
  const products = await syncedProductsBySku(
    store,
    items.map((i) => i.sku),
  );

  const activeIds = items
    .filter((item) => products.get(skuKey(item.sku))?.status === "ACTIVE")
    .map((item) => item.id);
  if (activeIds.length === 0) return 0;
  const flagged = await prisma.discontinuedItem.updateMany({
    where: { id: { in: activeIds }, madeActiveAgain: false },
    data: { madeActiveAgain: true, activeDate: now },
  });
  return flagged.count;
}

async function loadTemplate(companyId: string) {
  const [stored, company] = await Promise.all([
    prisma.emailTemplate.findUnique({
      where: { companyId_key: { companyId, key: ACTIVE_AGAIN_MAIL_TEMPLATE.key } },
      select: { name: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const to = parseEmailAddressList(stored?.recipients);
  const cc = parseEmailAddressList(stored?.ccRecipients).filter((email) => !to.includes(email));
  return {
    name: stored?.name || ACTIVE_AGAIN_MAIL_TEMPLATE.name,
    invalidRecipients: invalidEmailEntries(stored?.recipients, stored?.ccRecipients),
    subject: stored?.subject || ACTIVE_AGAIN_MAIL_TEMPLATE.subject,
    bodyHtml: stored?.bodyHtml || ACTIVE_AGAIN_MAIL_TEMPLATE.bodyHtml,
    to,
    cc,
    companyName: company?.name ?? "",
  };
}

/** Mail rows: saved figures + the current ERP Product Priority (from the live item list). */
async function mailRows(companyId: string, ids: string[]): Promise<ActiveAgainMailRow[]> {
  const [items, live] = await Promise.all([
    prisma.discontinuedItem.findMany({ where: { id: { in: ids } }, orderBy: { sku: "asc" } }),
    getLiveStockHealthData(companyId),
  ]);
  const priorityBySku = new Map(live.items.map((i) => [skuKey(i.sku), i.priority]));
  const ymd = (d: Date | null) => (d ? formatAppIsoDate(d) : null);
  return items.map((item) => {
    const enabled = [item.erp1EnabledAgainDate, item.erp2EnabledAgainDate].filter((d): d is Date => d != null);
    const firstEnabled = enabled.length ? new Date(Math.min(...enabled.map((d) => d.getTime()))) : null;
    return {
    sku: item.sku,
    itemName: item.productTitle,
    maxSale: item.maxSaleQty,
    impressions: item.impressions,
    clicks: item.clicks,
    ctr: item.ctr != null ? Number(item.ctr) : null,
    avgPosition: item.avgPosition != null ? Number(item.avgPosition) : null,
    reason: item.disableReason,
    // Enabled again in an ERP before any Draft: "Not drafted" (Reason for draft = disable remark).
    draftedDate: item.draftClickedDate ? formatAppIsoDate(item.draftClickedDate) : NOT_DRAFTED,
    currentPriority: priorityBySku.has(skuKey(item.sku)) ? (priorityBySku.get(skuKey(item.sku)) ?? "Blank") : null,
    activeReason: activeAgainReason(item),
    erpEnabledAgainDate: ymd(firstEnabled),
    stockArrivedDate: ymd(item.stockArrivedDate),
    stockArrivedQty: item.stockArrivedQty != null ? Number(item.stockArrivedQty) : null,
    };
  });
}

/** Not on the Excluded SKUs rule (a nullable column: NULL counts as "not excluded"). */
const NOT_EXCLUDED_CLOSED: Prisma.DiscontinuedItemWhereInput = {
  OR: [{ draftClickedBy: null }, { draftClickedBy: { not: EXCLUDED_SKU_CLOSED_BY } }],
};

/**
 * Events not mailed yet: drafted items made active again in Shopify, and lines closed by the
 * nightly ERP check (enabled again in an ERP, any type; not only the latest cycle, since the
 * same night can start the SKU's next cycle). Each event is marked separately once mailed.
 */
const PENDING_SHOPIFY: Prisma.DiscontinuedItemWhereInput = { madeActiveAgain: true, activeAgainNotifiedAt: null };
const PENDING_ERP: Prisma.DiscontinuedItemWhereInput = {
  closedReason: { not: null },
  erpActiveAgainNotifiedAt: null,
  ...NOT_EXCLUDED_CLOSED,
};

function render(template: Awaited<ReturnType<typeof loadTemplate>>, rows: ActiveAgainMailRow[], now: Date) {
  const placeholders = activeAgainPlaceholders(rows, {
    companyName: template.companyName,
    generatedAt: formatAppDateTime(now),
    reportDate: formatAppIsoDate(now),
  });
  const subject = renderEmailTemplatePlaceholders(template.subject, placeholders);
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  return { subject, html, placeholders };
}

export type ActiveAgainSendResult =
  | { status: "nothing_to_send" }
  | { status: "busy" }
  | { status: "sent"; count: number }
  | { status: "failed" | "no_recipients"; count: number; error: string };

/** Send log part (Email Logs → Stock Mails); mailDate = when the batch was first tried. */
export const ACTIVE_AGAIN_LOG_PART = "active_again";

/**
 * The log row of the current batch: the latest one not sent yet (failed, or stuck at
 * "sending"), claimed as "sending"; otherwise a new row. Null when another send has it.
 */
async function claimActiveAgainLog(companyId: string, now: Date, recipients: string): Promise<string | null> {
  const stuckBefore = new Date(now.getTime() - MAIL_STUCK_MS);
  const open = await prisma.stockHealthSummaryMail.findFirst({
    where: {
      companyId,
      part: ACTIVE_AGAIN_LOG_PART,
      OR: [{ status: "failed" }, { status: "sending" }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, updatedAt: true },
  });
  if (open) {
    if (open.status === "sending" && open.updatedAt >= stuckBefore) return null;
    const { count } = await prisma.stockHealthSummaryMail.updateMany({
      where: { id: open.id, OR: [{ status: "failed" }, { status: "sending", updatedAt: { lt: stuckBefore } }] },
      data: { status: "sending", recipients },
    });
    return count === 1 ? open.id : null;
  }
  const row = await prisma.stockHealthSummaryMail.create({
    data: {
      companyId,
      part: ACTIVE_AGAIN_LOG_PART,
      mailDate: formatAppIsoDateTime(now),
      status: "sending",
      recipients,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * Failed again: the row is failed with the reason. The cron retries every 30 minutes, so the
 * same failure is added to the history only once (a Resend, or a new reason, is always added).
 */
async function markActiveAgainFailed(mailId: string, attempt: AttemptInput & { error: string }): Promise<void> {
  const last = await prisma.stockHealthSummaryMailAttempt.findFirst({
    where: { mailId },
    orderBy: { createdAt: "desc" },
    select: { status: true, error: true },
  });
  const repeat = attempt.source === "cron" && last?.status === "failed" && last.error === attempt.error;
  if (!repeat) {
    await markMailFailed(mailId, attempt);
    return;
  }
  await prisma.stockHealthSummaryMail.update({
    where: { id: mailId },
    data: { status: "failed", error: attempt.error.slice(0, 2000), recipients: attempt.recipients },
  });
}

/**
 * Mails every item flagged active again and not mailed yet (none → nothing is sent). Items are
 * stamped as mailed only after a successful send, so a failed send is retried at the next run.
 * Every batch is logged (Email Logs → Stock Mails) with its reason when it fails;
 * `logMailId` = the log row a Resend claimed.
 */
export async function sendPendingActiveAgainMail(
  now: Date = new Date(),
  options: { source?: "cron" | "resend"; triggeredBy?: string | null; logMailId?: string } = {},
): Promise<ActiveAgainSendResult> {
  const { erpBatch = [] } = await getActiveAgainSetting();
  const pending = await prisma.discontinuedItem.findMany({
    where: { OR: [PENDING_SHOPIFY, { ...PENDING_ERP, id: { in: erpBatch } }] },
    select: {
      id: true,
      madeActiveAgain: true,
      activeAgainNotifiedAt: true,
      closedReason: true,
      erpActiveAgainNotifiedAt: true,
      draftClickedBy: true,
    },
  });
  if (pending.length === 0) return { status: "nothing_to_send" };
  const count = pending.length;
  const companyId = await mailCompanyId();
  if (!companyId) {
    const error = "No company found for the mail.";
    await notifyActiveAgainMailFailed(error, count, now);
    return { status: "failed", count, error };
  }

  const template = await loadTemplate(companyId);
  const attempt = {
    source: options.source ?? ("cron" as const),
    recipients: recipientsText({ to: template.to, cc: template.cc }),
    triggeredBy: options.triggeredBy ?? null,
  };
  const mailId = options.logMailId ?? (await claimActiveAgainLog(companyId, now, attempt.recipients));
  if (!mailId) return { status: "busy" };

  const problem = recipientProblem({
    templateName: template.name,
    to: template.to,
    invalid: template.invalidRecipients,
  });
  if (problem) {
    console.warn(`[active-again-mail] ${problem}`);
    await markActiveAgainFailed(mailId, { ...attempt, error: problem });
    await notifyActiveAgainMailFailed(problem, count, now);
    return { status: template.to.length === 0 ? "no_recipients" : "failed", count, error: problem };
  }

  const ids = pending.map((p) => p.id);
  let rendered: ReturnType<typeof render>;
  try {
    rendered = render(template, await mailRows(companyId, ids), now);
  } catch (error) {
    const reason = `Could not build the mail: ${errorText(error)}`;
    await markActiveAgainFailed(mailId, { ...attempt, error: reason });
    await notifyActiveAgainMailFailed(reason, count, now);
    return { status: "failed", count, error: reason };
  }
  const { subject, html } = rendered;
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const send = await sendStockHealthSummaryEmail({ toEmails: template.to, ccEmails: template.cc, subject, html, plain });
  if (!send.success) {
    const error = send.message || "Send failed";
    console.error("[active-again-mail] send failed:", error);
    await markActiveAgainFailed(mailId, { ...attempt, error });
    await notifyActiveAgainMailFailed(`Sending failed: ${error}.`, count, now);
    return { status: "failed", count, error };
  }
  // Only the events this mail reported (a line can carry an older, already-mailed one).
  const shopifyIds = pending.filter((p) => p.madeActiveAgain && !p.activeAgainNotifiedAt).map((p) => p.id);
  const erpIds = pending
    .filter(
      (p) =>
        erpBatch.includes(p.id) &&
        p.closedReason &&
        !p.erpActiveAgainNotifiedAt &&
        p.draftClickedBy !== EXCLUDED_SKU_CLOSED_BY,
    )
    .map((p) => p.id);
  await prisma.$transaction([
    prisma.discontinuedItem.updateMany({
      where: { id: { in: shopifyIds }, activeAgainNotifiedAt: null },
      data: { activeAgainNotifiedAt: now },
    }),
    prisma.discontinuedItem.updateMany({
      where: { id: { in: erpIds }, erpActiveAgainNotifiedAt: null },
      data: { erpActiveAgainNotifiedAt: now },
    }),
  ]);
  await markMailSent(mailId, { ...attempt, error: `${count} item${count === 1 ? "" : "s"} mailed.` });
  // Mailed lines leave the batch (re-read, so a schedule change saved meanwhile is kept).
  if (erpIds.length > 0) {
    const current = await getActiveAgainSetting();
    await writeSetting({
      weekday: current.weekday,
      time: current.time,
      lastRunWeek: current.lastRunWeek,
      erpBatch: (current.erpBatch ?? []).filter((id) => !erpIds.includes(id)),
    });
  }
  await clearActiveAgainMailFailed();
  return { status: "sent", count };
}

/**
 * Email Logs → Stock Mails → Resend: sends the failed batch again (every item flagged and
 * not mailed yet) on the same log row, to the Email Template's current To / CC.
 */
export async function resendActiveAgainMail(input: {
  companyId: string;
  mailId: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimMailForResend(input);
  if (!claim.ok) return claim;
  const { row } = claim;
  try {
    const result = await sendPendingActiveAgainMail(new Date(), {
      source: "resend",
      triggeredBy: input.triggeredBy,
      logMailId: row.id,
    });
    if (result.status === "sent") return { ok: true };
    if (result.status === "nothing_to_send") {
      // Mailed meanwhile (e.g. by a later send): nothing is left for this batch.
      await markMailSent(row.id, {
        source: "resend",
        recipients: row.recipients,
        triggeredBy: input.triggeredBy,
        error: "Nothing left to send — these items were already mailed.",
      });
      return { ok: true };
    }
    if (result.status === "busy") return { ok: false, error: "This mail is being sent right now." };
    return { ok: false, error: result.error };
  } catch (error) {
    const reason = errorText(error);
    console.error(`[active-again-mail] resend failed (mail ${row.id}):`, error);
    await markMailFailed(row.id, {
      source: "resend",
      recipients: row.recipients,
      triggeredBy: input.triggeredBy,
      error: reason,
    }).catch((e) => console.error(`[active-again-mail] marking resend failed (mail ${row.id}):`, e));
    return { ok: false, error: reason };
  }
}

/**
 * The cron (every 30 minutes): once the week's configured day / time has passed, runs the
 * read-only detection once that week; then sends any flagged items not mailed yet (also the
 * retry of a failed send).
 */
export async function runScheduledActiveAgain(now: Date = new Date()) {
  await clearTestDataIfLive();
  const setting = await getActiveAgainSetting();
  let detected: number | null = null;
  let detectError: string | null = null;
  if (isWeeklyRunDue(now, setting, setting.lastRunWeek)) {
    try {
      detected = await detectActiveAgain(now);
      // This week's ERP lines: every closed line not mailed yet (plus any batch still unsent).
      const erpNew = await prisma.discontinuedItem.findMany({ where: PENDING_ERP, select: { id: true } });
      const erpBatch = [...new Set([...(setting.erpBatch ?? []), ...erpNew.map((l) => l.id)])];
      await writeSetting({
        weekday: setting.weekday,
        time: setting.time,
        lastRunWeek: weeklySlot(now, setting).weekKey,
        erpBatch,
      });
    } catch (error) {
      // Not marked as run: retried at the next tick.
      detectError = error instanceof Error ? error.message : "Detection failed";
      console.error("[active-again] detection failed:", error);
    }
  }
  const mail = await sendPendingActiveAgainMail(now);
  return { detected, detectError, mail };
}

/**
 * Settings → Email Templates "Send test mail": items waiting to be mailed, else the latest ones
 * flagged, else one sample row — nothing is stamped as mailed.
 */
export async function loadActiveAgainTestPlaceholders(
  companyId: string,
  key: string,
): Promise<Record<string, string> | null> {
  if (key !== ACTIVE_AGAIN_MAIL_TEMPLATE.key) return null;
  const now = new Date();
  const flagged = await prisma.discontinuedItem.findMany({
    where: { OR: [{ madeActiveAgain: true }, { closedReason: { not: null }, ...NOT_EXCLUDED_CLOSED }] },
    orderBy: [{ activeAgainNotifiedAt: { sort: "asc", nulls: "first" } }, { activeDate: "desc" }],
    take: 20,
    select: { id: true },
  });
  const template = await loadTemplate(companyId);
  const rows: ActiveAgainMailRow[] = flagged.length
    ? await mailRows(companyId, flagged.map((f) => f.id))
    : [
        {
          sku: "SAMPLE_1",
          itemName: "Sample item (no item has become active again yet)",
          maxSale: 4,
          impressions: 3698,
          clicks: 55,
          ctr: 0.0149,
          avgPosition: 5.39,
          reason: "Supplier discontinued",
          draftedDate: formatAppIsoDate(now),
          currentPriority: "Top",
          activeReason: "Active again in Shopify, Enabled again in ERP (stock arrived)",
          erpEnabledAgainDate: formatAppIsoDate(now),
          stockArrivedDate: formatAppIsoDate(now),
          stockArrivedQty: 12,
        },
      ];
  return render(template, rows, now).placeholders;
}
