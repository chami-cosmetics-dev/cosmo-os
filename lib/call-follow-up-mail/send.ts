import "server-only";

import type { Prisma } from "@prisma/client";

import {
  buildCallFollowUpOverview,
  buildCallFollowUpSummary,
  buildFixedCategorySummary,
  callFollowUpExcelFileName,
  callWindowFor,
  formatPurchaseMonthLabel,
  isValidMonth,
  isValidYmd,
  overviewRowsByKey,
  purchaseMonthBounds,
  resolveCallFollowUpStatus,
  type CallFollowUpOverview,
  type CallFollowUpPhoneRow,
  type CallFollowUpSummary,
} from "@/lib/call-follow-up-mail/calc";
import {
  CALL_FOLLOW_UP_DEFAULT_FOLLOWUP_DAYS,
  CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY,
  CALL_FOLLOW_UP_FIXED_KEY,
  CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY,
  CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER,
  CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED,
  CALL_FOLLOW_UP_FIXED_GREETING,
  CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_UNLISTED_SUFFIX,
  CALL_FOLLOW_UP_FIXED_LABEL,
  CALL_FOLLOW_UP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_SUMMARY_GROUP,
  CALL_FOLLOW_UP_SUMMARY_KEY,
  CALL_FOLLOW_UP_SUMMARY_LABEL,
  CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE,
  type CallFollowUpMerchantGroup,
} from "@/lib/call-follow-up-mail/constants";
import {
  buildCallFollowUpOverviewHtml,
  buildCallFollowUpOverviewSections,
  buildCallFollowUpSummaryTableHtml,
  htmlToPlainText,
} from "@/lib/call-follow-up-mail/mail-html";
import { buildCallFollowUpWorkbook } from "@/lib/call-follow-up-mail/workbook";
import { ERROR_NUMBER_ASSIGNED_MERCHANT } from "@/lib/contacts/staff-sales-allocation";
import { filterAllocatedContacts } from "@/lib/customer-insight/filters";
import {
  isDmGeneralAssignedMerchant,
  listInsightMerchantRosterWithUsers,
} from "@/lib/customer-insight/merchant-label-aliases";
import { parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { getPrimaryMerCode } from "@/lib/merchant-allocation";
import { canonicalPhoneForErpCustomerId } from "@/lib/phone-lookup";
import { notifyCallFollowUpMailFailed } from "@/lib/call-follow-up-mail/failures";
import {
  blockCallFollowUpLogResend,
  logCallFollowUpResendFailure,
  ensureCallFollowUpRun,
  recordCallFollowUpFirstSuccess,
} from "@/lib/call-follow-up-mail/runs";
import { prisma } from "@/lib/prisma";
import {
  formatAllocatedMerchantExport,
  formatStoredAllocatedMerchant,
  nameAfterMerCoupon,
  resolveStoredAllocatedMerchant,
} from "@/lib/reports/allocated-merchant-format";
import { emailSchema } from "@/lib/validation";

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export type CallFollowUpMailConfigDto = {
  enabled: boolean;
  sendingDate: string | null;
  purchaseMonth: string | null;
  /** { [roster merchant value]: email } */
  merchantEmails: Record<string, string>;
  ccOnline: string;
  ccShop: string;
  /** Fixed-email mail To (comma separated). */
  fixedEmail: string;
  /** Fixed-email mail CC (comma separated). */
  fixedCc: string;
  /** HH:mm, Asia/Colombo. */
  sendTime: string | null;
  /** "Send follow-up mail" — saved with the run when it is first calculated. */
  followUpEnabled: boolean;
  /** Follow-up after this many days (from the run's earliest successful send). */
  followUpDays: number;
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidSendTime(value: string | null | undefined): value is string {
  return Boolean(value && TIME_RE.test(value));
}

/** Current Asia/Colombo time as HH:mm. */
export function colomboTimeHm(now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

export function normalizeMerchantEmails(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const k = key.trim();
    if (!k || typeof value !== "string") continue;
    const email = value.trim().toLowerCase();
    if (!email) continue;
    if (!emailSchema.safeParse(email).success) continue;
    out[k] = email;
  }
  return out;
}

export async function getCallFollowUpMailConfig(companyId: string): Promise<CallFollowUpMailConfigDto> {
  const row = await prisma.callFollowUpMailConfig.findUnique({ where: { companyId } });
  return {
    enabled: row?.enabled ?? false,
    sendingDate: row?.sendingDate ?? null,
    purchaseMonth: row?.purchaseMonth ?? null,
    merchantEmails: normalizeMerchantEmails(row?.merchantEmails),
    ccOnline: row?.ccOnline ?? "",
    ccShop: row?.ccShop ?? "",
    fixedEmail: row?.fixedEmail ?? "",
    fixedCc: row?.fixedCc ?? "",
    sendTime: row?.sendTime ?? null,
    followUpEnabled: row?.followUpEnabled ?? false,
    followUpDays: row?.followUpDays ?? CALL_FOLLOW_UP_DEFAULT_FOLLOWUP_DAYS,
  };
}

export async function upsertCallFollowUpMailConfig(
  companyId: string,
  config: CallFollowUpMailConfigDto
): Promise<void> {
  const data = {
    enabled: config.enabled,
    sendingDate: config.sendingDate,
    purchaseMonth: config.purchaseMonth,
    merchantEmails: config.merchantEmails as Prisma.InputJsonValue,
    ccOnline: config.ccOnline,
    ccShop: config.ccShop,
    fixedEmail: config.fixedEmail,
    fixedCc: config.fixedCc,
    sendTime: config.sendTime,
    followUpEnabled: config.followUpEnabled,
    followUpDays: config.followUpDays,
  };
  await prisma.callFollowUpMailConfig.upsert({
    where: { companyId },
    create: { companyId, ...data },
    update: data,
  });
}

// ---------------------------------------------------------------------------
// Merchant roster (Online / Shop)
// ---------------------------------------------------------------------------

export type CallFollowUpMerchant = {
  /** Roster value (MER code, display name or fixed bucket) — config key. */
  key: string;
  /** "Allocated to" as Customer Insight shows it, e.g. Sandali(MER91). */
  name: string;
  group: CallFollowUpMerchantGroup;
};

function isErrorNumberValue(value: string): boolean {
  return value.trim().toLowerCase() === ERROR_NUMBER_ASSIGNED_MERCHANT.toLowerCase();
}

/** Roster entries that are not merchants — not listed on the card. */
const CALL_FOLLOW_UP_NOT_MERCHANTS = new Set([
  "senuja",
  "shevon",
  "staff sales",
  "wholesale",
  "wholesale category",
]);

/**
 * Merchants (Insight "Allocated to" roster), split by the staff "Shop merchant" flag.
 * ERROR NUMBER and the non-merchants above are left out — they go to the fixed email.
 * Vault OS: only entries backed by a user with a MER code, plus DM - General (MER115), are
 * merchants (many accounts hold a merchant role without being one); everything else also goes
 * to the fixed email. There, staff with an outlet are shop merchants too, and the name written
 * on the MER code (MER99-Dinuli) is the merchant's name when there is one.
 */
export async function loadCallFollowUpMerchants(companyId: string): Promise<{
  merchants: CallFollowUpMerchant[];
  aliasToRoster: Map<string, { value: string; label: string }>;
}> {
  const { entries, aliasToRoster } = await listInsightMerchantRosterWithUsers(companyId);
  const userIds = [...new Set(entries.flatMap((e) => e.userIds))];
  const profiles = userIds.length
    ? await prisma.employeeProfile.findMany({
        where: { userId: { in: userIds } },
        select: {
          userId: true,
          isShopMerchant: true,
          outletId: true,
          outletAssignments: { select: { outletId: true } },
        },
      })
    : [];
  const vault = isVaultOsDeployment();
  const shopUserIds = new Set(
    profiles
      .filter(
        (p) => p.isShopMerchant || (vault && (p.outletId || p.outletAssignments.length > 0))
      )
      .map((p) => p.userId)
  );

  const merCodeUserIds = new Set<string>();
  const codeNames = new Map<string, string>();
  if (vault && userIds.length) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, couponCodes: true },
    });
    for (const user of users) {
      const mer = getPrimaryMerCode(user.couponCodes);
      if (!mer) continue;
      merCodeUserIds.add(user.id);
      for (const code of user.couponCodes) {
        const codeName = nameAfterMerCoupon(code, mer);
        if (codeName) {
          codeNames.set(user.id, `${codeName}(${mer})`);
          break;
        }
      }
    }
  }

  const merchants = entries
    .filter(
      (entry) =>
        (!vault ||
          isDmGeneralAssignedMerchant(entry.value) ||
          entry.userIds.some((id) => merCodeUserIds.has(id))) &&
        !isErrorNumberValue(entry.value) &&
        !CALL_FOLLOW_UP_NOT_MERCHANTS.has(entry.value.trim().toLowerCase()) &&
        !CALL_FOLLOW_UP_NOT_MERCHANTS.has(entry.label.trim().toLowerCase())
    )
    .map<CallFollowUpMerchant>((entry) => ({
      key: entry.value,
      name:
        entry.userIds.map((id) => codeNames.get(id)).find(Boolean) ||
        formatAllocatedMerchantExport(entry.label, entry.value) ||
        entry.value,
      group: entry.userIds.some((id) => shopUserIds.has(id)) ? "shop" : "online",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  return { merchants, aliasToRoster };
}

// ---------------------------------------------------------------------------
// Data (same rows as Customer Insight: Last purchased in month, phone, Allocated to,
// Current status, Last Contacted)
// ---------------------------------------------------------------------------

function phoneKey(raw: string): string {
  return canonicalPhoneForErpCustomerId(raw) ?? raw.trim();
}

/** Rows per merchant key; unknown / blank / ERROR NUMBER → CALL_FOLLOW_UP_FIXED_KEY. */
export async function loadCallFollowUpRows(input: {
  companyId: string;
  purchaseMonth: string;
  todayYmd: string;
  merchantKeys: Set<string>;
  aliasToRoster: Map<string, { value: string; label: string }>;
}): Promise<Map<string, CallFollowUpPhoneRow[]>> {
  const { fromYmd, toYmd } = purchaseMonthBounds(input.purchaseMonth);
  const window = callWindowFor(input.purchaseMonth, input.todayYmd);

  const result = await filterAllocatedContacts({
    companyId: input.companyId,
    viewer: {},
    isAdmin: true,
    scopeAllContacts: true,
    purchasedFrom: fromYmd,
    purchasedTo: toYmd,
    page: 1,
    pageSize: 25,
    forExport: true,
  });

  const byMerchant = new Map<string, CallFollowUpPhoneRow[]>();
  for (const item of result.items) {
    const phone = item.phoneNumber?.trim();
    if (!phone) continue;
    const match = resolveStoredAllocatedMerchant(item.assignedMerchant, input.aliasToRoster);
    const key =
      match && !isErrorNumberValue(match.value) && input.merchantKeys.has(match.value)
        ? match.value
        : CALL_FOLLOW_UP_FIXED_KEY;
    const lastContactedAt = item.lastContactedAt ? new Date(item.lastContactedAt) : null;
    const rawAllocated = item.assignedMerchant?.trim() ?? "";
    const category =
      key !== CALL_FOLLOW_UP_FIXED_KEY
        ? undefined
        : !rawAllocated
          ? CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED
          : (match && isErrorNumberValue(match.value)) || isErrorNumberValue(rawAllocated)
            ? CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER
            : `${formatStoredAllocatedMerchant(rawAllocated, input.aliasToRoster) || rawAllocated}${CALL_FOLLOW_UP_UNLISTED_SUFFIX}`;
    const row: CallFollowUpPhoneRow = {
      phoneKey: phoneKey(phone),
      phone,
      lastContactedAt,
      category,
      status: resolveCallFollowUpStatus({
        currentStatus: item.callUpdateStatus,
        lastContactedAt,
        window,
      }),
    };
    const list = byMerchant.get(key) ?? [];
    list.push(row);
    byMerchant.set(key, list);
  }
  return byMerchant;
}

// ---------------------------------------------------------------------------
// Mail
// ---------------------------------------------------------------------------

/**
 * Saved Email Templates (merchant, fixed and summary mail); blank subject / body → default.
 * Summary mail To / CC come from its template; merchant / fixed To / CC from the card.
 */
async function loadTemplate(companyId: string) {
  const [stored, company] = await Promise.all([
    prisma.emailTemplate.findMany({
      where: {
        companyId,
        key: {
          in: [
            CALL_FOLLOW_UP_MAIL_TEMPLATE.key,
            CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE.key,
            CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE.key,
          ],
        },
      },
      select: { key: true, subject: true, bodyHtml: true, recipients: true, ccRecipients: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ]);
  const pick = (defaults: { key: string; subject: string; bodyHtml: string }) => {
    const row = stored.find((t) => t.key === defaults.key);
    return {
      subject: row?.subject?.trim() ? row.subject : defaults.subject,
      bodyHtml: row?.bodyHtml?.trim() ? row.bodyHtml : defaults.bodyHtml,
    };
  };
  return {
    merchant: pick(CALL_FOLLOW_UP_MAIL_TEMPLATE),
    fixed: pick(CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE),
    summary: (() => {
      const row = stored.find((t) => t.key === CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE.key);
      const to = parseEmailAddressList(row?.recipients ?? "");
      return {
        ...pick(CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE),
        to,
        cc: parseEmailAddressList(row?.ccRecipients ?? "").filter((email) => !to.includes(email)),
      };
    })(),
    companyName: company?.name ?? "",
  };
}

export type CallFollowUpBuiltMail = {
  merchantKey: string;
  merchantName: string;
  group: CallFollowUpMerchantGroup;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  plain: string;
  summary: CallFollowUpSummary;
  /** Excel: fixed-email mail only (merchant mails have no attachment). */
  attachment: CallFollowUpAttachment | null;
};

export type CallFollowUpAttachment = { fileName: string; contentType: string; contentBase64: string };

export type CallFollowUpPlaceholderValues = Record<string, string | number>;

export async function buildCallFollowUpPlaceholders(input: {
  companyName: string;
  merchantName: string;
  group: CallFollowUpMerchantGroup;
  sendingDate: string;
  purchaseMonth: string;
  todayYmd: string;
  summary: CallFollowUpSummary;
}): Promise<{ placeholders: CallFollowUpPlaceholderValues; attachment: CallFollowUpAttachment | null }> {
  const window = callWindowFor(input.purchaseMonth, input.todayYmd);
  // Only the fixed-email mail has an Excel.
  const buffer =
    input.group === "fixed"
      ? await buildCallFollowUpWorkbook(input.summary.followUpRows, input.summary.kind)
      : null;
  return {
    placeholders: {
      companyName: input.companyName,
      merchantName: input.merchantName,
      greetingName: input.group === "fixed" ? CALL_FOLLOW_UP_FIXED_GREETING : input.merchantName,
      sendingDate: input.sendingDate,
      purchaseMonth: input.purchaseMonth,
      purchaseMonthLabel: formatPurchaseMonthLabel(input.purchaseMonth),
      callWindowFrom: window.fromYmd,
      callWindowTo: window.toYmd,
      grandTotal: input.summary.grandTotal,
      followUpCount: input.summary.followUpRows.length,
      summaryTableHtml: buildCallFollowUpSummaryTableHtml(input.summary),
    },
    attachment: buffer
      ? {
          fileName: callFollowUpExcelFileName(input.merchantName, input.sendingDate),
          contentType: XLSX_CONTENT_TYPE,
          contentBase64: buffer.toString("base64"),
        }
      : null,
  };
}

type Recipient = { key: string; name: string; group: CallFollowUpMerchantGroup; to: string[]; cc: string[] };

/** To / CC per merchant (+ the fixed-email mail) from the card. */
export function callFollowUpCardRecipients(
  config: CallFollowUpMailConfigDto,
  merchants: CallFollowUpMerchant[]
): Recipient[] {
  return recipientsFor(config, merchants);
}

function recipientsFor(config: CallFollowUpMailConfigDto, merchants: CallFollowUpMerchant[]): Recipient[] {
  const ccOnline = parseEmailAddressList(config.ccOnline);
  const ccShop = parseEmailAddressList(config.ccShop);
  const out: Recipient[] = merchants.map((m) => {
    const email = config.merchantEmails[m.key];
    return {
      key: m.key,
      name: m.name,
      group: m.group,
      to: email ? [email] : [],
      cc: m.group === "shop" ? ccShop : ccOnline,
    };
  });
  out.push({
    key: CALL_FOLLOW_UP_FIXED_KEY,
    name: CALL_FOLLOW_UP_FIXED_LABEL,
    group: "fixed",
    to: parseEmailAddressList(config.fixedEmail),
    cc: parseEmailAddressList(config.fixedCc),
  });
  return out;
}

type PreparedRun = {
  companyName: string;
  templates: Awaited<ReturnType<typeof loadTemplate>>;
  recipients: Recipient[];
  rowsByMerchant: Map<string, CallFollowUpPhoneRow[]>;
};

async function prepareRun(input: {
  companyId: string;
  config: CallFollowUpMailConfigDto;
  purchaseMonth: string;
  todayYmd: string;
}): Promise<PreparedRun> {
  const [{ merchants, aliasToRoster }, template] = await Promise.all([
    loadCallFollowUpMerchants(input.companyId),
    loadTemplate(input.companyId),
  ]);
  const rowsByMerchant = await loadCallFollowUpRows({
    companyId: input.companyId,
    purchaseMonth: input.purchaseMonth,
    todayYmd: input.todayYmd,
    merchantKeys: new Set(merchants.map((m) => m.key)),
    aliasToRoster,
  });
  return {
    companyName: template.companyName,
    templates: template,
    recipients: recipientsFor(input.config, merchants),
    rowsByMerchant,
  };
}

/** Merchant mail: call status counts. Fixed-email mail: ERROR NUMBER / Not Allocated / unlisted. */
function summaryFor(run: PreparedRun, recipient: Recipient): CallFollowUpSummary {
  const rows = run.rowsByMerchant.get(recipient.key) ?? [];
  return recipient.group === "fixed" ? buildFixedCategorySummary(rows) : buildCallFollowUpSummary(rows);
}

async function buildMail(
  run: PreparedRun,
  recipient: Recipient,
  sendingDate: string,
  purchaseMonth: string,
  todayYmd: string
): Promise<CallFollowUpBuiltMail> {
  const summary = summaryFor(run, recipient);
  const template = recipient.group === "fixed" ? run.templates.fixed : run.templates.merchant;
  const { placeholders, attachment } = await buildCallFollowUpPlaceholders({
    companyName: run.companyName,
    merchantName: recipient.name,
    group: recipient.group,
    sendingDate,
    purchaseMonth,
    todayYmd,
    summary,
  });
  const subject = renderEmailTemplatePlaceholders(template.subject, placeholders);
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  return {
    merchantKey: recipient.key,
    merchantName: recipient.name,
    group: recipient.group,
    to: recipient.to,
    cc: recipient.cc.filter((email) => !recipient.to.includes(email)),
    subject,
    html,
    plain: htmlToPlainText(html) || subject,
    summary,
    attachment,
  };
}

// ---------------------------------------------------------------------------
// Summary mail (all merchants at a glance; no attachment)
// ---------------------------------------------------------------------------

export type CallFollowUpBuiltSummaryMail = {
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  plain: string;
  overview: CallFollowUpOverview;
};

/** Same rows as the merchant / fixed mails of this run, so the numbers always match. */
function overviewFor(run: PreparedRun): CallFollowUpOverview {
  return buildCallFollowUpOverview({
    merchants: run.recipients.flatMap((r) =>
      r.group === "fixed"
        ? []
        : [{ key: r.key, name: r.name, group: r.group, rows: run.rowsByMerchant.get(r.key) ?? [] }]
    ),
    fixedRows: run.rowsByMerchant.get(CALL_FOLLOW_UP_FIXED_KEY) ?? [],
  });
}

function buildSummaryPlaceholders(input: {
  companyName: string;
  sendingDate: string;
  purchaseMonth: string;
  todayYmd: string;
  overview: CallFollowUpOverview;
}): CallFollowUpPlaceholderValues {
  const window = callWindowFor(input.purchaseMonth, input.todayYmd);
  const sections = buildCallFollowUpOverviewSections(input.overview);
  return {
    companyName: input.companyName,
    sendingDate: input.sendingDate,
    purchaseMonth: input.purchaseMonth,
    purchaseMonthLabel: formatPurchaseMonthLabel(input.purchaseMonth),
    callWindowFrom: window.fromYmd,
    callWindowTo: window.toYmd,
    // Heading + table each; ONLINE / SHOP without customers are left out ("").
    onlineTableHtml: sections.online,
    shopTableHtml: sections.shop,
    notAllocatedTableHtml: sections.notAllocated,
    summaryTablesHtml: buildCallFollowUpOverviewHtml(input.overview),
  };
}

function buildSummaryMail(
  run: PreparedRun,
  sendingDate: string,
  purchaseMonth: string,
  todayYmd: string
): CallFollowUpBuiltSummaryMail {
  const overview = overviewFor(run);
  const placeholders = buildSummaryPlaceholders({
    companyName: run.companyName,
    sendingDate,
    purchaseMonth,
    todayYmd,
    overview,
  });
  const template = run.templates.summary;
  const subject = renderEmailTemplatePlaceholders(template.subject, placeholders);
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, placeholders);
  return {
    to: template.to,
    cc: template.cc,
    subject,
    html,
    plain: htmlToPlainText(html) || subject,
    overview,
  };
}

// ---------------------------------------------------------------------------
// Preview / test (selected merchant only)
// ---------------------------------------------------------------------------

export class CallFollowUpInputError extends Error {}

export const CALL_FOLLOW_UP_NO_CUSTOMERS_MERCHANT = "No customers for this merchant in the selected month.";
export const CALL_FOLLOW_UP_NO_CUSTOMERS_FIXED = "No customers for the fixed mail in the selected month.";

function noCustomersMessage(group: string): string {
  return group === "fixed" ? CALL_FOLLOW_UP_NO_CUSTOMERS_FIXED : CALL_FOLLOW_UP_NO_CUSTOMERS_MERCHANT;
}

/** Resend refused because the count is now 0 (allocations changed). Kept on the log row. */
export function callFollowUpResendBlockedMessage(group: string): string {
  return `${noCustomersMessage(group).replace(/\.$/, "")} — the allocated count has changed, so this mail cannot be resent.`;
}

/** Card preview: a merchant / fixed mail (with Excel) or the summary mail (no attachment). */
export type CallFollowUpPreviewMail = {
  merchantName: string;
  group: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  plain: string;
  summary: CallFollowUpSummary | null;
  attachment: CallFollowUpBuiltMail["attachment"] | null;
};

export async function previewCallFollowUpMail(input: {
  companyId: string;
  /** Merchant key, the fixed key, or CALL_FOLLOW_UP_SUMMARY_KEY. */
  merchantKey: string;
  purchaseMonth: string;
  /** When set: send only to this address (the logged-in user), never the merchant. */
  testRecipient?: string | null;
}): Promise<{
  mail: CallFollowUpPreviewMail | null;
  /** Set (and nothing sent) when the merchant / fixed mail has a zero Grand Total. */
  noCustomers?: string;
  test?: { ok: boolean; error?: string };
}> {
  if (!isValidMonth(input.purchaseMonth)) throw new CallFollowUpInputError("Pick a valid last purchase month.");

  // Preview / test do not use the Sending date: calls are counted up to today and the
  // Excel is named with today's date. The Sending date is only for the scheduled send.
  const config = await getCallFollowUpMailConfig(input.companyId);
  const todayYmd = formatAppIsoDate(new Date());
  const run = await prepareRun({
    companyId: input.companyId,
    config,
    purchaseMonth: input.purchaseMonth,
    todayYmd,
  });
  let mail: CallFollowUpPreviewMail;
  if (input.merchantKey === CALL_FOLLOW_UP_SUMMARY_KEY) {
    const built = buildSummaryMail(run, todayYmd, input.purchaseMonth, todayYmd);
    mail = {
      merchantName: CALL_FOLLOW_UP_SUMMARY_LABEL,
      group: CALL_FOLLOW_UP_SUMMARY_GROUP,
      to: built.to,
      cc: built.cc,
      subject: built.subject,
      html: built.html,
      plain: built.plain,
      summary: null,
      attachment: null,
    };
  } else {
    const recipient = run.recipients.find((r) => r.key === input.merchantKey);
    if (!recipient) throw new CallFollowUpInputError("Pick a merchant.");
    // Zero Grand Total: no mail would go out, so neither preview nor test.
    if (summaryFor(run, recipient).grandTotal === 0) {
      return { mail: null, noCustomers: noCustomersMessage(recipient.group) };
    }
    mail = await buildMail(run, recipient, todayYmd, input.purchaseMonth, todayYmd);
  }
  if (!input.testRecipient) return { mail };

  const result = await sendStockHealthSummaryEmail({
    toEmails: [input.testRecipient],
    subject: `[TEST] ${mail.subject}`,
    html: `<p style="color:#666;font-size:12px;">Test email — the live mail goes to ${
      mail.to.join(", ") || "(no email set)"
    }${mail.cc.length ? `, CC ${mail.cc.join(", ")}` : ""}.</p>${mail.html}`,
    plain: mail.plain,
    attachments: mail.attachment ? [mail.attachment] : [],
  });
  return { mail, test: { ok: result.success, error: result.success ? undefined : result.message } };
}

/**
 * Email Templates → "Send test mail": real data, using the card's month (or last month) and today
 * as sending date. Merchant template: the first merchant with an email and customers.
 * Fixed template: the ERROR NUMBER / Not Allocated mail. Summary template: all merchants, no attachment.
 */
export async function loadCallFollowUpTemplateTestPlaceholders(
  companyId: string,
  key: string
): Promise<{
  placeholders: CallFollowUpPlaceholderValues;
  attachments: CallFollowUpAttachment[];
} | null> {
  const isFixed = key === CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE.key;
  const isSummary = key === CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE.key;
  if (key !== CALL_FOLLOW_UP_MAIL_TEMPLATE.key && !isFixed && !isSummary) return null;
  const config = await getCallFollowUpMailConfig(companyId);
  const todayYmd = formatAppIsoDate(new Date());
  const purchaseMonth = isValidMonth(config.purchaseMonth)
    ? config.purchaseMonth
    : previousMonth(todayYmd);
  const run = await prepareRun({ companyId, config, purchaseMonth, todayYmd });
  if (isSummary) {
    return {
      placeholders: buildSummaryPlaceholders({
        companyName: run.companyName,
        sendingDate: todayYmd,
        purchaseMonth,
        todayYmd,
        overview: overviewFor(run),
      }),
      attachments: [],
    };
  }
  const hasCustomers = (r: Recipient) => summaryFor(run, r).grandTotal > 0;
  const recipient = isFixed
    ? run.recipients.find((r) => r.group === "fixed")!
    : (run.recipients.find((r) => r.group !== "fixed" && r.to.length > 0 && hasCustomers(r)) ??
      run.recipients.find((r) => r.group !== "fixed" && hasCustomers(r)) ??
      run.recipients.find((r) => r.group !== "fixed") ??
      run.recipients.find((r) => r.group === "fixed")!);
  const summary = summaryFor(run, recipient);
  const { placeholders, attachment } = await buildCallFollowUpPlaceholders({
    companyName: run.companyName,
    merchantName: recipient.name,
    group: recipient.group,
    sendingDate: todayYmd,
    purchaseMonth,
    todayYmd,
    summary,
  });
  return { placeholders, attachments: attachment ? [attachment] : [] };
}

function previousMonth(todayYmd: string): string {
  const [y, m] = todayYmd.split("-").map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Scheduled send
// ---------------------------------------------------------------------------

export type CallFollowUpRunResult = {
  companyId: string;
  status:
    | "skipped_disabled"
    | "skipped_not_today"
    | "skipped_before_time"
    | "skipped_invalid_config"
    | "skipped_locked"
    | "ran";
  sent: number;
  failed: number;
  alreadySent: number;
  noEmail: number;
  /** Zero Grand Total for the month: no mail, no log row. */
  noCustomers: number;
  gaveUp: number;
};

/** A failing merchant is retried on later cron runs, at most this many attempts per sending date. */
const MAX_FAILED_ATTEMPTS = 3;
/** Longer than the cron route's maxDuration (800s). */
const RUN_LOCK_MS = 15 * 60 * 1000;

/**
 * One company: on the Sending date, from the Send time (Asia/Colombo) onward, when Enabled —
 * one mail per merchant with an email + the fixed mail. Already-sent merchants are skipped.
 */
export async function runCallFollowUpMailForCompany(input: {
  companyId: string;
  now?: Date;
}): Promise<CallFollowUpRunResult> {
  const now = input.now ?? new Date();
  const todayYmd = formatAppIsoDate(now);
  const base = {
    companyId: input.companyId,
    sent: 0,
    failed: 0,
    alreadySent: 0,
    noEmail: 0,
    noCustomers: 0,
    gaveUp: 0,
  };
  const config = await getCallFollowUpMailConfig(input.companyId);
  if (!config.enabled) return { ...base, status: "skipped_disabled" };
  if (
    !isValidYmd(config.sendingDate) ||
    !isValidMonth(config.purchaseMonth) ||
    !isValidSendTime(config.sendTime)
  ) {
    return { ...base, status: "skipped_invalid_config" };
  }
  if (config.sendingDate !== todayYmd) return { ...base, status: "skipped_not_today" };
  if (colomboTimeHm(now) < config.sendTime) return { ...base, status: "skipped_before_time" };

  // Only one run per company at a time, so an overlapping cron run never double-sends.
  const lock = await prisma.callFollowUpMailConfig.updateMany({
    where: {
      companyId: input.companyId,
      OR: [{ runLockedUntil: null }, { runLockedUntil: { lt: now } }],
    },
    data: { runLockedUntil: new Date(now.getTime() + RUN_LOCK_MS) },
  });
  if (lock.count === 0) return { ...base, status: "skipped_locked" };

  try {
    return await sendPendingMails({
      companyId: input.companyId,
      config,
      sendingDate: config.sendingDate,
      purchaseMonth: config.purchaseMonth,
      // Calls counted up to the Sending date (= today, checked above).
      todayYmd: config.sendingDate,
      base,
    });
  } finally {
    await prisma.callFollowUpMailConfig.update({
      where: { companyId: input.companyId },
      data: { runLockedUntil: null },
    });
  }
}

async function sendPendingMails(input: {
  companyId: string;
  config: CallFollowUpMailConfigDto;
  sendingDate: string;
  purchaseMonth: string;
  todayYmd: string;
  base: Omit<CallFollowUpRunResult, "status">;
}): Promise<CallFollowUpRunResult> {
  const { companyId, sendingDate, purchaseMonth, todayYmd } = input;
  const logs = await prisma.callFollowUpMailSendLog.findMany({
    // Any source: a successful Resend on the sending day also counts as sent (no duplicate).
    where: { companyId, sendingDate, purchaseMonth, mailKind: "first" },
    select: { merchantKey: true, status: true, source: true },
  });
  const alreadySent = new Set(logs.filter((l) => l.status === "sent").map((l) => l.merchantKey));
  const failedCount = new Map<string, number>();
  for (const log of logs) {
    if (log.status === "failed" && log.source === "cron") failedCount.set(log.merchantKey, (failedCount.get(log.merchantKey) ?? 0) + 1);
  }

  const result: CallFollowUpRunResult = { ...input.base, status: "ran" };
  const run = await prepareRun({ companyId, config: input.config, purchaseMonth, todayYmd });
  // Saved on the first calculation only: follow-up checkbox / days, recipients, first counts.
  const runRow = await ensureCallFollowUpRun({
    companyId,
    sendingDate,
    purchaseMonth,
    followUpEnabled: input.config.followUpEnabled,
    followUpDays: input.config.followUpDays,
    sendTime: input.config.sendTime ?? "00:00",
    recipients: run.recipients,
    rows: overviewRowsByKey(overviewFor(run)),
  });
  for (const recipient of run.recipients) {
    if (recipient.to.length === 0) {
      result.noEmail += 1;
      continue;
    }
    // Zero Grand Total (merchant or fixed mail): no mail, no log row, not a failure.
    if (summaryFor(run, recipient).grandTotal === 0) {
      result.noCustomers += 1;
      continue;
    }
    if (alreadySent.has(recipient.key)) {
      result.alreadySent += 1;
      continue;
    }
    if ((failedCount.get(recipient.key) ?? 0) >= MAX_FAILED_ATTEMPTS) {
      result.gaveUp += 1;
      continue;
    }
    const sent = await sendAndLogMerchantMail({
      companyId,
      run,
      recipient,
      sendingDate,
      purchaseMonth,
      todayYmd,
      source: "cron",
      runId: runRow.id,
    });
    if (sent.ok) result.sent += 1;
    else {
      result.failed += 1;
      // Bell notification once per merchant + sending date (not on every retry).
      if ((failedCount.get(recipient.key) ?? 0) === 0) {
        await notifyCallFollowUpMailFailed({
          companyId,
          logId: sent.logId,
          merchantName: sent.mail.merchantName,
          purchaseMonth,
          sendingDate,
          error: sent.error ?? null,
        }).catch((err) => console.error("Call Follow-up Mail failure notification failed:", err));
      }
    }
  }

  // Summary mail, after the merchant mails: its own retries (same limit), independent of them.
  const summaryFailures = failedCount.get(CALL_FOLLOW_UP_SUMMARY_KEY) ?? 0;
  if (alreadySent.has(CALL_FOLLOW_UP_SUMMARY_KEY)) {
    result.alreadySent += 1;
  } else if (summaryFailures >= MAX_FAILED_ATTEMPTS) {
    result.gaveUp += 1;
  } else if (run.templates.summary.to.length === 0 && summaryFailures > 0) {
    // "No recipients" is logged once; retried when a To is added on the Email Templates screen.
    result.noEmail += 1;
  } else {
    const sent = await sendAndLogSummaryMail({
      companyId,
      run,
      sendingDate,
      purchaseMonth,
      todayYmd,
      source: "cron",
      runId: runRow.id,
    });
    if (sent.ok) result.sent += 1;
    else {
      result.failed += 1;
      if (summaryFailures === 0) {
        await notifyCallFollowUpMailFailed({
          companyId,
          logId: sent.logId,
          merchantName: CALL_FOLLOW_UP_SUMMARY_LABEL,
          purchaseMonth,
          sendingDate,
          error: sent.error ?? null,
        }).catch((err) => console.error("Call Follow-up Summary failure notification failed:", err));
      }
    }
  }
  return result;
}

/** Build the summary mail, send it (template To / CC, no attachment) and write the log row. */
async function sendAndLogSummaryMail(input: {
  companyId: string;
  run: PreparedRun;
  sendingDate: string;
  purchaseMonth: string;
  todayYmd: string;
  source: "cron" | "resend";
  /** Run this mail belongs to (null: logged before runs existed). */
  runId: string | null;
}): Promise<{ ok: boolean; error?: string; logId: string }> {
  const mail = buildSummaryMail(input.run, input.sendingDate, input.purchaseMonth, input.todayYmd);
  let ok = false;
  let error: string | undefined;
  if (mail.to.length === 0) {
    error = "No recipients — set To on Settings → Email Templates → Call Follow-up Summary.";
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
      sendingDate: input.sendingDate,
      purchaseMonth: input.purchaseMonth,
      merchantKey: CALL_FOLLOW_UP_SUMMARY_KEY,
      merchantLabel: CALL_FOLLOW_UP_SUMMARY_LABEL,
      merchantGroup: CALL_FOLLOW_UP_SUMMARY_GROUP,
      status: ok ? "sent" : "failed",
      source: input.source,
      toEmail: mail.to.join(", ").slice(0, 1000) || null,
      ccEmails: mail.cc as Prisma.InputJsonValue,
      subject: mail.subject.slice(0, 500),
      summaryJson: { overview: mail.overview } as unknown as Prisma.InputJsonValue,
      errorSummary: error ?? null,
      runId: input.runId,
      mailKind: "first",
    },
  });
  if (ok && input.runId) {
    // The run's follow-up counts its days from the earliest successful send (any mail).
    await recordCallFollowUpFirstSuccess({ runId: input.runId, sentYmd: input.todayYmd, keys: [], rows: {} });
  }
  return { ok, error, logId: log.id };
}

/** Build one merchant's mail, send it (To / CC / Excel) and write the log row. */
async function sendAndLogMerchantMail(input: {
  companyId: string;
  run: PreparedRun;
  recipient: Recipient;
  sendingDate: string;
  purchaseMonth: string;
  todayYmd: string;
  source: "cron" | "resend";
  /** Run this mail belongs to (null: logged before runs existed). */
  runId: string | null;
}): Promise<{ ok: boolean; error?: string; mail: CallFollowUpBuiltMail; logId: string }> {
  const mail = await buildMail(
    input.run,
    input.recipient,
    input.sendingDate,
    input.purchaseMonth,
    input.todayYmd
  );
  const sendResult = await sendStockHealthSummaryEmail({
    toEmails: mail.to,
    ccEmails: mail.cc,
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
      sendingDate: input.sendingDate,
      purchaseMonth: input.purchaseMonth,
      merchantKey: mail.merchantKey,
      merchantLabel: mail.merchantName,
      merchantGroup: mail.group,
      status: sendResult.success ? "sent" : "failed",
      source: input.source,
      toEmail: mail.to.join(", ").slice(0, 1000) || null,
      ccEmails: mail.cc as Prisma.InputJsonValue,
      subject: mail.subject.slice(0, 500),
      summaryJson: {
        counts: mail.summary.counts,
        grandTotal: mail.summary.grandTotal,
        followUpCount: mail.summary.followUpRows.length,
        attachment: mail.attachment?.fileName ?? null,
      } as Prisma.InputJsonValue,
      errorSummary: error ?? null,
      runId: input.runId,
      mailKind: "first",
    },
  });
  if (sendResult.success && input.runId) {
    // Follow-up compares against the numbers in the mail actually sent (first success only).
    await recordCallFollowUpFirstSuccess({
      runId: input.runId,
      sentYmd: input.todayYmd,
      keys:
        input.recipient.group === "fixed"
          ? [CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY, CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY]
          : [input.recipient.key],
      rows: overviewRowsByKey(overviewFor(input.run)),
    });
  }
  return { ok: sendResult.success, error, mail, logId: log.id };
}

// ---------------------------------------------------------------------------
// Resend (Email Logs → Call Follow-up Mail tab)
// ---------------------------------------------------------------------------

/**
 * Send a logged merchant (or summary) mail again: same merchant and last purchase month, today's data
 * (calls counted up to today; fixed mail Excel named with today's date), To / CC from the current card
 * settings. Writes a new log row with source "resend". No customers any more → refused, and the
 * reason is kept on the clicked row (no Resend there again).
 */
export async function resendCallFollowUpMailFromLog(input: {
  companyId: string;
  logId: string;
}): Promise<{ ok: boolean; error?: string; merchantName?: string }> {
  const log = await prisma.callFollowUpMailSendLog.findFirst({
    where: { id: input.logId, companyId: input.companyId },
    select: { merchantKey: true, purchaseMonth: true, merchantLabel: true, runId: true, mailKind: true },
  });
  if (!log) return { ok: false, error: "Log row not found." };
  if (!isValidMonth(log.purchaseMonth)) return { ok: false, error: "Log row has no valid purchase month." };
  if (log.mailKind === "followup") {
    // Follow-up rows: saved first-mail counts vs today's data (lib/call-follow-up-mail/follow-up.ts).
    const { resendCallFollowUpFollowUpFromLog } = await import("@/lib/call-follow-up-mail/follow-up");
    return resendCallFollowUpFollowUpFromLog({ companyId: input.companyId, logId: input.logId, log });
  }

  const config = await getCallFollowUpMailConfig(input.companyId);
  const todayYmd = formatAppIsoDate(new Date());
  const run = await prepareRun({
    companyId: input.companyId,
    config,
    purchaseMonth: log.purchaseMonth,
    todayYmd,
  });
  if (log.merchantKey === CALL_FOLLOW_UP_SUMMARY_KEY) {
    // No To: sendAndLogSummaryMail logs it as a failed resend, with the reason.
    const sent = await sendAndLogSummaryMail({
      companyId: input.companyId,
      run,
      sendingDate: todayYmd,
      purchaseMonth: log.purchaseMonth,
      todayYmd,
      source: "resend",
      runId: log.runId,
    });
    return { ok: sent.ok, error: sent.error, merchantName: CALL_FOLLOW_UP_SUMMARY_LABEL };
  }
  const recipient = run.recipients.find((r) => r.key === log.merchantKey);
  if (!recipient || recipient.to.length === 0) {
    const error = recipient
      ? `${log.merchantLabel} has no email on the Call Follow-up Mail card.`
      : `${log.merchantLabel} is no longer in the merchant list.`;
    await logCallFollowUpResendFailure(input.logId, error);
    return { ok: false, error };
  }
  if (summaryFor(run, recipient).grandTotal === 0) {
    const reason = callFollowUpResendBlockedMessage(recipient.group);
    await blockCallFollowUpLogResend(input.logId, reason);
    return { ok: false, error: reason };
  }

  const sent = await sendAndLogMerchantMail({
    companyId: input.companyId,
    run,
    recipient,
    sendingDate: todayYmd,
    purchaseMonth: log.purchaseMonth,
    todayYmd,
    source: "resend",
    runId: log.runId,
  });
  return { ok: sent.ok, error: sent.error, merchantName: sent.mail.merchantName };
}
