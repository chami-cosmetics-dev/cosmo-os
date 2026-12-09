import { PrismaClient } from "@prisma/client"
import { readFileSync } from "node:fs"

const prisma = new PrismaClient()

const nums = readFileSync(new URL("./sv-missing-last-purchase.txt", import.meta.url), "utf8")
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)

function digits(raw) {
  let d = String(raw ?? "").replace(/\D/g, "")
  if (d.startsWith("00")) d = d.slice(2)
  return d
}

function local9(raw) {
  let d = digits(raw)
  if (d.startsWith("94") && d.length >= 11) d = d.slice(2)
  if (d.startsWith("0") && d.length >= 10) d = d.slice(1)
  if (d.length > 9) d = d.slice(-9)
  return d.length === 9 ? d : null
}

async function main() {
  const orders = await prisma.order.findMany({
    where: { OR: [{ name: { in: nums } }, { erpnextInvoiceId: { in: nums } }] },
    select: { name: true, customerPhone: true, createdAt: true },
  })

  const locals = [...new Set(orders.map((o) => local9(o.customerPhone)).filter(Boolean))]

  // Pull all ContactMaster phones that end with these local9s via raw SQL like
  const contacts = await prisma.$queryRaw`
    SELECT cm.id, cm."phoneNumber", cm."lastPurchaseAt", cm."purchaseLastOrderAt",
           regexp_replace(COALESCE(cm."phoneNumber", ''), '\\D', '', 'g') AS digits
    FROM "ContactMaster" cm
    WHERE regexp_replace(COALESCE(cm."phoneNumber", ''), '\\D', '', 'g') LIKE ANY (
      ARRAY(SELECT '%' || x FROM unnest(${locals}::text[]) AS x)
    )
    LIMIT 500
  `

  // Also ContactPhone table
  const phoneRows = await prisma.$queryRaw`
    SELECT cp."contactId", cp."phoneNumber",
           regexp_replace(COALESCE(cp."phoneNumber", ''), '\\D', '', 'g') AS digits
    FROM "ContactPhone" cp
    WHERE regexp_replace(COALESCE(cp."phoneNumber", ''), '\\D', '', 'g') LIKE ANY (
      ARRAY(SELECT '%' || x FROM unnest(${locals}::text[]) AS x)
    )
    LIMIT 500
  `

  const contactByLocal = new Map()
  for (const c of contacts) {
    const l = local9(c.phoneNumber)
    if (l && !contactByLocal.has(l)) contactByLocal.set(l, c)
  }
  for (const p of phoneRows) {
    const l = local9(p.phoneNumber)
    if (!l || contactByLocal.has(l)) continue
    contactByLocal.set(l, { id: p.contactId, phoneNumber: p.phoneNumber, via: "ContactPhone" })
  }

  let matchedByLocal = 0
  let stillMissing = 0
  const missingPhones = []
  for (const o of orders) {
    const l = local9(o.customerPhone)
    if (l && contactByLocal.has(l)) matchedByLocal += 1
    else {
      stillMissing += 1
      if (missingPhones.length < 20) {
        missingPhones.push({ invoice: o.name, phone: o.customerPhone, local: l })
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        orders: orders.length,
        uniqueLocal9: locals.length,
        contactsHitByLike: contacts.length,
        phoneRowsHit: phoneRows.length,
        matchedByLocal,
        stillMissing,
        missingPhones,
        contactNullLastAmongMatched: [...contactByLocal.values()].filter(
          (c) => c.lastPurchaseAt == null && c.purchaseLastOrderAt,
        ).length,
      },
      null,
      2,
    ),
  )
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
