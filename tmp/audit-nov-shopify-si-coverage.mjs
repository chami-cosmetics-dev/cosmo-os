/**
 * Nov Shopify/web Cosmo orders vs ERP Sales Invoice linkage.
 * Usage: node scripts/with-env.mjs cosmo-prod node tmp/audit-nov-shopify-si-coverage.mjs
 *        node scripts/with-env.mjs vault node tmp/audit-nov-shopify-si-coverage.mjs
 */
import { PrismaClient } from "@prisma/client"
import { writeFileSync } from "node:fs"

const FROM = process.env.AUDIT_FROM || "2026-11-01"
const TO = process.env.AUDIT_TO || "2026-11-30"
const prisma = new PrismaClient()

async function main() {
  const from = new Date(`${FROM}T00:00:00.000+05:30`)
  const to = new Date(`${TO}T23:59:59.999+05:30`)
  const companies = await prisma.company.findMany({ select: { id: true, name: true } })
  const out = []

  for (const company of companies) {
    const rows = await prisma.$queryRaw`
      SELECT
        COUNT(*)::bigint AS total,
        COUNT(*) FILTER (
          WHERE "sourceName" IN ('web', 'shopify', 'manual')
             OR coalesce("shopifyOrderId", '') <> ''
        )::bigint AS shopifyish,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR coalesce("shopifyOrderId", '') <> '')
            AND coalesce("erpnextInvoiceId", '') <> ''
            AND lower(coalesce("erpnextInvoiceId", '')) NOT IN ('pending', 'pending_approval', 'skipped', 'n/a')
        )::bigint AS with_erp_si,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR coalesce("shopifyOrderId", '') <> '')
            AND (
              coalesce("erpnextInvoiceId", '') = ''
              OR lower(coalesce("erpnextInvoiceId", '')) IN ('pending', 'pending_approval')
            )
            AND lower(trim(coalesce("financialStatus", ''))) NOT IN ('voided', 'refunded', 'cancelled')
            AND "fulfillmentStage"::text IN ('invoice_complete', 'delivery_complete', 'dispatched')
        )::bigint AS delivered_missing_si,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR coalesce("shopifyOrderId", '') <> '')
            AND coalesce("erpnextSyncError", '') <> ''
        )::bigint AS erp_sync_error,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR coalesce("shopifyOrderId", '') <> '')
            AND "fulfillmentStage"::text = 'invoice_complete'
        )::bigint AS invoice_complete,
        COUNT(*) FILTER (
          WHERE "sourceName" = 'erpnext'
        )::bigint AS erp_pos_source
      FROM "Order"
      WHERE "companyId" = ${company.id}
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
    `

    const sampleMissing = await prisma.$queryRaw`
      SELECT
        coalesce(o.name, o."orderNumber") AS ref,
        o."orderNumber",
        o."shopifyOrderId",
        o."sourceName",
        o."fulfillmentStage"::text AS stage,
        o."financialStatus",
        o."erpnextInvoiceId",
        left(coalesce(o."erpnextSyncError", ''), 180) AS sync_error,
        o."totalPrice",
        o."createdAt",
        cl.name AS location
      FROM "Order" o
      LEFT JOIN "CompanyLocation" cl ON cl.id = o."companyLocationId"
      WHERE o."companyId" = ${company.id}
        AND o."createdAt" >= ${from}
        AND o."createdAt" <= ${to}
        AND (o."sourceName" IN ('web', 'shopify', 'manual') OR coalesce(o."shopifyOrderId", '') <> '')
        AND o."fulfillmentStage"::text IN ('invoice_complete', 'delivery_complete', 'dispatched')
        AND lower(trim(coalesce(o."financialStatus", ''))) NOT IN ('voided', 'refunded', 'cancelled')
        AND (
          coalesce(o."erpnextInvoiceId", '') = ''
          OR lower(coalesce(o."erpnextInvoiceId", '')) IN ('pending', 'pending_approval')
        )
      ORDER BY o."createdAt" ASC
      LIMIT 50
    `

    const byStage = await prisma.$queryRaw`
      SELECT
        "fulfillmentStage"::text AS stage,
        COUNT(*)::bigint AS count,
        COUNT(*) FILTER (
          WHERE coalesce("erpnextInvoiceId", '') <> ''
            AND lower(coalesce("erpnextInvoiceId", '')) NOT IN ('pending', 'pending_approval', 'skipped', 'n/a')
        )::bigint AS with_si
      FROM "Order"
      WHERE "companyId" = ${company.id}
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
        AND ("sourceName" IN ('web', 'shopify', 'manual') OR coalesce("shopifyOrderId", '') <> '')
      GROUP BY 1
      ORDER BY COUNT(*) DESC
    `

    out.push({
      company: company.name,
      stats: Object.fromEntries(
        Object.entries(rows[0]).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v]),
      ),
      byStage: byStage.map((r) => ({
        stage: r.stage,
        count: Number(r.count),
        with_si: Number(r.with_si),
      })),
      sampleDeliveredMissingSi: sampleMissing.map((r) => ({
        ...r,
        totalPrice: r.totalPrice != null ? Number(r.totalPrice) : null,
      })),
    })
  }

  console.log(JSON.stringify(out, null, 2))
  const path = `tmp/audit-nov-shopify-si-coverage-${Date.now()}.json`
  writeFileSync(path, JSON.stringify({ from: FROM, to: TO, generatedAt: new Date().toISOString(), out }, null, 2))
  console.log("Wrote", path)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
