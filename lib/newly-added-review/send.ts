import "server-only";

import { Prisma } from "@prisma/client";

import {
  claimMailForResend,
  errorText,
  invalidEmailEntries,
  markMailFailed,
  markMailSent,
  recipientProblem,
  recipientsText,
  recordScheduledMailFailure,
  type AttemptInput,
  type MailRecipients,
} from "@/lib/email-logs/mail-log-store";
import { parseEmailAddressList } from "@/lib/email-templates/render";
import { formatAppDateTime, formatAppIsoDate, formatAppIsoDateTime } from "@/lib/format-datetime";
import { loadSkuCatalog, type SkuCatalogEntry } from "@/lib/item-trends/catalog";
import {
  computeStockTrendMetrics,
  currentStockBySku,
  fetchStockLedgerEntries,
  type StockLedgerEntry,
} from "@/lib/item-trends/stock-trends";
import { getLiveStockBalances } from "@/lib/item-trends/stock-balance-report";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import {
  buildNewlyAddedReview,
  monthKeyOf,
  newlyAddedFollowUpSendDate,
  newlyAddedReviewSendDate,
  NEWLY_ADDED_MAIL_KINDS,
  NEWLY_ADDED_STATUS,
  unitsByMonth,
  type NewlyAddedMailKind,
  type NewlyAddedReview,
} from "@/lib/newly-added-review/calc";
import { keepFirstMailDecisionItems, type NewlyAddedChanges } from "@/lib/newly-added-review/changes";
import { loadChangesSinceFirstMail, saveFirstMailItems } from "@/lib/newly-added-review/changes.server";
import { buildNewlyAddedReviewMail, newlyAddedReviewPlaceholders } from "@/lib/newly-added-review/mail-html";
import { NEWLY_ADDED_MAIL_TEMPLATES } from "@/lib/newly-added-review/mail-templates";
import { buildNewlyAddedReviewWorkbook } from "@/lib/newly-added-review/workbook";
import { getAllOsfErpInstances } from "@/lib/osf/erp-stock";
import { resolveProductPriority } from "@/lib/osf/assist-window";
import { prisma } from "@/lib/prisma";
import { fetchErpProductPriorities, normalizeSkuKey, resolveErpSlots } from "@/lib/product-items/erp-priority-sync";
import { getSalesBudgetSalesData } from "@/lib/sales-budget/sales-data";
import { commonSkuOf, stockHealthStatusOf } from "@/lib/stock-health/calc";

type MailAttachment = { fileName: string; contentType: string; contentBase64: string };

/**
 * The mail's saved Email Template (Settings → Email Templates; each kind has its own):
 * Subject / Body (blank → default). To / CC are always the review template's (none until someone
 * adds them), so the follow-up goes to the same people as the first mail.
 */
async function loadTemplate(companyId: string, kind: NewlyAddedMailKind) {
  const builtin = NEWLY_ADDED_MAIL_TEMPLATES[kind];
  const findTemplate = (key: string) =>
    prisma.emailTemplate.findUnique({
      where: { companyId_key: { companyId, key } },
      select: { name: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
    });
  const [stored, review, company] = await Promise.all([
    findTemplate(builtin.key),
    kind === "review" ? null : findTemplate(NEWLY_ADDED_MAIL_TEMPLATES.review.key),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const list = kind === "review" ? stored : review;
  const to = parseEmailAddressList(list?.recipients);
  const cc = parseEmailAddressList(list?.ccRecipients).filter((email) => !to.includes(email));
  return {
    /** The template whose To / CC are used (named in recipient errors). */
    recipientsTemplateName: list?.name || NEWLY_ADDED_MAIL_TEMPLATES.review.name,
    subject: stored?.subject ?? null,
    bodyHtml: stored?.bodyHtml ?? null,
    recipients: { to, cc } as MailRecipients,
    invalidRecipients: invalidEmailEntries(list?.recipients, list?.ccRecipients),
    companyName: company?.name ?? "",
  };
}

function xlsxAttachment({ fileName, buffer }: { fileName: string; buffer: Buffer }): MailAttachment {
  return { fileName, contentType: XLSX_CONTENT_TYPE, contentBase64: buffer.toString("base64") };
}

/**
 * Send log: the Stock Health mails' table (no new table), part = the kind's, mailDate =
 * "YYYY-MM" (the mail month) — so one send of each kind per company per month.
 */
export const NEWLY_ADDED_LOG_PARTS = {
  review: "newly_added_review",
  follow_up: "newly_added_follow_up",
} as const satisfies Record<NewlyAddedMailKind, string>;

/** The kind a log row is for; null = another mail's row. */
export function newlyAddedMailKindOf(part: string): NewlyAddedMailKind | null {
  return NEWLY_ADDED_MAIL_KINDS.find((kind) => NEWLY_ADDED_LOG_PARTS[kind] === part) ?? null;
}

/** The review's Excel; the follow-up's has its own file name so the two are not mixed up. */
async function buildExcel(
  { review, changes }: MailData,
  kind: NewlyAddedMailKind,
): Promise<{ fileName: string; buffer: Buffer }> {
  const isFollowUp = kind === "follow_up";
  const file = await buildNewlyAddedReviewWorkbook(review, formatAppIsoDateTime(new Date()), isFollowUp ? changes : undefined);
  return isFollowUp ? { ...file, fileName: file.fileName.replace(/\.xlsx$/, "-follow-up.xlsx") } : file;
}

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type NewlyAddedReviewMailResult = {
  companyId: string;
  kind: NewlyAddedMailKind;
  mailMonth: string;
  status: "sent" | "failed" | "preview" | "skipped_no_recipients" | "skipped_already_sent" | "skipped_wrong_day";
  recipientCount: number;
  subject?: string;
  html?: string;
  needsCheck?: number;
  allNewlyAdded?: number;
  error?: string;
};

type CatalogPriority = { entry: SkuCatalogEntry; priority: string | null };

/**
 * Every catalog item with its priority. `live` reads Product Priority from the ERPs now (read
 * only) instead of Cosmo's copy, which is synced once a day (afternoon): the follow-up must not
 * say "no changes" because of a change that has not been synced yet. An ERP error throws; an
 * ERP that is not set up keeps the saved value (as the sync does).
 */
async function loadCatalogPriorities(companyId: string, live: boolean): Promise<CatalogPriority[]> {
  const entries = [...(await loadSkuCatalog(companyId)).values()];
  if (!live) {
    return entries.map((entry) => ({
      entry,
      priority: resolveProductPriority(entry.erp1ProductPriority, entry.erp2ProductPriority),
    }));
  }
  const instances = await getAllOsfErpInstances(companyId);
  const slots = resolveErpSlots(instances);
  const [erp1, erp2] = await Promise.all(
    [slots.erp1, slots.erp2].map(async (slot) => {
      const instance = instances.find((i) => i.id === slot?.id);
      return instance ? (await fetchErpProductPriorities(instance.cfg)).bySku : null;
    }),
  );
  return entries.map((entry) => {
    const key = normalizeSkuKey(entry.sku);
    const priority = resolveProductPriority(
      erp1 ? erp1.get(key) : entry.erp1ProductPriority,
      erp2 ? erp2.get(key) : entry.erp2ProductPriority,
    );
    return { entry, priority };
  });
}

type MailData = {
  review: NewlyAddedReview;
  /** Follow-up only: what changed since the first mail; null = cannot be told. */
  changes: NewlyAddedChanges | null;
};

/** Item Trends' created date (earliest stock-in, every warehouse / ERP) per variant SKU. */
async function loadCreatedDates(companyId: string, skus: string[]): Promise<Map<string, string | null>> {
  const instances = await getAllOsfErpInstances(companyId);
  const perInstanceRows = await Promise.all(instances.map((instance) => fetchStockLedgerEntries(instance.cfg, skus, null)));
  const ledgerBySku = new Map<string, StockLedgerEntry[]>();
  for (const rows of perInstanceRows) {
    for (const row of rows) {
      const list = ledgerBySku.get(row.itemCode);
      if (list) list.push(row);
      else ledgerBySku.set(row.itemCode, [row]);
    }
  }
  return new Map(
    skus.map((sku) => {
      const ledger = ledgerBySku.get(sku) ?? [];
      return [sku, ledger.length ? computeStockTrendMetrics(ledger, { fromYmd: "", toYmd: "" }).createdDate : null];
    }),
  );
}

/**
 * Created date per changed item. A changed item is a variant SKU, or a Common SKU when the first
 * mail predates its saved items; a Common SKU takes its oldest variant's created date.
 */
async function loadChangedItemCreatedDates(
  companyId: string,
  changedSkus: string[],
  catalog: CatalogPriority[],
): Promise<Map<string, string | null>> {
  const variantsOf = new Map<string, string[]>();
  for (const sku of changedSkus) {
    const variants = catalog
      .filter(({ entry }) => entry.sku === sku || commonSkuOf({ sku: entry.sku, brand: entry.brand, siteStatus: null, itemName: null, priority: null }) === sku)
      .map(({ entry }) => entry.sku);
    variantsOf.set(sku, variants.length > 0 ? variants : [sku]);
  }
  const created = await loadCreatedDates(companyId, [...new Set([...variantsOf.values()].flat())]);
  return new Map(
    changedSkus.map((sku) => {
      const dates = variantsOf.get(sku)!.map((v) => created.get(v)).filter((d): d is string => !!d);
      return [sku, dates.length > 0 ? dates.sort()[0] : null];
    }),
  );
}

async function loadMailData(companyId: string, kind: NewlyAddedMailKind, mailMonth: string): Promise<MailData> {
  const isFollowUp = kind === "follow_up";
  const catalog = await loadCatalogPriorities(companyId, isFollowUp);
  const [review, allChanges] = await Promise.all([
    loadNewlyAddedReview(companyId, mailMonth, catalog),
    isFollowUp
      ? loadChangesSinceFirstMail(
          companyId,
          mailMonth,
          catalog.map(({ entry, priority }) => ({ sku: entry.sku, brand: entry.brand, priority })),
        )
      : null,
  ]);
  // The follow-up is about the items the first mail asked a decision on (created M-4 or
  // earlier), not every item that was Newly Added that day.
  const changes =
    allChanges && allChanges.items.length > 0
      ? keepFirstMailDecisionItems(
          allChanges,
          await loadChangedItemCreatedDates(companyId, allChanges.items.map((item) => item.sku), catalog),
          mailMonth,
        )
      : allChanges;
  return { review, changes };
}

/**
 * Every variant SKU currently Newly Added (Item Trends catalog + priority), with Item Trends'
 * created date (earliest stock-in, every warehouse / ERP) and live stock (every warehouse).
 */
export async function loadNewlyAddedReview(
  companyId: string,
  mailMonth: string,
  catalog?: CatalogPriority[],
): Promise<NewlyAddedReview> {
  const candidates = (catalog ?? (await loadCatalogPriorities(companyId, false))).filter(
    ({ priority }) => stockHealthStatusOf(priority) === NEWLY_ADDED_STATUS,
  );
  if (candidates.length === 0) return buildNewlyAddedReview([], mailMonth);

  const instances = await getAllOsfErpInstances(companyId);
  const skus = candidates.map(({ entry }) => entry.sku);
  const [perInstanceRows, balanceRows, sales] = await Promise.all([
    // No channel = every warehouse (Online and Shop together).
    Promise.all(instances.map((instance) => fetchStockLedgerEntries(instance.cfg, skus, null))),
    getLiveStockBalances(companyId),
    // Sales Budget's counted sales (completed months), for Sheet 1's Max Sale Qty.
    getSalesBudgetSalesData(companyId),
  ]);
  const liveStock = currentStockBySku(balanceRows, "all");

  const ledgerBySku = new Map<string, StockLedgerEntry[]>();
  for (const rows of perInstanceRows) {
    for (const row of rows) {
      const list = ledgerBySku.get(row.itemCode);
      if (list) list.push(row);
      else ledgerBySku.set(row.itemCode, [row]);
    }
  }

  return buildNewlyAddedReview(
    candidates.map(({ entry, priority }) => {
      const ledger = ledgerBySku.get(entry.sku) ?? [];
      return {
        sku: entry.sku,
        productTitle: entry.title,
        priority,
        // The range only bounds wasRestocked, which isn't used here (same as Item Trends' lookup).
        createdDate: ledger.length ? computeStockTrendMetrics(ledger, { fromYmd: "", toYmd: "" }).createdDate : null,
        currentStock: liveStock.get(entry.sku) ?? 0,
      };
    }),
    mailMonth,
    (sku) => unitsByMonth(sales.bySku.get(normalizeSkuKey(sku))),
  );
}

/** The mail month for today (Asia/Colombo), "YYYY-MM". */
export function currentMailMonth(now = new Date()): string {
  return monthKeyOf(formatAppIsoDate(now))!;
}

async function buildMail(
  companyId: string,
  kind: NewlyAddedMailKind,
  mailMonth: string,
  template: Awaited<ReturnType<typeof loadTemplate>>,
  options: { test: boolean; attach: boolean },
) {
  const data = await loadMailData(companyId, kind, mailMonth);
  const { review, changes } = data;
  const mail = buildNewlyAddedReviewMail(review, {
    kind,
    changes,
    test: options.test,
    template,
    companyName: template.companyName,
    generatedAt: formatAppDateTime(new Date()),
  });
  const attachments = options.attach
    ? [xlsxAttachment(await buildExcel(data, kind))]
    : [];
  return { review, mail: { ...mail, attachments } };
}

const logKey = (companyId: string, kind: NewlyAddedMailKind, mailMonth: string) => ({
  companyId_mailDate_part: { companyId, mailDate: mailMonth, part: NEWLY_ADDED_LOG_PARTS[kind] },
});

async function alreadySent(companyId: string, kind: NewlyAddedMailKind, mailMonth: string): Promise<boolean> {
  const row = await prisma.stockHealthSummaryMail.findUnique({ where: logKey(companyId, kind, mailMonth), select: { status: true } });
  return row !== null && row.status !== "failed";
}

/** Claims this month's send (a failed one can be claimed again). Null = someone else has it. */
async function claimSend(
  companyId: string,
  kind: NewlyAddedMailKind,
  mailMonth: string,
  recipients: MailRecipients,
): Promise<string | null> {
  const part = NEWLY_ADDED_LOG_PARTS[kind];
  const data = { status: "sending", recipients: recipientsText(recipients), error: null };
  try {
    const row = await prisma.stockHealthSummaryMail.create({
      data: { companyId, mailDate: mailMonth, part, ...data },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
  }
  const { count } = await prisma.stockHealthSummaryMail.updateMany({
    where: { companyId, mailDate: mailMonth, part, status: "failed" },
    data,
  });
  if (count === 0) return null;
  const row = await prisma.stockHealthSummaryMail.findUnique({ where: logKey(companyId, kind, mailMonth), select: { id: true } });
  return row?.id ?? null;
}

/** Why the template's To / CC cannot be used (no To, invalid address), or null. */
function templateProblem(template: Awaited<ReturnType<typeof loadTemplate>>): string | null {
  return recipientProblem({ templateName: template.recipientsTemplateName, to: template.recipients.to, invalid: template.invalidRecipients });
}

/** Sends a claimed mail and records the outcome (row status + one attempt). */
async function deliverClaimedMail(
  mailId: string,
  recipients: MailRecipients,
  mail: Awaited<ReturnType<typeof buildMail>>["mail"],
  attempt: Omit<AttemptInput, "error">,
): Promise<{ ok: boolean; error?: string }> {
  const send = await sendStockHealthSummaryEmail({ toEmails: recipients.to, ccEmails: recipients.cc, ...mail });
  if (!send.success) {
    const error = send.message || "Send failed";
    await markMailFailed(mailId, { ...attempt, error });
    return { ok: false, error };
  }
  await markMailSent(mailId, { ...attempt, error: null });
  return { ok: true };
}

/**
 * The scheduled send of one kind for one company: at most once per month (Asia/Colombo), to the Email
 * Template's To / CC (Settings → Email Templates). Every outcome is logged (Email Logs →
 * Stock Mails): no / invalid recipients and a data load error count as failed, with the
 * reason, so the mail can be resent.
 */
export async function sendScheduledNewlyAddedReviewMail(
  companyId: string,
  mailMonth = currentMailMonth(),
  kind: NewlyAddedMailKind = "review",
): Promise<NewlyAddedReviewMailResult> {
  const template = await loadTemplate(companyId, kind);
  const logPart = NEWLY_ADDED_LOG_PARTS[kind];
  const recipients = template.recipients;
  const result = (status: NewlyAddedReviewMailResult["status"], extra: Partial<NewlyAddedReviewMailResult> = {}) => ({
    companyId,
    kind,
    mailMonth,
    status,
    recipientCount: recipients.to.length + recipients.cc.length,
    ...extra,
  });

  if (await alreadySent(companyId, kind, mailMonth)) {
    console.log(`[newly-added-review-mail] ${kind} already sent for ${mailMonth} (company ${companyId}) — skipped.`);
    return result("skipped_already_sent");
  }
  const attempt = { source: "cron" as const, recipients: recipientsText(recipients), triggeredBy: null };
  const problem = templateProblem(template);
  if (problem) {
    console.warn(`[newly-added-review-mail] "${NEWLY_ADDED_MAIL_TEMPLATES[kind].name}" not sent (company ${companyId}, ${mailMonth}): ${problem}`);
    await recordScheduledMailFailure(companyId, mailMonth, logPart, { ...attempt, error: problem });
    return result("failed", { error: problem });
  }

  // The slow ERP load happens before the claim, so the claim → send window is short.
  let built: Awaited<ReturnType<typeof buildMail>>;
  try {
    built = await buildMail(companyId, kind, mailMonth, template, { test: false, attach: true });
  } catch (error) {
    const reason = `Could not build the mail (ERP / sales data load failed): ${errorText(error)}`;
    console.error(`[newly-added-review-mail] ${kind} failed for ${mailMonth} (company ${companyId}):`, error);
    await recordScheduledMailFailure(companyId, mailMonth, logPart, { ...attempt, error: reason });
    return result("failed", { error: reason });
  }
  const { review, mail } = built;
  const mailId = await claimSend(companyId, kind, mailMonth, recipients);
  if (!mailId) return result("skipped_already_sent");

  const counts = { needsCheck: review.needsCheck.length, allNewlyAdded: review.all.length, subject: mail.subject };
  const delivered = await deliverClaimedMail(mailId, recipients, mail, attempt);
  if (!delivered.ok) {
    console.error(`[newly-added-review-mail] ${kind} failed for ${mailMonth} (company ${companyId}):`, delivered.error);
    return result("failed", { ...counts, error: delivered.error });
  }
  if (kind === "review") await saveFirstMailItems(companyId, review);
  return result("sent", counts);
}

/**
 * Email Logs → Stock Mails → Resend: sends a failed month's mail (or one stuck at
 * "sending") again on the same log row, rebuilt with today's data for that month, to the
 * Email Template's current To / CC.
 */
export async function resendNewlyAddedReviewMail(input: {
  companyId: string;
  mailId: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimMailForResend(input);
  if (!claim.ok) return claim;
  const { row } = claim;
  const kind = newlyAddedMailKindOf(row.part) ?? "review";
  const attempt = { source: "resend" as const, recipients: row.recipients, triggeredBy: input.triggeredBy };
  try {
    const template = await loadTemplate(input.companyId, kind);
    attempt.recipients = recipientsText(template.recipients);
    const problem = templateProblem(template);
    if (problem) {
      await markMailFailed(row.id, { ...attempt, error: problem });
      return { ok: false, error: problem };
    }
    const { review, mail } = await buildMail(input.companyId, kind, row.mailDate, template, { test: false, attach: true });
    const delivered = await deliverClaimedMail(row.id, template.recipients, mail, attempt);
    if (delivered.ok && kind === "review") await saveFirstMailItems(input.companyId, review);
    return delivered;
  } catch (error) {
    const reason = `Could not build the mail (ERP / sales data load failed): ${errorText(error)}`;
    console.error(`[newly-added-review-mail] resend failed (mail ${row.id}):`, error);
    await markMailFailed(row.id, { ...attempt, error: reason }).catch((e) =>
      console.error(`[newly-added-review-mail] marking resend failed (mail ${row.id}):`, e),
    );
    return { ok: false, error: reason };
  }
}

/**
 * The crons, one per kind; each sends only on its month's send day, any other day does nothing:
 * - review (every Tuesday): the first Tuesday, or the month's override (newlyAddedReviewSendDate);
 * - follow_up (15th–17th): the 15th, a weekend moved to the Monday after (newlyAddedFollowUpSendDate).
 */
export async function sendScheduledNewlyAddedReviewMailForAllCompanies(
  today = formatAppIsoDate(new Date()),
  kind: NewlyAddedMailKind = "review",
): Promise<NewlyAddedReviewMailResult[]> {
  const mailMonth = monthKeyOf(today)!;
  const sendDate = kind === "review" ? newlyAddedReviewSendDate(mailMonth) : newlyAddedFollowUpSendDate(mailMonth);
  if (today !== sendDate) {
    console.log(`[newly-added-review-mail] ${today} is not the ${mailMonth} ${kind} send day (${sendDate}) — nothing sent.`);
    return [{ companyId: "-", kind, mailMonth, status: "skipped_wrong_day", recipientCount: 0 }];
  }
  const companies = await prisma.company.findMany({ where: { erpnextInstances: { some: {} } }, select: { id: true } });
  const results: NewlyAddedReviewMailResult[] = [];
  for (const company of companies) {
    try {
      results.push(await sendScheduledNewlyAddedReviewMail(company.id, mailMonth, kind));
    } catch (error) {
      console.error(`[newly-added-review-mail] ${kind} failed for company ${company.id}:`, error);
      results.push({
        companyId: company.id,
        kind,
        mailMonth,
        status: "failed",
        recipientCount: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

/** The test link's `?excel=1`: the attachment itself, built exactly as the mail builds it. Sends nothing. */
export async function buildNewlyAddedReviewExcel(
  companyId: string,
  mailMonth = currentMailMonth(),
  kind: NewlyAddedMailKind = "review",
): Promise<{ fileName: string; buffer: Buffer }> {
  return buildExcel(await loadMailData(companyId, kind, mailMonth), kind);
}

/**
 * On demand (the test link): preview or send now, marked [TEST]. Never written to the send log,
 * so it never stops (or counts as) the month's scheduled send. `mailMonth` can be any month,
 * to see what that month's mail would list. "template" = the Email Template's To / CC.
 */
export async function sendTestNewlyAddedReviewMail(
  companyId: string,
  to: string[] | "template",
  options: { preview?: boolean; mailMonth?: string; kind?: NewlyAddedMailKind } = {},
): Promise<NewlyAddedReviewMailResult> {
  const kind = options.kind ?? "review";
  const mailMonth = options.mailMonth ?? currentMailMonth();
  const template = await loadTemplate(companyId, kind);
  const recipients: MailRecipients = to === "template" ? template.recipients : { to, cc: [] };
  const { review, mail } = await buildMail(companyId, kind, mailMonth, template, { test: true, attach: !options.preview });
  const base = {
    companyId,
    kind,
    mailMonth,
    recipientCount: recipients.to.length + recipients.cc.length,
    subject: mail.subject,
    needsCheck: review.needsCheck.length,
    allNewlyAdded: review.all.length,
  };
  if (options.preview) return { ...base, status: "preview", html: mail.html };
  if (recipients.to.length === 0) return { ...base, status: "skipped_no_recipients" };
  const send = await sendStockHealthSummaryEmail({ toEmails: recipients.to, ccEmails: recipients.cc, ...mail });
  return send.success ? { ...base, status: "sent" } : { ...base, status: "failed", error: send.message };
}

/**
 * Settings → Email Templates "Send test mail" for either key: the real placeholder values (this
 * month's review) to fill the template being edited, plus the same Excel as the scheduled mail.
 */
export async function loadNewlyAddedReviewTestPlaceholders(
  companyId: string,
  key: string,
): Promise<{ placeholders: Record<string, string>; attachments: MailAttachment[] } | null> {
  const kind = NEWLY_ADDED_MAIL_KINDS.find((k) => NEWLY_ADDED_MAIL_TEMPLATES[k].key === key);
  if (!kind) return null;
  const [data, company] = await Promise.all([
    loadMailData(companyId, kind, currentMailMonth()),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  return {
    placeholders: newlyAddedReviewPlaceholders(data.review, {
      kind,
      changes: data.changes,
      companyName: company?.name ?? "",
      generatedAt: formatAppDateTime(new Date()),
    }),
    attachments: [xlsxAttachment(await buildExcel(data, kind))],
  };
}
