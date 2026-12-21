# Meta Ads Reports

Cosmo only: Reports → Meta Ads Reports, directly below Sales Report. No new database tables, migrations, persisted mappings, caches, schedules, history or generated-file storage. Requests read Meta live, read current product prices from the user's company-scoped Cosmetics.lk Shopify catalog, and build the workbook in memory. The static `template.xlsx` is a data-cleared copy of the supplied November workbook, retaining its headers and styles.

## Configuration

Set server-side variables in the Cosmo deployment:

- `META_ACCESS_TOKEN`: System User token with `ads_read` and account access.
- `META_AD_ACCOUNT_ID`: one account ID or comma-separated authorised account IDs. `act_` is normalized once.
- `META_API_VERSION`: defaults to `v27.0`.
- `META_APP_ID`: retained for identifying the configured Meta app; not needed in Insights requests.
- `META_APP_SECRET`: when configured, every request includes an HMAC-SHA256 `appsecret_proof`. Required if enforced by the app.

Examples are in `.env.example`, `.env.cosmo-dev.example` and `.env.cosmo-prod.example`. Never use `NEXT_PUBLIC_` credentials. Grant `reports.meta_ads.read` and `reports.meta_ads.generate` through the existing permission system. Admin defaults include both. Advertising data is retrieved directly from the account IDs configured in `META_AD_ACCOUNT_ID`. There is no Business Portfolio discovery or business-management functionality.

## Reporting contract

- Four independent Insights levels: account, campaign, ad set, ad. Stable IDs are used for hierarchy, deduplication and metadata retrieval. Zero-spend campaign, ad-set and ad rows are excluded from category sheets and Raw Data. Direct Meta summary totals remain unchanged. No active-status filter is applied.
- Metadata uses direct `GET /{object-id}` calls with at most four concurrent requests. It does not use the multi-object `ids` parameter, which the configured Meta API rejects in v26.0+. Code-100 failures expose a credential-redacted explanation rather than suggesting every failure is a date-range problem.
- Results indicators take precedence; supported optimization/destination metadata is the fallback. Mixed or uncertain campaign categories stay in Raw Data and account-wide Monthly Summary, with named warnings.
- Each category's overall row uses a filtered account-level query, preserving deduplicated reach. Campaign/ad-set rows use their own Insights, never summed ad reach. CPC, CTR, CPM and frequency are ratios at the correct level.
- Monthly Summary uses calendar-month account-level queries through the selected report end date. A custom start date affects the five category sheets and Raw Data, while historical months always start on the first. Partial final months are labelled.
- Attribution uses `use_unified_attribution_setting=true`, without breakdowns or forced attribution windows. Live values can differ from an earlier Ads Manager export because of attribution or later updates.
- Currency and timezone come from the account. Currency headings change for non-LKR accounts; no conversion occurs.
- Product prices are prefilled from `ProductItem.price` in the authenticated company's Cosmetics.lk location. Match ad creative product URLs/variant IDs first, then exact SKU or product title. No fuzzy-name matches or new persisted mappings. For multiple linked products, including links in alternate ad text, use the arithmetic average of their current selling prices. Each distinct Shopify product counts once; Excel comments list the products and prices. Conflicting variant prices and incomplete matches remain blank with named warnings; prices stay editable. Only LKR reports receive the local LKR prices. These are current synced selling prices, not historical prices. Ad sales formulas are `Price × Website purchases`, separate from Meta-attributed revenue. Cached formula results populate sales immediately; Excel recalculates after edits. Subtotals remain blank until every child sales cell is numeric, preventing incomplete prices from implying a complete sales figure.
- The seven original sheets, header rows, blank Raw Data columns, widths, styles and monthly layout are retained. Summary month labels include the year. Metadata IDs and reporting limitations are cell comments, not extra sheets.
- The endpoint streams progress followed by a base64 workbook to the browser for a direct `.xlsx` download; it does not store a job or output file. Failed required requests never emit a completed workbook. Disconnects/timeouts cancel further retrieval.
- Requests have bounded retries/backoff and timeouts; auth/permission errors are not retried. Pagination follows cursors on the fixed Graph host, not external next URLs. Data-limit/time-out failures can use Meta asynchronous reporting, polled only within the current request. This creates a Meta report run, not an ad mutation. Jobs exceeding the 270-second request budget fail with a smaller-range instruction.

## Verified metric mappings and remaining limitations

New messaging contacts uses `unique_actions[onsite_conversion.messaging_first_reply].value`. Messaging contacts uses `unique_actions[onsite_conversion.total_messaging_connection].value`. Do not use the same identifiers from `actions`: those are repeatable event counts and differ from the export. Live November reconciliation matched all 42 contact cells across the 21 matched campaign rows, including blanks. Product Boosting Nov 26 returned 2,015 new and 2,347 total unique contacts, matching the supplied export; event counts were 2,043 and 2,557. Category totals continue to use their own filtered account query, never sums of child contact counts. Supermetrics' October 2024 changelog also confirms the rename from New messaging conversations to New messaging contacts.

Raw Data Results reads Meta's `results[].indicator` and its default-attribution `values[].value`. Cost per result uses the matching `cost_per_result` indicator; reach is cost per 1,000 people, not cost per person. Overlapping attribution windows and multiple result types are not summed. Results for profile visits, ThruPlays, On-Meta purchases and post engagements are included with their own labels even when their campaign falls outside the five category sheets. Unknown indicators retain their API identifier as the label. A returned indicator without a value stays blank.

Results (initial) remains blank. The public Insights reference has no verified equivalent, both tested `initial_results` and `results_initial` fields were rejected by v27.0, and the supplied export's entire column is blank. Do not substitute ordinary Results or first-conversion attribution without evidence that it is the same measure.

Website purchases use `offsite_conversion.fb_pixel_purchase`; website adds-to-cart use `offsite_conversion.fb_pixel_add_to_cart`. Instant-form leads use `onsite_conversion.lead_grouped`; Facebook likes use `like`, never reactions. Raw Data Results ROAS follows `result_values_performance_indicator` only when its `action_values` identifier matches the result indicator, dividing that exact monetary value by spend independently of editable prices. Missing or mismatched values remain blank. The Website Purchases sheet still uses website purchase ROAS. Missing action entries are treated as unavailable, not confirmed zero. API-provided literal zeros remain zero. Optional fields rejected explicitly by Meta are omitted and reported as warnings.

Warnings are shown after generation and copied into Excel comments. Unknown campaign expenditure is included in Monthly Summary and Raw Data, but excluded from the five category sheets.

## Verification

### Scheduled email

In Cosmo, configure **Settings → Email Templates → Meta Ads — Tuesday report (10:30am Sri Lanka)** and save To/CC recipients. The subject and body support `{{periodStart}}`, `{{periodEnd}}` and `{{sendDate}}`. Blank To recipients leave the schedule inactive for that company.

`/api/cron/meta-ads-report-email` runs Tuesdays at 05:00 UTC (10:30 Asia/Colombo), authenticated with `CRON_SECRET`. It generates and attaches the same seven-sheet Excel report as the manual download, using `META_AD_ACCOUNT_ID` directly and company-scoped Cosmo/Shopify pricing. Multiple configured ad accounts produce separate attachments. Generation begins at the scheduled time; delivery follows generation.

The cutoff is the send date minus three calendar days, inclusive: the 21st sends the 1st–18th. The range starts in the cutoff's month, so an email on December 1 covers November 1–28. Monthly Summary includes that month and the preceding five months. Test-send generates a real attachment using the test date minus three days, even outside Tuesday's schedule.

Only delivery metadata is saved in the existing mail log table under `meta_ads_weekly_report`; no advertising data or Excel files are stored. The company/date/key reservation prevents duplicate cron sends. Generation failures can be retried on the same Tuesday by invoking the authenticated cron endpoint; uncertain deliveries are not automatically retried. A process interrupted during preparation or delivery remains reserved and needs operator inspection before any retry. No database migration is needed. Meta and Maileroo credentials must be configured on the deployed server; this template and sender are not available in Vault OS.

Run `npx vitest run lib/meta-ads` for mocked API, permissions, pagination, rate limiting, expired tokens, optional fields, async reporting, date ranges, exact metrics, hierarchy, editable prices, formulas and template tests. Do not require a full production build for this feature's routine checks.

Live API acceptance requires configured credentials. No Meta credentials were configured in the local Cosmo environment at implementation time. The supplied November exports can validate layouts and reference sums, but cannot validate undocumented action mappings or live token permissions. No live retrieval is claimed until that check is performed.

Subsequent targeted live checks successfully read one campaign, one ad set and one advertisement through the corrected direct-object metadata loader. This verifies the metadata fix, not full-report live acceptance.

Official references consulted:
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account/insights
- https://developers.facebook.com/docs/marketing-api/reference/ads-action-stats/
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/best-practices
- https://docs.supermetrics.com/docs/facebook-ads-updates (October 2024 contact-name change)
