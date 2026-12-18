import type { EmailTemplateDefinition } from "@/lib/email-templates/catalog";
import { trustShopBrand } from "@/lib/trustshop-brand";
export const MERCHANT_REVIEW_REPORT_KEY = "merchant_reviews_summary";
export const MERCHANT_REVIEW_REPORT_TEMPLATE: EmailTemplateDefinition = {
  key: MERCHANT_REVIEW_REPORT_KEY,
  name: "Website reviews — Tuesday MTD and month-end summary",
  subject: `{{monthName}} {{periodLabel}} Summary of ${trustShopBrand().storeName} Website Reviews as of {{asOfDate}}`,
  bodyHtml: `<p>Please find attached the <strong>{{monthName}} {{periodLabel}} Summary of Website Reviews as of {{asOfDate}}</strong> for your reference.</p>
<p>This report covers <strong>{{periodStart}} to {{periodEnd}}</strong>. The overnight count cutoff is <strong>{{cutoff}}</strong> (Sri Lanka time).</p>
{{summaryTableHtml}}
<p style="font-size:12px;color:#666">{{countNote}}</p>`,
  recipients: "", ccRecipients: "",
  placeholders: ["monthName", "periodLabel", "asOfDate", "periodStart", "periodEnd", "cutoff", "summaryTableHtml", "countNote"],
  builtin: true, automated: true,
};
