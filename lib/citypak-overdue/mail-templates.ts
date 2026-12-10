export const CITYPAK_FOLLOW_UP_MAIL_TEMPLATE = {
  key: "citypak_overdue_follow_up_daily",
  name: "CityPak overdue — deliver / return (4.30 pm)",
  subject: "CityPak overdue packages — {{reportDate}}",
  bodyHtml: `<p>Dear CityPak Team,</p>
{{deliverSectionHtml}}
{{returnSectionHtml}}
<p>Best regards,<br/>{{companyName}}</p>`,
  recipients: "customerservice@citypak.lk, nelumi.dias@citypak.lk",
  ccRecipients: "irush.cosmetics@outlook.com, harshanad.cosmetics@outlook.com",
  placeholders: ["companyName", "reportDate", "deliverSectionHtml", "returnSectionHtml"],
};

export const CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE = {
  key: "citypak_overdue_details_change_daily",
  name: "CityPak overdue — customer details change (4.30 pm)",
  subject: "Customer Details Updated — {{reportDate}}",
  bodyHtml: `<p>Dear Stores Team,</p>
<p>The customers below have requested a change to their contact number and/or delivery address. The new details are shown below. Please take the necessary action and coordinate with CityPak to ensure delivery to the updated details.</p>
{{detailsTableHtml}}
<p>Best regards,<br/>{{companyName}}</p>`,
  recipients: "irush.cosmetics@outlook.com, harshanad.cosmetics@outlook.com, shenuka.cosmetics@outlook.com",
  /** The merchants who made the changes are added to CC automatically. */
  ccRecipients: "",
  placeholders: ["companyName", "reportDate", "detailsTableHtml"],
};
