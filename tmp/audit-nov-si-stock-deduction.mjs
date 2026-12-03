/**
 * Audit Nov 2026 Sales Invoices vs Stock Ledger Entry deductions
 * across every ErpnextInstance in the loaded DATABASE_URL.
 *
 * Usage:
 *   node scripts/with-env.mjs cosmo-prod node tmp/audit-nov-si-stock-deduction.mjs
 *   node scripts/with-env.mjs vault node tmp/audit-nov-si-stock-deduction.mjs
 */
import { PrismaClient } from "@prisma/client"
import { writeFileSync } from "node:fs"

const FROM = process.env.AUDIT_FROM || "2026-11-01"
const TO = process.env.AUDIT_TO || "2026-11-30"
const DETAIL_LIMIT = Number(process.env.AUDIT_DETAIL_LIMIT || 40)
const CONCURRENCY = Number(process.env.AUDIT_CONCURRENCY || 8)
const PAGE = 500

const prisma = new PrismaClient()

const str = (v) => String(v ?? "").trim()
const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round3 = (n) => Math.round(n * 1000) / 1000

async function mapPool(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return out
}

async function erpList(cfg, doctype, fields, filters, { pageSize = PAGE, orderBy = "creation asc" } = {}) {
  const all = []
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({
      fields: JSON.stringify(fields),
      filters: JSON.stringify(filters),
      limit_start: String(offset),
      limit_page_length: String(pageSize),
      order_by: orderBy,
    })
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = await fetch(`${cfg.baseUrl}/api/resource/${encodeURIComponent(doctype)}?${params}`, {
          headers: {
            Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(45000),
        })
        if (!res.ok) {
          const text = await res.text()
          const err = new Error(`${doctype} ${res.status}: ${text.slice(0, 200)}`)
          if (![408, 429, 502, 503, 504].includes(res.status)) throw err
          throw Object.assign(err, { retryable: true })
        }
        const json = await res.json()
        const page = Array.isArray(json.data) ? json.data : []
        all.push(...page)
        if (page.length < pageSize) return all
        break
      } catch (e) {
        const retryable = e instanceof TypeError || e?.name === "TimeoutError" || e?.retryable
        if (!retryable || attempt === 4) throw e
        await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)))
      }
    }
  }
}

async function erpGet(cfg, doctype, name) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(
        `${cfg.baseUrl}/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
        {
          headers: {
            Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(45000),
        },
      )
      if (!res.ok) {
        const text = await res.text()
        const err = new Error(`GET ${doctype}/${name} ${res.status}: ${text.slice(0, 160)}`)
        if (![408, 429, 502, 503, 504].includes(res.status)) throw err
        throw Object.assign(err, { retryable: true })
      }
      const json = await res.json()
      return json.data
    } catch (e) {
      const retryable = e instanceof TypeError || e?.name === "TimeoutError" || e?.retryable
      if (!retryable || attempt === 4) throw e
      await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)))
    }
  }
}

async function erpItemStockFlags(cfg, itemCodes) {
  const unique = [...new Set(itemCodes.map(str).filter(Boolean))]
  const map = new Map()
  for (let i = 0; i < unique.length; i += 80) {
    const chunk = unique.slice(i, i + 80)
    const rows = await erpList(
      cfg,
      "Item",
      ["name", "is_stock_item", "is_fixed_asset"],
      [["name", "in", chunk]],
      { pageSize: 80 },
    )
    for (const row of rows) {
      map.set(str(row.name), Number(row.is_stock_item) === 1 && Number(row.is_fixed_asset) !== 1)
    }
  }
  return map
}

function shopifyish(inv) {
  const po = str(inv.po_no)
  return po.startsWith("#") || /^#?\d{4,}$/.test(po) || /shopify/i.test(po)
}

async function auditInstance(instance) {
  const cfg = {
    baseUrl: instance.baseUrl.replace(/\/$/, ""),
    apiKey: instance.apiKey,
    apiSecret: instance.apiSecret,
  }
  const label = `${instance.company?.name || "?"}/${instance.label} (${cfg.baseUrl})`
  console.log(`\n======== ${label} ========`)

  const invoices = await erpList(
    cfg,
    "Sales Invoice",
    [
      "name",
      "posting_date",
      "customer",
      "grand_total",
      "update_stock",
      "is_return",
      "is_pos",
      "po_no",
      "status",
      "company",
      "set_warehouse",
      "total_qty",
    ],
    [
      ["docstatus", "=", 1],
      ["posting_date", ">=", FROM],
      ["posting_date", "<=", TO],
    ],
    { orderBy: "posting_date asc, name asc" },
  )
  console.log(`submitted SI: ${invoices.length}`)

  const sleRows = await erpList(
    cfg,
    "Stock Ledger Entry",
    ["name", "voucher_no", "item_code", "actual_qty", "warehouse", "is_cancelled", "posting_date"],
    [
      ["voucher_type", "=", "Sales Invoice"],
      ["posting_date", ">=", FROM],
      ["posting_date", "<=", TO],
      ["is_cancelled", "=", 0],
    ],
    { pageSize: 200, orderBy: "posting_date asc, creation asc, name asc" },
  )
  console.log(`SLE rows (SI vouchers): ${sleRows.length}`)

  const sleByVoucher = new Map()
  for (const row of sleRows) {
    const voucher = str(row.voucher_no)
    if (!voucher) continue
    const list = sleByVoucher.get(voucher) || []
    list.push(row)
    sleByVoucher.set(voucher, list)
  }

  const updateStockOff = invoices.filter((inv) => Number(inv.update_stock) !== 1)
  const missingCoverage = []
  const noStockItems = []
  const qtySuspects = []
  const qtyMismatch = []

  for (const inv of invoices) {
    const name = str(inv.name)
    const sle = sleByVoucher.get(name)
    if (!sle || sle.length === 0) {
      missingCoverage.push(inv)
      continue
    }
    const sleIssued = round3(sle.reduce((s, row) => s + -num(row.actual_qty), 0))
    const totalQty = round3(num(inv.total_qty))
    // total_qty includes non-stock lines; only flag when SLE issued is clearly short
    // or when abs(SLE) is zero while total_qty non-zero (caught by missingCoverage usually)
    if (Math.abs(sleIssued - totalQty) > 0.001) {
      qtySuspects.push({ inv, sleIssued, totalQty })
    }
  }

  console.log(`update_stock!=1: ${updateStockOff.length}`)
  console.log(`SI with SLE: ${invoices.length - missingCoverage.length}`)
  console.log(`SI with no SLE: ${missingCoverage.length}`)
  console.log(`qty suspects (SLE sum vs total_qty): ${qtySuspects.length}`)

  // Deep-dive invoices with zero SLE
  await mapPool(missingCoverage, CONCURRENCY, async (inv, i) => {
    if ((i + 1) % 25 === 0 || i === 0) {
      console.log(`  detail no-SLE ${i + 1}/${missingCoverage.length}`)
    }
    const doc = await erpGet(cfg, "Sales Invoice", inv.name)
    const items = Array.isArray(doc.items) ? doc.items : []
    const codes = items.map((it) => str(it.item_code)).filter(Boolean)
    const stockFlags = await erpItemStockFlags(cfg, codes)
    const stockLines = items.filter((it) => stockFlags.get(str(it.item_code)))
    if (stockLines.length === 0) {
      noStockItems.push({
        name: inv.name,
        posting_date: inv.posting_date,
        po_no: inv.po_no,
        is_pos: inv.is_pos,
        is_return: inv.is_return,
        grand_total: inv.grand_total,
        reason: "no stock items",
      })
      return
    }
    missingCoverage[i]._issue = {
      name: inv.name,
      posting_date: inv.posting_date,
      po_no: inv.po_no,
      is_pos: inv.is_pos,
      is_return: inv.is_return,
      customer: inv.customer,
      company: inv.company,
      warehouse: inv.set_warehouse,
      grand_total: inv.grand_total,
      stockItemCount: stockLines.length,
      stockQty: round3(stockLines.reduce((s, it) => s + num(it.stock_qty ?? it.qty), 0)),
      sampleItems: stockLines.slice(0, 5).map((it) => ({
        item_code: it.item_code,
        qty: it.qty,
        warehouse: it.warehouse,
      })),
    }
  })

  const missingSle = missingCoverage.map((inv) => inv._issue).filter(Boolean)

  // Deep-dive qty suspects: compare stock lines vs SLE by item
  await mapPool(qtySuspects, CONCURRENCY, async (row, i) => {
    if ((i + 1) % 50 === 0 || i === 0) {
      console.log(`  detail qty ${i + 1}/${qtySuspects.length} mismatches=${qtyMismatch.length}`)
    }
    const inv = row.inv
    const name = str(inv.name)
    const doc = await erpGet(cfg, "Sales Invoice", name)
    const items = Array.isArray(doc.items) ? doc.items : []
    const codes = [...new Set(items.map((it) => str(it.item_code)).filter(Boolean))]
    const stockFlags = await erpItemStockFlags(cfg, codes)

    const expected = new Map()
    for (const it of items) {
      const code = str(it.item_code)
      if (!stockFlags.get(code)) continue
      expected.set(code, round3((expected.get(code) || 0) + num(it.stock_qty ?? it.qty)))
    }

    const actual = new Map()
    for (const sle of sleByVoucher.get(name) || []) {
      const code = str(sle.item_code)
      actual.set(code, round3((actual.get(code) || 0) + -num(sle.actual_qty)))
    }

    // If expected stock qty matches SLE, total_qty delta was non-stock noise
    const expectedTotal = round3([...expected.values()].reduce((s, v) => s + v, 0))
    const actualTotal = round3([...actual.values()].reduce((s, v) => s + v, 0))
    if (Math.abs(expectedTotal - actualTotal) <= 0.001) return

    const diffs = []
    for (const code of new Set([...expected.keys(), ...actual.keys()])) {
      const exp = expected.get(code) || 0
      const act = actual.get(code) || 0
      if (Math.abs(exp - act) > 0.001) {
        diffs.push({ item_code: code, invoiceQty: exp, sleIssuedQty: act, delta: round3(act - exp) })
      }
    }
    if (diffs.length) {
      qtyMismatch.push({
        name,
        posting_date: inv.posting_date,
        po_no: inv.po_no,
        is_pos: inv.is_pos,
        is_return: inv.is_return,
        customer: inv.customer,
        grand_total: inv.grand_total,
        total_qty: inv.total_qty,
        sleIssued: row.sleIssued,
        stockExpected: expectedTotal,
        diffs,
      })
    }
  })

  const orphanSleVouchers = [...sleByVoucher.keys()].filter((v) => !invoices.some((inv) => str(inv.name) === v))

  const summary = {
    label,
    baseUrl: cfg.baseUrl,
    from: FROM,
    to: TO,
    submittedInvoices: invoices.length,
    sleRows: sleRows.length,
    distinctSleVouchers: sleByVoucher.size,
    updateStockOff: updateStockOff.length,
    withSle: invoices.length - missingCoverage.length,
    noSleButNonStockOnly: noStockItems.length,
    missingSleStockItems: missingSle.length,
    qtySuspects: qtySuspects.length,
    qtyMismatch: qtyMismatch.length,
    orphanSleVouchers: orphanSleVouchers.length,
    shopifyMissingSle: missingSle.filter(shopifyish).length,
    shopifyQtyMismatch: qtyMismatch.filter(shopifyish).length,
    posMissingSle: missingSle.filter((i) => Number(i.is_pos) === 1).length,
    posQtyMismatch: qtyMismatch.filter((i) => Number(i.is_pos) === 1).length,
    sampleMissingSle: missingSle.slice(0, DETAIL_LIMIT),
    sampleQtyMismatch: qtyMismatch.slice(0, DETAIL_LIMIT),
    sampleNoStockOnly: noStockItems.slice(0, 20),
    sampleOrphanSle: orphanSleVouchers.slice(0, 20),
    allMissingSle: missingSle,
    allQtyMismatch: qtyMismatch,
  }

  console.log(
    JSON.stringify(
      {
        submittedInvoices: summary.submittedInvoices,
        sleRows: summary.sleRows,
        distinctSleVouchers: summary.distinctSleVouchers,
        updateStockOff: summary.updateStockOff,
        withSle: summary.withSle,
        noSleButNonStockOnly: summary.noSleButNonStockOnly,
        missingSleStockItems: summary.missingSleStockItems,
        qtySuspects: summary.qtySuspects,
        qtyMismatch: summary.qtyMismatch,
        orphanSleVouchers: summary.orphanSleVouchers,
        shopifyMissingSle: summary.shopifyMissingSle,
        shopifyQtyMismatch: summary.shopifyQtyMismatch,
        posMissingSle: summary.posMissingSle,
        posQtyMismatch: summary.posQtyMismatch,
      },
      null,
      2,
    ),
  )

  return summary
}

async function auditCosmoShopifyOrders() {
  // Orders placed last month (Asia/Colombo Nov) that look Shopify/web and should have ERP SI stock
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
             OR "shopifyOrderId" IS NOT NULL
        )::bigint AS shopifyish,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR "shopifyOrderId" IS NOT NULL)
            AND coalesce("erpnextInvoiceId", '') <> ''
            AND lower(coalesce("erpnextInvoiceId", '')) NOT IN ('pending', 'pending_approval', 'skipped', 'n/a')
        )::bigint AS with_erp_si,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR "shopifyOrderId" IS NOT NULL)
            AND (
              coalesce("erpnextInvoiceId", '') = ''
              OR lower(coalesce("erpnextInvoiceId", '')) IN ('pending', 'pending_approval')
            )
            AND lower(trim(coalesce("financialStatus", ''))) NOT IN ('voided', 'refunded', 'cancelled')
            AND "fulfillmentStage"::text IN ('invoice_complete', 'delivery_complete', 'dispatched')
        )::bigint AS delivered_missing_si,
        COUNT(*) FILTER (
          WHERE ("sourceName" IN ('web', 'shopify', 'manual') OR "shopifyOrderId" IS NOT NULL)
            AND coalesce("erpnextSyncError", '') <> ''
        )::bigint AS erp_sync_error
      FROM "Order"
      WHERE "companyId" = ${company.id}
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
    `

    const sampleMissing = await prisma.order.findMany({
      where: {
        companyId: company.id,
        createdAt: { gte: from, lte: to },
        OR: [
          { sourceName: { in: ["web", "shopify", "manual"] } },
          { shopifyOrderId: { not: null } },
        ],
        fulfillmentStage: { in: ["invoice_complete", "delivery_complete", "dispatched"] },
        financialStatus: { notIn: ["voided", "refunded", "cancelled", "Voided", "Refunded", "Cancelled"] },
        AND: [
          {
            OR: [
              { erpnextInvoiceId: null },
              { erpnextInvoiceId: "" },
              { erpnextInvoiceId: { in: ["pending", "pending_approval", "Pending", "Pending_Approval"] } },
            ],
          },
        ],
      },
      select: {
        name: true,
        orderNumber: true,
        shopifyOrderId: true,
        sourceName: true,
        fulfillmentStage: true,
        financialStatus: true,
        erpnextInvoiceId: true,
        erpnextSyncError: true,
        totalPrice: true,
        createdAt: true,
        companyLocation: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 40,
    })

    out.push({
      company: company.name,
      stats: rows[0],
      sampleDeliveredMissingSi: sampleMissing,
    })
  }

  return out
}

async function main() {
  const instances = await prisma.erpnextInstance.findMany({
    orderBy: [{ companyId: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      label: true,
      baseUrl: true,
      apiKey: true,
      apiSecret: true,
      company: { select: { name: true } },
    },
  })
  console.log(
    `instances: ${instances.length}`,
    instances.map((i) => `${i.company?.name}/${i.label} -> ${i.baseUrl}`),
  )

  const results = []
  for (const instance of instances) {
    if (!instance.apiKey || !instance.apiSecret || !instance.baseUrl) {
      console.log(`skip ${instance.label}: missing credentials`)
      continue
    }
    results.push(await auditInstance(instance))
  }

  let shopifyOrders = null
  try {
    shopifyOrders = await auditCosmoShopifyOrders()
    console.log("\n======== Cosmo Order Shopify SI coverage ========")
    console.log(
      JSON.stringify(
        shopifyOrders.map((r) => ({
          company: r.company,
          stats: {
            total: Number(r.stats.total),
            shopifyish: Number(r.stats.shopifyish),
            with_erp_si: Number(r.stats.with_erp_si),
            delivered_missing_si: Number(r.stats.delivered_missing_si),
            erp_sync_error: Number(r.stats.erp_sync_error),
          },
          sampleCount: r.sampleDeliveredMissingSi.length,
        })),
        null,
        2,
      ),
    )
  } catch (e) {
    console.log("Cosmo order check skipped:", e.message)
  }

  const outPath = `tmp/audit-nov-si-stock-${FROM}_${TO}-${Date.now()}.json`
  writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), from: FROM, to: TO, results, shopifyOrders }, null, 2),
  )
  console.log(`\nWrote ${outPath}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
