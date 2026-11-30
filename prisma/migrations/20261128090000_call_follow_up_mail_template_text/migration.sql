-- Call Follow-up Mail: data only (no schema change). Updates saved Email Templates so they match the
-- new defaults. Templates never saved use the code defaults and are not touched.

-- 1) Merchant mails no longer have an Excel: replace the "attached Excel" sentence with the total
--    that still needs a call. The fixed-email templates keep their Excel sentence.
UPDATE "EmailTemplate"
SET "bodyHtml" = regexp_replace(
      "bodyHtml",
      '<p>\s*The attached Excel lists[^<]*<strong>\{\{followUpCount\}\}</strong>[^<]*</p>',
      '<p>In total, <strong>{{followUpCount}}</strong> customer(s) still need a call from you (N/A, Not Responding and Busy).</p>',
      'g'
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'call_follow_up_mail'
  AND "bodyHtml" ~ 'The attached Excel lists';

UPDATE "EmailTemplate"
SET "bodyHtml" = regexp_replace(
      "bodyHtml",
      '<p>\s*The attached Excel lists[^<]*<strong>\{\{followUpCount\}\}</strong>[^<]*</p>',
      '<p>In total, <strong>{{followUpCount}}</strong> customer(s) still need a call from you as of {{followUpDate}} (N/A, Not Responding and Busy).</p>',
      'g'
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'call_follow_up_mail_followup'
  AND "bodyHtml" ~ 'The attached Excel lists';

-- 2) Summary mails: the ONLINE / SHOP / NOT ALLOCATED headings now come with their table
--    placeholders (so an empty ONLINE or SHOP is left out entirely); drop the separate headings.
UPDATE "EmailTemplate"
SET "bodyHtml" = regexp_replace("bodyHtml", '<h3>(ONLINE|SHOP|NOT ALLOCATED)</h3>\s*', '', 'g'),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" IN ('call_followup_summary', 'call_followup_summary_followup')
  AND "bodyHtml" ~ '<h3>(ONLINE|SHOP|NOT ALLOCATED)</h3>';
