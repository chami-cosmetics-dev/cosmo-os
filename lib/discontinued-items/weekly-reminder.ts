/**
 * Item Drafting weekly reminder (every Monday 10:00 AM Asia/Colombo): what is still waiting in
 * Purchasing Approval and in Shopify Draft. Sent only when at least one of the two has work; when
 * both are empty nothing is mailed and the Item Drafting dashboard shows a yellow note to
 * managers instead. Pure, client-safe.
 */

export type WeeklyReminderCounts = {
  /** Purchasing Approval, Waiting: no ERP disabled yet (the hold is over). */
  waiting: number;
  /** Purchasing Approval, Pending: disabled in one ERP only. */
  pending: number;
  /** Of Pending: still to disable in ERP 1 / ERP 2. */
  pendingErp1Left: number;
  pendingErp2Left: number;
  /** Shopify Draft: approved, not drafted yet. */
  shopifyDraft: number;
};

export const EMPTY_WEEKLY_REMINDER_COUNTS: WeeklyReminderCounts = {
  waiting: 0,
  pending: 0,
  pendingErp1Left: 0,
  pendingErp2Left: 0,
  shopifyDraft: 0,
};

export function purchasingTotal(counts: WeeklyReminderCounts): number {
  return counts.waiting + counts.pending;
}

/** Work on either side → the mail goes; none on both → no mail, a yellow note on the dashboard. */
export function hasWeeklyReminderWork(counts: WeeklyReminderCounts): boolean {
  return purchasingTotal(counts) + counts.shopifyDraft > 0;
}

/** Send log part (Email Logs → Stock Mails); mailDate = the Monday, "YYYY-MM-DD". */
export const WEEKLY_REMINDER_LOG_PART = "discontinued_weekly_reminder";

/** Built-in Email Template (Settings → Email Templates): subject / body / To / CC. */
export const WEEKLY_REMINDER_MAIL_TEMPLATE = {
  key: "discontinued_weekly_reminder",
  name: "Item Drafting weekly reminder",
  subject: "Item Drafting reminder - {{reportDate}}",
  bodyHtml: `{{introHtml}}
{{purchasingHtml}}
{{shopifyHtml}}
{{noteHtml}}`,
  placeholders: [
    "companyName",
    "reportDate",
    "generatedAt",
    "purchasingCount",
    "shopifyDraftCount",
    "introHtml",
    "purchasingHtml",
    "shopifyHtml",
    "noteHtml",
  ],
};

const TEXT = "#0f172a";
const MUTED = "#64748b";
const BORDER = "#cbd5e1";
const HEAD_BG = "#17365d";
const FONT = "Arial,Helvetica,sans-serif";

function n(value: number): string {
  return value.toLocaleString("en-US");
}

const items = (count: number) => `${n(count)} ${count === 1 ? "item" : "items"}`;

const p = (html: string) =>
  `<p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:${TEXT};font-family:${FONT};">${html}</p>`;
const cell = `border:1px solid ${BORDER};padding:6px 10px;font-size:13px;color:${TEXT};font-family:${FONT};`;
const head = `border:1px solid ${HEAD_BG};padding:6px 10px;font-size:13px;color:#ffffff;background-color:${HEAD_BG};text-align:left;font-family:${FONT};`;
const heading = (text: string) =>
  `<p style="margin:14px 0 6px;font-size:15px;font-weight:bold;color:${TEXT};font-family:${FONT};">${text}</p>`;

const NOTE =
  "Counts are as of now. Open Discontinued Items → Item Drafting to act on them. Reminder sent every Monday at 10:00 AM while anything is waiting.";

type ReminderParts = {
  intro: { html: string; plain: string };
  purchasing: { html: string; plain: string };
  shopify: { html: string; plain: string };
};

function parts(counts: WeeklyReminderCounts): ReminderParts {
  const total = purchasingTotal(counts);

  const intro = {
    html: p("This is your Monday reminder of the discontinued items waiting for action in Item Drafting."),
    plain: "This is your Monday reminder of the discontinued items waiting for action in Item Drafting.",
  };

  let purchasing: ReminderParts["purchasing"];
  if (total === 0) {
    const text = "No items are waiting for a decision in Purchasing Approval.";
    purchasing = { html: `${heading("Purchasing Approval")}${p(text)}`, plain: `Purchasing Approval\n${text}` };
  } else {
    const rows: Array<[string, number]> = [["Waiting (not disabled in any ERP yet)", counts.waiting]];
    if (counts.pending > 0) {
      rows.push(["Pending (disabled in one ERP only)", counts.pending]);
      if (counts.pendingErp1Left > 0) rows.push(["   still to disable in ERP 1", counts.pendingErp1Left]);
      if (counts.pendingErp2Left > 0) rows.push(["   still to disable in ERP 2", counts.pendingErp2Left]);
    }
    const shown = rows;
    const body = shown
      .map(([label, count]) => {
        const sub = label.startsWith("   ");
        const text = label.trim();
        return `<tr><td style="${cell}${sub ? `padding-left:26px;color:${MUTED};` : ""}">${text}</td><td style="${cell}text-align:right;">${n(count)}</td></tr>`;
      })
      .join("");
    const lead = `<strong>${items(total)}</strong> ${total === 1 ? "is" : "are"} waiting for a decision in Purchasing Approval.`;
    purchasing = {
      html: `${heading("Purchasing Approval")}${p(lead)}
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 14px;">
<tr><th style="${head}">Category</th><th style="${head}text-align:right;">Items</th></tr>
${body}
<tr><td style="${cell}font-weight:bold;background-color:#f1f5f9;">Total</td><td style="${cell}text-align:right;font-weight:bold;background-color:#f1f5f9;">${n(total)}</td></tr>
</table>`,
      plain: [
        "Purchasing Approval",
        `${items(total)} ${total === 1 ? "is" : "are"} waiting for a decision.`,
        ...shown.map(([label, count]) => `${label} | ${count}`),
        `Total | ${total}`,
      ].join("\n"),
    };
  }

  let shopify: ReminderParts["shopify"];
  if (counts.shopifyDraft === 0) {
    const text = "Shopify Draft: still nothing to draft right now.";
    shopify = { html: `${heading("Shopify Draft")}${p("Still nothing to draft right now.")}`, plain: text };
  } else {
    const text = `${items(counts.shopifyDraft)} ${counts.shopifyDraft === 1 ? "is" : "are"} approved and waiting to be drafted in Shopify.`;
    shopify = {
      html: `${heading("Shopify Draft")}${p(`<strong>${items(counts.shopifyDraft)}</strong> ${counts.shopifyDraft === 1 ? "is" : "are"} approved and waiting to be drafted in Shopify.`)}`,
      plain: `Shopify Draft\n${text}`,
    };
  }
  return { intro, purchasing, shopify };
}

/** The template's placeholder values; the default body is {{introHtml}} {{purchasingHtml}} {{shopifyHtml}} {{noteHtml}}. */
export function weeklyReminderPlaceholders(
  counts: WeeklyReminderCounts,
  extra: { companyName?: string; reportDate?: string; generatedAt?: string } = {},
): Record<string, string> {
  const built = parts(counts);
  return {
    companyName: extra.companyName ?? "",
    reportDate: extra.reportDate ?? "",
    generatedAt: extra.generatedAt ?? "",
    purchasingCount: n(purchasingTotal(counts)),
    shopifyDraftCount: n(counts.shopifyDraft),
    introHtml: built.intro.html,
    purchasingHtml: built.purchasing.html,
    shopifyHtml: built.shopify.html,
    noteHtml: `<p style="margin:0 0 4px;font-size:12px;line-height:1.5;color:${MUTED};font-family:${FONT};">${NOTE}</p>`,
  };
}

/** Plain-text twin of the mail. */
export function weeklyReminderPlain(counts: WeeklyReminderCounts): string {
  const built = parts(counts);
  return [built.intro.plain, "", built.purchasing.plain, "", built.shopify.plain, "", NOTE].join("\n");
}

/** Send-log status of a Monday that had nothing to send (no mail went out). */
export const WEEKLY_REMINDER_SKIPPED_STATUS = "skipped";

/** "2026-12-21" → "21.12.2026". */
export function dottedDate(ymd: string): string {
  return `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}`;
}

/** The yellow note on the Item Drafting dashboard (managers) after a Monday with both sides empty. */
export function weeklyReminderSkippedMessage(ymd: string): string {
  return `Purchasing Approval and Shopify Draft both have no pending work, so this Monday's (${dottedDate(ymd)}) reminder mail was not sent.`;
}

/** Why the log row says no mail went out. */
export const WEEKLY_REMINDER_SKIPPED_REASON =
  "No mail sent: Purchasing Approval and Shopify Draft both had no pending work.";
