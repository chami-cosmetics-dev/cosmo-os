# Google shops in Cosmo OS

The workspace starts at `/dashboard/google-shops`. Google shops starts fresh in Cosmo: no Supabase records, saved scans, reports, settings, credentials, usage counters or images are imported. Connect Google accounts through Google shops → Connect (`/dashboard/google-shops/connect`) and choose the locations to enable. The former Settings URL redirects here. Existing reviews, posts and performance are read directly from Google for the connected profiles; starting fresh does not remove Google-side content. Disconnect clears the local credentials and keeps the location records. Reconnect using the same Google email.

Cosmo's default permission sync registers `google_shops.read`, `google_shops.manage` (includes read, scans, publishing, reports and AI) and `settings.google_shops` (account and location administration). Assign these through existing roles. Google shops is shared across Cosmo companies. Vault denies entry to pages and APIs.

The feature screens and server services use TypeScript, with shared payload contracts in `types.ts`. Screens use Cosmo's UI controls, theme tokens, loading states and `notify` for action feedback. Spreadsheet report colors remain specific to the report design.

CTA links are edited only in Create Post → Manage CTAs. Connect manages account authorization and location availability; saving a location there does not change its existing CTA link. Cancelling CTA edits discards the unsaved drafts. AI prompts remain separate for post generation and review replies.

Settings and editing panels use Cosmo's shared Dialog with focus containment, viewport-bounded scrolling and busy-state dismissal protection. Switches use the shared Switch control; selection uses keyboard-accessible checkboxes. Multi-line choice cards grow with their contents, toolbars wrap, and wide report/scan tables scroll within their panels. Native controls follow the page's color scheme. Fixed spreadsheet and rank-map colors are preserved.

Daily overview buckets use local calendar dates so Colombo midnight is not moved to the previous UTC day. Interrupted or rate-limited scans save completed points, mark unrequested points explicitly and refund their reserved API calls. A partial result stops any remaining keyword scans and opens the saved heatmap. This does not guarantee recovery after a process crash or database outage.

Places response-body read/parse failures are saved as failed points and still count as attempted calls. Location and post setup loaders distinguish successful empty results from failed or malformed responses and provide retry states. Post settings stay unavailable until the complete initial settings load succeeds; review prompts and customer-dump settings likewise cannot be saved from failed-load defaults. Report inputs and related actions are locked while saving, loading or uploading, and mutation feedback uses Cosmo's shared notifications. A failed report-history read blocks saving rebuilt reports until history can be loaded, while a complete frozen snapshot remains usable.

Review Counter distinguishes failed provider requests from successful zero counts. Incomplete review or performance results cannot be saved, updated or exported; the report API also validates completeness and location coverage. Existing snapshots open without provider requests and retain their stored baseline, counts and performance values even if other reports change. Editing manual cells updates their dependent values; Refresh review counts explicitly rebuilds against current data. Snapshot XLSX exports retain frozen values (including blanks), while rebuilt reports retain the live calculation formulas. There is no automatic historical-report cleanup.

Overview includes the saved-scan count, average scan rank/top-three coverage and recent heatmap links alongside GBP performance. The scan panel has separate loading/failure handling, and New scan follows the existing manage permission. Connection actions use `notify`, while connection discovery and OAuth status remain visible in Google shops → Connect. This page keeps the existing `settings.google_shops` permission; no role reassignment is needed. The Google OAuth callback remains `/api/google-shops/auth/callback`.

## Local migration

`prisma/migrations/20261224090000_google_shops/migration.sql` adds seven tables and one connection status enum. This schema migration is still required for a fresh installation; it creates the feature's tables without importing source data. Connections have unique Google emails. Locations reference a connection and are unique by connection and Google location, with an enabled/display-name index. Scans and review reports have IDs and creation indexes. Report periods are dates. Settings use a key and JSON value. Budgets use one monthly primary key and four counters. Images have unique public IDs and URLs plus a creation index. Starting fresh does not reset any records already created in Cosmo.

Read-only history check before generating SQL on 24 December 2026 used PostgreSQL to read `_prisma_migrations` after Prisma CLI encountered a Windows TLS error. Each database contained the 266 existing local migration names, with zero unfinished entries. This comparison checked names and completion only.

| Target | Completed | Additional history |
| --- | ---: | --- |
| cosmo-dev | 276 | Common Cosmo entries plus 20260424090000_add_report_download_logs |
| cosmo-prod | 279 | Common Cosmo entries plus 20260630130000_add_location_erp_warehouses, 20260701050000_repair_order_cancel_fields, 20260921090000_add_store_stock_transfers, 20260921103000_rename_store_stock_transfer_approval_to_confirmation |
| vault | 269 | 20260701050000_repair_order_cancel_fields, 20260531000000_add_erpnext_instance, 20260531000001_add_erpnext_instance_id_to_location |

Common Cosmo history absent from this checkout

```text
20260321061415_init
20260424170000_add_audit_logs
20260428143000_add_contact_secondary_identifiers
20260428170000_add_merchant_order_reviews
20260430120000_add_complaints
20260507120000_add_sample_free_issue_send_later_date
20260507130000_add_user_mre_codes
20260507131500_rename_mre_codes_to_mer_codes
20260507133000_drop_user_mer_codes
```

## Configuration

Use the target's existing `DATABASE_URL`, `DIRECT_URL` and `CLOUDINARY_URL`. Register the new Google Web client with the exact callback `https://<cosmo-host>/api/google-shops/auth/callback`. Set `GOOGLE_REDIRECT_URI` to this callback, `NEXT_PUBLIC_SITE_URL` to its origin, and supply `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Check consent, offline access and Business Profile project approval for Account Management, Business Information, My Business reviews/posts and Business Profile Performance.

Set `GOOGLE_MAPS_API_KEY` for server Places (New) and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` for the browser map, restricted to the Cosmo websites. Set `GEMINI_API_KEY` and `GEMINI_MODEL` (default gemini-2.5-flash for post and review generation). Verify billing and model availability. Text and Nearby each have a 5,000-call monthly application limit. Rank-only text calls are counted without a cap. The server rejects over-limit requests. Usage is recorded from activity in Cosmo. The live chat assistant has been removed. No source Supabase configuration is needed.

New image uploads use the existing Cloudinary account and trigger cleanup of up to 100 tracked assets older than seven days in `cosmo-os/google-shops/posts/`. Cleanup only runs after a new upload and only covers Google Shops images. Image posts can be scheduled up to six days from upload. Old Supabase images are not copied.

## Manual rollout

The following commands are manual rollout instructions, not application startup tasks. Run from the repository root. Check pending SQL before deploy because Prisma deploy applies every pending migration. Resolve any history differences with the database owner. Back up the destination and verify restore before production. No data import, reset or source-app shutdown is required.

```powershell
npm run db:status:cosmo-dev
npm run db:deploy:cosmo-dev
npm run db:generate
```

In dev, connect a Google account, select locations and configure prompts, post buttons and customer-dump settings in Cosmo. Confirm empty scan/report history for a new installation, then create and reopen a scan and report. After dev verification, repeat the schema rollout against production.

```powershell
npm run db:status:cosmo-prod
npm run db:deploy:cosmo-prod
```

Deploy with the target environment. Connect one Google account, confirm refresh, location discovery, reviews, performance, a saved heatmap, report load/export, public image retrieval and permission boundaries. Use an approved test listing for external replies, scheduling and publishing. Check Google's actual scheduled publication time. The shared migration directory also serves Vault. Keep Google credentials and feature runtime access scoped to Cosmo.

If application rollback is necessary, preserve the new tables and database backup. Reconcile Google-side posts or replies separately; reverting application code does not undo those external actions.
