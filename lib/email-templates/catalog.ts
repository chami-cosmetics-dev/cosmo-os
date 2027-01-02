/**
 * Built-in email template keys + defaults.
 * Companies can also create custom keys for future mails.
 */

import {
  CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE,
  CITYPAK_FOLLOW_UP_MAIL_TEMPLATE,
} from "@/lib/citypak-overdue/mail-templates";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { MERCHANT_REVIEW_REPORT_TEMPLATE } from "@/lib/merchant-review-report-email-template";
import { META_ADS_REPORT_EMAIL_TEMPLATE, META_ADS_REPORT_EMAIL_KEY } from "@/lib/meta-ads/email-template";

import {
  STOCK_AVAILABILITY_STATUS_WEEKLY_TEMPLATE,
  STOCK_HEALTH_WEEKLY_SUMMARY_TEMPLATE,
} from "@/lib/stock-health/mail-templates";
import { ACTIVE_AGAIN_MAIL_TEMPLATE } from "@/lib/discontinued-items/active-again-mail-template";
import { WEEKLY_REMINDER_MAIL_TEMPLATE } from "@/lib/discontinued-items/weekly-reminder";
import { NEWLY_ADDED_PRIORITY_FOLLOW_UP_TEMPLATE, NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE } from "@/lib/newly-added-review/mail-templates";
import {
  CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE,
  CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE,
} from "@/lib/call-follow-up-mail/constants";

export const EMAIL_TEMPLATE_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;

export type EmailTemplateDefinition = {
  key: string;
  name: string;
  subject: string;
  bodyHtml: string;
  recipients: string;
  ccRecipients: string;
  /** Shown in settings UI — keep placeholder names stable. */
  placeholders: string[];
  builtin: boolean;
  /** When true, cron/job may send this template automatically. */
  automated?: boolean;
};

export const STOCK_PRICE_MISSING_DAILY_KEY = "stock_price_missing_daily";
export const RESIGNATION_NOTICE_KEY = "resignation_notice";
export const GRN_PENDING_DAILY_KEY = "grn_pending_daily";
export const LEGACY_GRN_PENDING_BODY_HTML = `<p>Here are the pending GRN statuses as of <strong>{{reportDate}}</strong>.</p>
{{summaryTableHtml}}
<p style="color:#666;font-size:12px;margin-top:24px;">
  The full GRN report is attached as an Excel file.
</p>`;
export const RECEIVABLE_DELIVERY_PAYMENT_PENDING_DAILY_KEY = "receivable_delivery_payment_pending_daily";
export const RECEIVABLE_NOT_DISPATCHED_DAILY_KEY = "receivable_not_dispatched_daily";
export const RECEIVABLE_DELIVERY_INCOMPLETE_DAILY_KEY = "receivable_delivery_incomplete_daily";
export const RECEIVABLE_OPERATIONS_SUMMARY_DAILY_KEY = "receivable_operations_summary_daily";
export const SUPPLIER_PAYABLE_OUTSTANDING_DAILY_KEY = "supplier_payable_outstanding_daily";
export const MARGIN_ISSUES_DAILY_KEY = "margin_issues_daily";
export const INVENTORY_AGEING_DAILY_KEY = "inventory_ageing_daily";
export const PRICE_UPDATE_ANNOUNCEMENT_KEY = "price_update_announcement";
export const PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE: EmailTemplateDefinition = {
  key: PRICE_UPDATE_ANNOUNCEMENT_KEY,
  name: "Purchasing — Price Updates",
  subject: "Price update: {{requestTitle}} — {{companyName}}",
  bodyHtml: `<p>A price update has been submitted for <strong>{{companyName}}</strong>.</p>
<p><strong>{{requestTitle}}</strong> ({{requestId}})</p>
<p>Submitted by {{submittedBy}} on {{submittedAt}}.</p>
<p>Reason: {{reason}}</p>
{{summaryTableHtml}}
<p><strong>Selected outlets</strong></p>
{{outletsTableHtml}}
<p>Purchasing must verify the ERP prices. Merchants then create supplier-specific sticker batches for their outlets, and Stores prints and sends them. Merchants confirm completion in Purchasing → Price Updates.</p>`,
  recipients: "",
  ccRecipients: "",
  placeholders: ["companyName", "requestTitle", "requestId", "submittedBy", "submittedAt", "reason", "itemCount", "outletCount", "summaryTableHtml", "outletsTableHtml"],
  builtin: true,
  automated: true,
};

const STOCK_PRICE_MISSING_PLACEHOLDERS = [
  "companyName",
  "reportDate",
  "generatedAt",
  "itemCount",
  "erp1Label",
  "erp2Label",
  "erp1Count",
  "erp2Count",
  "erp1MissingStandardCount",
  "erp1MissingOgfCount",
  "erp1MissingBothCount",
  "erp2MissingStandardCount",
  "erp2MissingOgfCount",
  "erp2MissingBothCount",
  "erp1TableHtml",
  "erp2TableHtml",
  "standardMismatchCount",
  "standardMismatchTableHtml",
];

const STOCK_PRICE_MISSING_SUBJECT =
  "{{reportDate}} — Selling price gaps ({{itemCount}}: ERP1 {{erp1Count}}, ERP2 {{erp2Count}}) · std mismatch {{standardMismatchCount}}";

export const COSMO_STOCK_PRICE_MISSING_TEMPLATE: EmailTemplateDefinition = {
  key: STOCK_PRICE_MISSING_DAILY_KEY,
  name: "Stock — selling price missing",
  subject: STOCK_PRICE_MISSING_SUBJECT,
  bodyHtml: `<p>Daily report for <strong>{{companyName}}</strong>.</p>
<p>Generated: <strong>{{generatedAt}}</strong> (Colombo)</p>
<p>
  Every item needs <strong>Standard Selling</strong>.
  ERP1 OGF only for <strong>Cerave</strong>.
  ERP2 OGF for all brands except Acnes, Hada Labo, Jovees, Keune, lipIce, Melano CC, Olay, Palmers, Savol, wella, ZGTS, Sebamed, Cerave.
  OGF skipped when OSF has no OGF/USP/LWK ROP (item not allowed at OGF).
  VAT - Selling is optional and not used.
</p>

<p><strong>1) {{erp1Label}} (ERP1)</strong></p>
<ul>
  <li>Total: {{erp1Count}}</li>
  <li>Standard missing only: {{erp1MissingStandardCount}}</li>
  <li>OGF missing only: {{erp1MissingOgfCount}}</li>
  <li>Both missing: {{erp1MissingBothCount}}</li>
</ul>
{{erp1TableHtml}}

<p><strong>2) {{erp2Label}} (ERP2)</strong></p>
<p>VAT and Discontinue Product Priority items excluded (live from ERP).</p>
<ul>
  <li>Total: {{erp2Count}}</li>
  <li>Standard missing only: {{erp2MissingStandardCount}}</li>
  <li>OGF missing only: {{erp2MissingOgfCount}}</li>
  <li>Both missing: {{erp2MissingBothCount}}</li>
</ul>
{{erp2TableHtml}}

<p><strong>3) Standard Selling mismatch (ERP1 vs ERP2)</strong></p>
<p>Same SKU, both ERPs have Standard Selling, rates differ.</p>
<ul>
  <li>Total: {{standardMismatchCount}}</li>
</ul>
{{standardMismatchTableHtml}}

<p style="color:#666;font-size:12px;margin-top:24px;">
  Cosmo OS automated report.
  Standard Selling required for all.
  ERP1: OGF only Cerave. ERP2: OGF skip list Acnes, Hada Labo, Jovees, Keune, lipIce, Melano CC, Olay, Palmers, Savol, wella, ZGTS, Sebamed, Cerave.
  OGF only when OSF has OGF/USP/LWK ROP.
  ERP1/ERP2 exclude Discontinue; ERP2 also excludes Vat. Excel attached (ERP1, ERP2, standard-price mismatch).
</p>`,
  recipients: "asitha@cosmetics.lk",
  ccRecipients:
    "ruvindya.cosmetics@outlook.com, irush.cosmetics@outlook.com, ndilrukshi.cosmetics@outlook.com, harshanad.cosmetics@outlook.com, hpg.inoka@gmail.com",
  placeholders: STOCK_PRICE_MISSING_PLACEHOLDERS,
  builtin: true,
  automated: true,
};

/** Vault OS: Standard Selling only (no OGF list). Supplement catalog, ERP1 SV / ERP2 Origins+AE. */
export const VAULT_STOCK_PRICE_MISSING_TEMPLATE: EmailTemplateDefinition = {
  key: STOCK_PRICE_MISSING_DAILY_KEY,
  name: "Stock — selling price missing",
  subject: STOCK_PRICE_MISSING_SUBJECT,
  bodyHtml: `<p>Daily report for <strong>{{companyName}}</strong>.</p>
<p>Generated: <strong>{{generatedAt}}</strong> (Colombo)</p>
<p>
  Every supplement item with stock needs <strong>Standard Selling</strong>
  on ERP1 (SupplementVault.lk) and ERP2 (Origins / AE).
  OGF is not used on Vault OS.
  VAT - Selling is optional and not used.
</p>

<p><strong>1) {{erp1Label}} (ERP1)</strong></p>
<ul>
  <li>Total: {{erp1Count}}</li>
  <li>Standard missing only: {{erp1MissingStandardCount}}</li>
  <li>OGF missing only: {{erp1MissingOgfCount}}</li>
  <li>Both missing: {{erp1MissingBothCount}}</li>
</ul>
{{erp1TableHtml}}

<p><strong>2) {{erp2Label}} (ERP2)</strong></p>
<p>Discontinue Product Priority items excluded (live from ERP).</p>
<ul>
  <li>Total: {{erp2Count}}</li>
  <li>Standard missing only: {{erp2MissingStandardCount}}</li>
  <li>OGF missing only: {{erp2MissingOgfCount}}</li>
  <li>Both missing: {{erp2MissingBothCount}}</li>
</ul>
{{erp2TableHtml}}

<p><strong>3) Standard Selling mismatch (ERP1 vs ERP2)</strong></p>
<p>Same SKU, both ERPs have Standard Selling, rates differ.</p>
<ul>
  <li>Total: {{standardMismatchCount}}</li>
</ul>
{{standardMismatchTableHtml}}

<p style="color:#666;font-size:12px;margin-top:24px;">
  Vault OS automated report.
  Standard Selling required for all supplement items with stock.
  ERP1/ERP2 exclude Discontinue.
  Excel attached (ERP1, ERP2, standard-price mismatch).
</p>`,
  recipients:
    "asitha@cosmetics.lk, buddhima.cosmetics@outlook.com, kavindu.cosmetic@gmail.com",
  ccRecipients: "",
  placeholders: STOCK_PRICE_MISSING_PLACEHOLDERS,
  builtin: true,
  automated: true,
};

export function stockPriceMissingBuiltinTemplate(): EmailTemplateDefinition {
  return isVaultOsDeployment()
    ? VAULT_STOCK_PRICE_MISSING_TEMPLATE
    : COSMO_STOCK_PRICE_MISSING_TEMPLATE;
}

export const BUILTIN_EMAIL_TEMPLATES: EmailTemplateDefinition[] = [
  ...(!isVaultOsDeployment() ? [META_ADS_REPORT_EMAIL_TEMPLATE] : []),
  ...(!isVaultOsDeployment() ? [PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE] : []),
  MERCHANT_REVIEW_REPORT_TEMPLATE,
  {
    key: INVENTORY_AGEING_DAILY_KEY,
    name: "Inventory ageing daily summary",
    subject: "Inventory ageing summary — {{reportDate}}",
    bodyHtml: `<p>Inventory ageing summary for <strong>{{companyName}}</strong> on <strong>{{reportDate}}</strong>.</p>{{summaryTableHtml}}{{warningHtml}}<p>The full item ageing report is attached as an Excel file.</p>`,
    recipients: "", ccRecipients: "", placeholders: ["companyName", "reportDate", "summaryTableHtml", "warningHtml"], builtin: true, automated: true,
  },
  {
    key: RESIGNATION_NOTICE_KEY,
    name: "Resignation Notice",
    subject: "Staff Resignation: {{staffName}}",
    bodyHtml: `<p>This is to inform you that the following staff member has resigned and the offboarding process has been completed.</p>
<ul>
<li><strong>Name:</strong> {{staffName}}</li>
<li><strong>Resignation date:</strong> {{resignationDate}}</li>
<li><strong>Reason:</strong> {{reason}}</li>
<li><strong>Employee number:</strong> {{employeeNumber}}</li>
<li><strong>Department:</strong> {{department}}</li>
<li><strong>Designation:</strong> {{designation}}</li>
<li><strong>Location:</strong> {{location}}</li>
</ul>`,
    recipients: "",
    ccRecipients: "",
    placeholders: [
      "staffName",
      "resignationDate",
      "reason",
      "employeeNumber",
      "department",
      "designation",
      "location",
    ],
    builtin: true,
  },
  stockPriceMissingBuiltinTemplate(),
  {
    key: GRN_PENDING_DAILY_KEY,
    name: "GRN pending daily report",
    subject: "GRNs needing action — {{reportDate}} ({{total}})",
    bodyHtml: "{{reportHtml}}",
    recipients: "",
    ccRecipients: "",
    placeholders: [
      "companyName",
      "reportDate",
      "generatedAt",
      "notHandedOver",
      "notValued",
      "awaitingReceive",
      "pricingReview",
      "grnNotReceived",
      "marginApproval",
      "paymentApproval",
      "paymentPending",
      "total",
      "summaryTableHtml",
      "reportHtml",
    ],
    builtin: true,
    automated: true,
  },
  ...[
    [RECEIVABLE_DELIVERY_PAYMENT_PENDING_DAILY_KEY, "Finance receivable summary", "Finance receivable summary — {{reportDate}}", "Finance receivable summary"],
    [RECEIVABLE_NOT_DISPATCHED_DAILY_KEY, "Receivable — invoice created, not dispatched", "Invoice created, not dispatched — {{reportDate}}", "Invoice created, not dispatched"],
    [RECEIVABLE_DELIVERY_INCOMPLETE_DAILY_KEY, "Receivable — dispatched, delivery incomplete", "Dispatched, delivery incomplete — {{reportDate}}", "Dispatched, delivery incomplete"],
    [RECEIVABLE_OPERATIONS_SUMMARY_DAILY_KEY, "Receivable operations summary", "Receivable operations summary — {{reportDate}}", "Receivable operations summary"],
  ].map(([key, name, subject, label]) => ({
    key,
    name,
    subject,
    bodyHtml: `<p><strong>${label}</strong> report for <strong>{{reportDate}}</strong>.</p>{{summaryTableHtml}}<p>The Excel report is attached.</p>`,
    recipients: "",
    ccRecipients: "",
    placeholders: ["companyName", "reportDate", "generatedAt", "summaryTableHtml", "rowCount", "totalValue"],
    builtin: true,
    automated: true,
  })),
  {
    key: SUPPLIER_PAYABLE_OUTSTANDING_DAILY_KEY,
    name: "Supplier payable outstanding",
    subject: "Supplier payable outstanding — {{reportDate}}",
    bodyHtml: `<p>Supplier payable outstanding report for <strong>{{reportDate}}</strong>.</p>{{summaryTableHtml}}`,
    recipients: "",
    ccRecipients: "",
    placeholders: ["companyName", "reportDate", "generatedAt", "summaryTableHtml", "supplierCount", "lineCount"],
    builtin: true,
    automated: true,
  },
  {
    key: MARGIN_ISSUES_DAILY_KEY,
    name: "Margin issues daily report",
    subject: "Margin issues report — {{reportDate}}",
    bodyHtml: `<p>Margin issues report for <strong>{{companyName}}</strong> on <strong>{{reportDate}}</strong>.</p>
<p>Latest submitted purchase invoice cost compared with the ERP Standard Selling price list. The report includes margin bands by product priority and ROP fulfillment against current company-wide stock.</p>
{{summaryTableHtml}}
<p style="color:#666;font-size:12px;margin-top:24px;">The full SKU workings are attached as an Excel file.</p>`,
    recipients: "",
    ccRecipients: "",
    placeholders: ["companyName", "reportDate", "generatedAt", "summaryTableHtml", "skuCount", "stockAvailable"],
    builtin: true,
    automated: true,
  },
  ...[CITYPAK_FOLLOW_UP_MAIL_TEMPLATE, CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE].map((t) => ({
    ...t,
    builtin: true,
    automated: true,
  })),
  // Stock Health weekly mails: Monday (Stock Availability Status) and Tuesday (Weekly Summary).
  // The tables fill the {{…Html}} placeholders; no recipients until someone adds them.
  // Newly Added Priority Review: first Tuesday of each month; its follow-up on the 15th, weekend → Monday (generated parts fill {{…Html}}).
  // Discontinued Items: weekly "active again" mail (day / time set on Item Drafting); Monday 10:00 AM Item Drafting reminder.
  // Call Follow-up Mail: subject / body here; To / CC per merchant come from its own card.
  // Call Follow-up Summary: subject / body / To / CC all here (no card fields).
  // Follow-ups: merchant / fixed use the run's To / CC; the summary follow-up uses its own To / CC here.
  ...[STOCK_AVAILABILITY_STATUS_WEEKLY_TEMPLATE, STOCK_HEALTH_WEEKLY_SUMMARY_TEMPLATE, NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE, NEWLY_ADDED_PRIORITY_FOLLOW_UP_TEMPLATE, ACTIVE_AGAIN_MAIL_TEMPLATE, WEEKLY_REMINDER_MAIL_TEMPLATE, CALL_FOLLOW_UP_MAIL_TEMPLATE, CALL_FOLLOW_UP_FIXED_MAIL_TEMPLATE, CALL_FOLLOW_UP_SUMMARY_MAIL_TEMPLATE, CALL_FOLLOW_UP_FOLLOWUP_MAIL_TEMPLATE, CALL_FOLLOW_UP_FIXED_FOLLOWUP_MAIL_TEMPLATE, CALL_FOLLOW_UP_SUMMARY_FOLLOWUP_MAIL_TEMPLATE].map((t) => ({
    ...t,
    recipients: "",
    ccRecipients: "",
    builtin: true,
    automated: true,
  })),
];

export function builtinTemplateByKey(key: string): EmailTemplateDefinition | undefined {
  if (key === META_ADS_REPORT_EMAIL_KEY && isVaultOsDeployment()) return undefined;
  if (key === PRICE_UPDATE_ANNOUNCEMENT_KEY && isVaultOsDeployment()) return undefined;
  if (key === STOCK_PRICE_MISSING_DAILY_KEY) return stockPriceMissingBuiltinTemplate();
  return BUILTIN_EMAIL_TEMPLATES.find((t) => t.key === key);
}

export function isValidEmailTemplateKey(key: string): boolean {
  return EMAIL_TEMPLATE_KEY_RE.test(key);
}
