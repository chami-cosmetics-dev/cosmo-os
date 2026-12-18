/**
 * Newly Added Priority Review as an Email Template (Settings → Email Templates): key, default
 * Subject / Body and placeholders. Plain strings only — the generated parts come from
 * lib/newly-added-review/mail-html.ts and drop into the {{…Html}} placeholders.
 * To / CC come from the saved template (none by default, so nothing is sent until someone adds them).
 */

export const NEWLY_ADDED_PRIORITY_REVIEW_KEY = "newly_added_priority_review";

/** Same placeholders for both mails. */
const PLACEHOLDERS = [
  "companyName",
  "reportMonth",
  "generatedAt",
  "needsCheckCount",
  "allNewlyAddedCount",
  "openingHtml",
  "decisionTableHtml",
  "sheetsHtml",
  "notesHtml",
];

export const NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE = {
  key: NEWLY_ADDED_PRIORITY_REVIEW_KEY,
  name: "Newly Added Priority Review",
  subject: "Newly Added Priority Review - {{reportMonth}}",
  bodyHtml: `{{openingHtml}}
{{decisionTableHtml}}
{{sheetsHtml}}
{{notesHtml}}`,
  placeholders: PLACEHOLDERS,
};

/** The mid-month follow-up: what changed since the first mail + the items still waiting. Own Subject / Body; live sends use the review template's To / CC. */
export const NEWLY_ADDED_PRIORITY_FOLLOW_UP_KEY = "newly_added_priority_follow_up";

export const NEWLY_ADDED_PRIORITY_FOLLOW_UP_TEMPLATE = {
  key: NEWLY_ADDED_PRIORITY_FOLLOW_UP_KEY,
  name: "Newly Added Priority Review - Follow-up",
  subject: "Follow-up: Newly Added Priority Review - {{reportMonth}}",
  bodyHtml: `{{openingHtml}}
{{changesHtml}}
{{decisionTableHtml}}
{{sheetsHtml}}
{{notesHtml}}`,
  placeholders: [...PLACEHOLDERS, "changesHtml", "changedCount"],
};

export const NEWLY_ADDED_MAIL_TEMPLATES = {
  review: NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE,
  follow_up: NEWLY_ADDED_PRIORITY_FOLLOW_UP_TEMPLATE,
};
