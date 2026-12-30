/**
 * Call Follow-up Mail: statuses, built-in Email Template and shared constants.
 * Client-safe (no server imports) — the settings card reads these too.
 */

export const CALL_FOLLOW_UP_MAIL_KEY = "call_follow_up_mail";

/** Called statuses, in mail-table order. */
export const CALL_FOLLOW_UP_CALLED_STATUSES = [
  "Interested",
  "Not Interested",
  "Not Interested in call",
  "Not Interested in SMS",
  "Interested-SMS",
  "Contacted",
  "Wrong Number",
  "Black List",
] as const;

/** Not-contacted statuses, in mail-table order. These rows go into the Excel. */
export const CALL_FOLLOW_UP_NOT_CONTACTED_STATUSES = ["Not Responding", "Busy", "N/A"] as const;

/** Summary table rows (before Grand Total). */
export const CALL_FOLLOW_UP_STATUS_ORDER = [
  ...CALL_FOLLOW_UP_CALLED_STATUSES,
  ...CALL_FOLLOW_UP_NOT_CONTACTED_STATUSES,
] as const;

export type CallFollowUpStatus = (typeof CALL_FOLLOW_UP_STATUS_ORDER)[number];

/** Excel rows: still need a call. */
export const CALL_FOLLOW_UP_EXCEL_STATUSES: readonly CallFollowUpStatus[] = [
  "N/A",
  "Not Responding",
  "Busy",
];

export type CallFollowUpMerchantGroup = "online" | "shop" | "fixed";

/** Merchant key of the single fixed-email mail (ERROR NUMBER / not allocated / unlisted). */
export const CALL_FOLLOW_UP_FIXED_KEY = "__fixed__";
export const CALL_FOLLOW_UP_FIXED_LABEL = "ERROR NUMBER & Not Allocated";
/** Fixed-email mail breakdown rows (unlisted merchants follow, one row each). */
export const CALL_FOLLOW_UP_CATEGORY_ERROR_NUMBER = "ERROR NUMBER";
export const CALL_FOLLOW_UP_CATEGORY_NOT_ALLOCATED = "Not Allocated";
export const CALL_FOLLOW_UP_UNLISTED_SUFFIX = " (unlisted merchant)";

/** Salutation of the fixed-email mail ("Dear Team,"). Merchant mails use the merchant name. */
export const CALL_FOLLOW_UP_FIXED_GREETING = "Team";

export const CALL_FOLLOW_UP_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_MAIL_KEY,
  name: "Call Follow-up Mail",
  subject: "Call Follow-up - {{merchantName}} - {{purchaseMonthLabel}} customers ({{sendingDate}})",
  bodyHtml: `<p>Dear {{greetingName}},</p>
<p>Here is the call status of customers allocated to <strong>{{merchantName}}</strong> whose last purchase was in <strong>{{purchaseMonthLabel}}</strong>.
Calls are counted from <strong>{{callWindowFrom}}</strong> to <strong>{{callWindowTo}}</strong>.</p>
{{summaryTableHtml}}
<p>In total, <strong>{{followUpCount}}</strong> customer(s) still need a call from you (N/A, Not Responding and Busy).</p>`,
  placeholders: [
    "companyName",
    "merchantName",
    "greetingName",
    "sendingDate",
    "purchaseMonth",
    "purchaseMonthLabel",
    "callWindowFrom",
    "callWindowTo",
    "grandTotal",
    "followUpCount",
    "summaryTableHtml",
  ],
};

export const CALL_FOLLOW_UP_FIXED_MAIL_KEY = "call_follow_up_mail_fixed";

/** The single fixed-email mail (ERROR NUMBER / Not Allocated / unlisted merchants). */
export const CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_FIXED_MAIL_KEY,
  name: "Call Follow-up Mail - ERROR NUMBER & Not Allocated",
  subject: "Call Follow-up - ERROR NUMBER & Not Allocated - {{purchaseMonthLabel}} customers ({{sendingDate}})",
  bodyHtml: `<p>Dear {{greetingName}},</p>
<p>These customers last purchased in <strong>{{purchaseMonthLabel}}</strong> but are not with a listed merchant,
so they were not in any merchant's Call Follow-up Mail. Here is why each number is here:</p>
{{summaryTableHtml}}
<p>The attached Excel lists all <strong>{{grandTotal}}</strong> number(s) with their category.</p>`,
  placeholders: [
    "companyName",
    "greetingName",
    "sendingDate",
    "purchaseMonth",
    "purchaseMonthLabel",
    "grandTotal",
    "summaryTableHtml",
  ],
};

// ---------------------------------------------------------------------------
// Summary mail (all merchants at a glance, for the heads)
// ---------------------------------------------------------------------------

export const CALL_FOLLOW_UP_SUMMARY_MAIL_KEY = "call_followup_summary";
/** Log row / card dropdown key of the summary mail. */
export const CALL_FOLLOW_UP_SUMMARY_KEY = "__summary__";
export const CALL_FOLLOW_UP_SUMMARY_LABEL = "Call Follow-up Summary";
/** Log row merchantGroup of the summary mail. */
export const CALL_FOLLOW_UP_SUMMARY_GROUP = "summary";
/** NOT ALLOCATED table rows. */
export const CALL_FOLLOW_UP_SUMMARY_ROW_ERROR_NUMBER = "ERROR NUMBER";
export const CALL_FOLLOW_UP_SUMMARY_ROW_NOT_ALLOCATED = "Not allocated";

/** Summary mail: To / CC / subject / body all edited on the Email Templates screen. */
export const CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_SUMMARY_MAIL_KEY,
  name: "Call Follow-up Summary",
  subject: "Call Follow-up Summary - {{purchaseMonthLabel}} customers ({{sendingDate}})",
  bodyHtml: `<p>Dear Team,</p>
<p>Here is the call status of all merchants for customers whose last purchase was in <strong>{{purchaseMonthLabel}}</strong>.
Calls are counted from <strong>{{callWindowFrom}}</strong> to <strong>{{callWindowTo}}</strong>.</p>
{{onlineTableHtml}}
{{shopTableHtml}}
{{notAllocatedTableHtml}}`,
  placeholders: [
    "companyName",
    "sendingDate",
    "purchaseMonth",
    "purchaseMonthLabel",
    "callWindowFrom",
    "callWindowTo",
    "onlineTableHtml",
    "shopTableHtml",
    "notAllocatedTableHtml",
    "summaryTablesHtml",
  ],
};

/** Run snapshot keys of the two NOT ALLOCATED rows (the fixed-email mail = both together). */
export const CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY = "__fixed__:error_number";
export const CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY = "__fixed__:not_allocated";

// ---------------------------------------------------------------------------
// Follow-up mails (N days after the first mail; first-mail counts vs today)
// ---------------------------------------------------------------------------

export const CALL_FOLLOW_UP_FOLLOWUP_MAIL_KEY = "call_follow_up_mail_followup";
export const CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_KEY = "call_follow_up_mail_fixed_followup";
export const CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_KEY = "call_followup_summary_followup";
export const CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_LABEL = "Call Follow-up Summary (Follow-up)";
export const CALL_FOLLOW_UP_DEFAULT_FOLLOWUP_DAYS = 14;

const FOLLOWUP_PLACEHOLDERS = [
  "companyName",
  "merchantName",
  "greetingName",
  "purchaseMonth",
  "purchaseMonthLabel",
  "firstMailDate",
  "followUpDate",
  "callWindowFrom",
  "callWindowTo",
  "firstGrandTotal",
  "followUpGrandTotal",
  "followUpCount",
  "comparisonTableHtml",
];

/** Merchant follow-up (no attachment): To / CC = the run's merchant recipients (saved with the run). */
export const CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_FOLLOWUP_MAIL_KEY,
  name: "Call Follow-up Mail - Follow-up",
  subject: "Re: Call Follow-up - {{merchantName}} - {{purchaseMonthLabel}} customers ({{firstMailDate}})",
  bodyHtml: `<p>Dear {{greetingName}},</p>
<p>This is a follow-up on the Call Follow-up Mail sent on <strong>{{firstMailDate}}</strong> for customers allocated to
<strong>{{merchantName}}</strong> whose last purchase was in <strong>{{purchaseMonthLabel}}</strong>.
Calls are now counted from <strong>{{callWindowFrom}}</strong> to <strong>{{callWindowTo}}</strong>.</p>
{{comparisonTableHtml}}
<p>In total, <strong>{{followUpCount}}</strong> customer(s) still need a call from you as of {{followUpDate}} (N/A, Not Responding and Busy).</p>`,
  placeholders: FOLLOWUP_PLACEHOLDERS,
};

/** Fixed-email follow-up (ERROR NUMBER / Not Allocated / unlisted): call-status comparison too. */
export const CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_KEY,
  name: "Call Follow-up Mail - ERROR NUMBER & Not Allocated - Follow-up",
  subject: "Re: Call Follow-up - ERROR NUMBER & Not Allocated - {{purchaseMonthLabel}} customers ({{firstMailDate}})",
  bodyHtml: `<p>Dear {{greetingName}},</p>
<p>This is a follow-up on the mail sent on <strong>{{firstMailDate}}</strong> for customers who last purchased in
<strong>{{purchaseMonthLabel}}</strong> but are not with a listed merchant (ERROR NUMBER, Not Allocated and unlisted merchants).
Calls are now counted from <strong>{{callWindowFrom}}</strong> to <strong>{{callWindowTo}}</strong>.</p>
{{comparisonTableHtml}}
<p>The attached Excel lists the <strong>{{followUpCount}}</strong> number(s) that still need a call (N/A, Not Responding, Busy).</p>`,
  placeholders: FOLLOWUP_PLACEHOLDERS,
};

/** Summary follow-up: To / CC / subject / body all on the Email Templates screen. */
export const CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE = {
  key: CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_KEY,
  name: "Call Follow-up Summary - Follow-up",
  subject: "Re: Call Follow-up Summary - {{purchaseMonthLabel}} customers ({{firstMailDate}})",
  bodyHtml: `<p>Dear Team,</p>
<p><strong>Last purchase month: {{purchaseMonthLabel}}</strong></p>
<p>Follow-up of all merchants: counts on the first mail (<strong>{{firstMailDate}}</strong>) compared with today
(<strong>{{followUpDate}}</strong>). Calls are now counted from <strong>{{callWindowFrom}}</strong> to <strong>{{callWindowTo}}</strong>.</p>
{{onlineTableHtml}}
{{shopTableHtml}}
{{notAllocatedTableHtml}}`,
  placeholders: [
    "companyName",
    "purchaseMonth",
    "purchaseMonthLabel",
    "firstMailDate",
    "followUpDate",
    "callWindowFrom",
    "callWindowTo",
    "onlineTableHtml",
    "shopTableHtml",
    "notAllocatedTableHtml",
    "summaryTablesHtml",
  ],
};
