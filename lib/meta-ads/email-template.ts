import type { EmailTemplateDefinition } from "@/lib/email-templates/catalog";

export const META_ADS_REPORT_EMAIL_KEY = "meta_ads_weekly_report";
const PREVIOUS_BODY = "<p>Please find attached the Meta Ads report for <strong>{{periodStart}} to {{periodEnd}}</strong>.</p>";
export const META_ADS_REPORT_EMAIL_TEMPLATE: EmailTemplateDefinition = {
  key: META_ADS_REPORT_EMAIL_KEY,
  name: "Meta Ads — Tuesday report (10:30am Sri Lanka)",
  subject: "Meta Ads Report — {{periodStart}} to {{periodEnd}}",
  bodyHtml: `<p>Dear Team,</p>${PREVIOUS_BODY}`,
  recipients: "",
  ccRecipients: "",
  placeholders: ["periodStart", "periodEnd", "sendDate"],
  builtin: true,
  automated: true,
};

/** Upgrade saved copies of the original default without replacing custom wording. */
export function normalizeMetaAdsEmailBody(body: string) {
  return !body.trim() || body.trim() === PREVIOUS_BODY ? META_ADS_REPORT_EMAIL_TEMPLATE.bodyHtml : body;
}
