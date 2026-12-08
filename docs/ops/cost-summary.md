# Cosmo OS full-ops cost summary

Finance workbook: [cost-summary.xlsx](./cost-summary.xlsx)

Tracks **plan**, **monthly vs annual**, and **compute** (cores / Neon CU, RAM, storage) for Cosmo OS, Vault OS share, Cosmo ERP01/ERP02, and billed integrations.

**Do not put secrets, connection strings, API keys, or invoice PDFs in this doc or the workbook.**

## Totals

Edit dollar amounts only in the spreadsheet (`LineItems` yellow cells). Category rollups and grand totals live on the `Summary` sheet.

| Period | Amount |
|--------|--------|
| Monthly | See `Summary!B12` (Grand total) |
| Annual | See `Summary!C12` (Grand total) |

Until invoices are filled, `AmountPerCycle` is `0` with Status `needs_invoice` — that is **not** a confirmed free plan.

## Vendor inventory

| Service | Product / resource | Owner | Plan | Cycle | Compute (cores / CU) | RAM | Storage / volume | Status |
|---------|-------------------|-------|------|-------|----------------------|-----|------------------|--------|
| Neon | Postgres: vault | Vault | *(fill)* | monthly | *(fill CU min–max)* | *(fill)* | *(fill)* | needs_invoice |
| Neon | Postgres: cosmo-dev | Cosmo | *(fill)* | monthly | *(fill)* | *(fill)* | *(fill)* | needs_invoice |
| Neon | Postgres: cosmo-prod | Cosmo | *(fill)* | monthly | *(fill)* | *(fill)* | *(fill)* | needs_invoice |
| Vercel | Cosmo OS Next.js app | Cosmo | *(fill)* | monthly | n/a (serverless) | n/a | *(fill if relevant)* | needs_invoice |
| Vercel | Vault OS Next.js app | Vault | *(fill)* | monthly | n/a (serverless) | n/a | *(fill if relevant)* | needs_invoice |
| Vercel Blob | Legacy blob (read-only) | Shared | *(fill)* | monthly | n/a | n/a | *(fill)* | needs_invoice |
| Cloudinary | Primary media + private storage | Shared | *(fill)* | monthly | n/a | n/a | *(fill)* | needs_invoice |
| Auth0 | Cosmo OS tenant(s) | Cosmo | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Auth0 | Vault OS tenant(s) | Vault | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Cloudflare R2 | Encrypted backup dumps | Shared | *(fill)* | monthly | n/a | n/a | *(fill)* | needs_invoice |
| Maileroo | Transactional + backup alerts | Shared | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Frappe Cloud | Cosmo ERP01 (`cosmetics-lk-01`) | ERP1 | *(fill)* | monthly | *(cores)* | *(GB)* | *(disk)* | needs_invoice |
| Frappe Cloud | Cosmo ERP02 (`cosmetics-lk-02`) | ERP2 | *(fill)* | monthly | *(cores)* | *(GB)* | *(disk)* | needs_invoice |
| Shopify | Cosmetics.lk store + webhooks | Cosmo | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Hutch SMS | POS / invoice SMS | Shared | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| CityPak | Courier API | Cosmo | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| GitHub Actions | Nightly backup dump workflow | Shared | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Expo / EAS | Cosmo Rider mobile builds | Cosmo | *(fill)* | monthly | n/a | n/a | n/a | needs_invoice |
| Supplier Portal | Separate host/DB (if any) | Shared | *(fill)* | monthly | *(fill)* | *(fill)* | *(fill)* | needs_invoice |

Supplier Portal is **out of this repo**. Include on the Cosmo/Vault invoice only if shared; otherwise track separately.

## Neon compute

Three company projects (see [README.md](../../README.md)): **vault**, **cosmo-dev**, **cosmo-prod** — region `aws-ap-southeast-1`.

Detail sheet in the workbook: `NeonDetail`.

| Project | Owner | Plan tier | History retention (days) | CU min | CU max | RAM (GB) | Storage (GB) | Branches | Suspend timeout (s) |
|---------|-------|-----------|--------------------------|--------|--------|----------|--------------|----------|---------------------|
| vault | Vault | *(fill)* | *(fill; Launch ~7 / Scale ~30 per DR)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* |
| cosmo-dev | Cosmo | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* |
| cosmo-prod | Cosmo | *(fill)* | *(fill; set to plan max)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* | *(fill)* |

Notes:

- Neon autoscales compute; enter **CU min–max** (and RAM if shown in console). Rough guide: 1 CU ≈ 1 vCPU + ~4 GB RAM.
- History / rewind window guidance: [backup-disaster-recovery.md](./backup-disaster-recovery.md).
- Connected Neon MCP in some agent setups may be a **personal free org**, not company vault/cosmo — always verify against the company Neon console.

## Workbook formulas

On `LineItems`, enter the **invoice charge for one billing period** in `AmountPerCycle`:

- `MonthlyCost = IF(BillingCycle="annual", AmountPerCycle/12, AmountPerCycle)`
- `AnnualCost = IF(BillingCycle="annual", AmountPerCycle, AmountPerCycle*12)`

`Summary` uses `SUMIF` by category: Neon, Hosting, Media, Auth, ERP, Comms, Other.

Status values: `confirmed` | `estimate` | `needs_invoice`.

## Refresh checklist

1. **Neon** (company org): plan tier, CU min/max, storage, history retention, monthly vs annual → `NeonDetail` then Neon rows on `LineItems`.
2. **Vercel**: team plan + Blob overage for Cosmo and Vault.
3. **Frappe Cloud**: ERP01 + ERP02 plan, cores, RAM, disk, cycle.
4. **Cloudinary**, **Auth0**, **Cloudflare R2**, **Maileroo** invoices.
5. **Shopify**, **Hutch SMS**, **CityPak**, **GitHub Actions** (if billed), **Expo / EAS** (if paid).
6. Set Status to `confirmed` when `AmountPerCycle` matches an invoice; use `estimate` only for labeled public list prices.
7. Never commit secrets or raw invoice files to git.

## Related

- [backup-disaster-recovery.md](./backup-disaster-recovery.md) — Neon rewind, R2 dumps, media stores
- [hutch-erp-sms-cooldown.md](../hutch-erp-sms-cooldown.md) — Hutch SMS on ERP01/ERP02
