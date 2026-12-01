import { PrismaClient } from "@prisma/client"
import { readFileSync } from "node:fs"

const prisma = new PrismaClient()

const nums = readFileSync(new URL("./sv-missing-last-purchase.txt", import.meta.url), "utf8")
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)

function phoneDigitsOnly(raw) {
  let d = String(raw).replace(/\D/g, "")
  if (d.startsWith("00")) d = d.slice(2)
  return d
}

function buildPhoneLookupVariants(raw) {
  const t = String(raw ?? "").trim()
  let d = phoneDigitsOnly(raw ?? "")
  const out = new Set()
  if (t) out.add(t)
  if (d) {
    out.add(d)
    if (d.length === 9) {
      out.add(`0${d}`)
      out.add(`94${d}`)
    }
    if (d.length === 10 && d.startsWith("0")) {
      out.add(d.slice(1))
      out.add(`94${d.slice(1)}`)
    }
    if (d.length === 11 && d.startsWith("94")) {
      out.add(`0${d.slice(2)}`)
      out.add(d.slice(2))
    }
  }
  return [...out]
}

async function main() {
  const orders = await prisma.order.findMany({
    where: {
      OR: [{ name: { in: nums } }, { erpnextInvoiceId: { in: nums } }],
    },
    select: {
      id: true,
      name: true,
      erpnextInvoiceId: true,
      createdAt: true,
      financialStatus: true,
      customerPhone: true,
      customerEmail: true,
      companyId: true,
    },
  })

  const foundNames = new Set(orders.map((o) => o.name).filter(Boolean))
  const foundErp = new Set(orders.map((o) => o.erpnextInvoiceId).filter(Boolean))
  const missing = nums.filter((n) => !foundNames.has(n) && !foundErp.has(n))

  const phones = [...new Set(orders.map((o) => o.customerPhone).filter(Boolean))]
  const variants = [...new Set(phones.flatMap((p) => buildPhoneLookupVariants(p)))]

  const contacts = []
  for (let i = 0; i < variants.length; i += 400) {
    const chunk = variants.slice(i, i + 400)
    const rows = await prisma.contactMaster.findMany({
      where: {
        OR: [
          { phoneNumber: { in: chunk } },
          { phones: { some: { phoneNumber: { in: chunk } } } },
        ],
      },
      select: {
        id: true,
        phoneNumber: true,
        lastPurchaseAt: true,
        purchaseLastOrderAt: true,
        assignedMerchant: true,
        name: true,
        companyId: true,
        phones: { select: { phoneNumber: true } },
      },
    })
    contacts.push(...rows)
  }

  const contactByVariant = new Map()
  for (const c of contacts) {
    const keys = [
      ...buildPhoneLookupVariants(c.phoneNumber),
      ...c.phones.flatMap((p) => buildPhoneLookupVariants(p.phoneNumber)),
    ]
    for (const k of keys) {
      if (!contactByVariant.has(k)) contactByVariant.set(k, c)
    }
  }

  let noPhone = 0
  let noContact = 0
  let nullLast = 0
  let hasLast = 0
  const nullSamples = []
  const noContactSamples = []
  const hasSamples = []

  for (const o of orders) {
    const phone = o.customerPhone
    if (!phone) {
      noPhone += 1
      continue
    }
    let hit = null
    for (const k of buildPhoneLookupVariants(phone)) {
      hit = contactByVariant.get(k)
      if (hit) break
    }
    if (!hit) {
      noContact += 1
      if (noContactSamples.length < 15) {
        noContactSamples.push({
          invoice: o.name,
          phone,
          createdAt: o.createdAt,
        })
      }
      continue
    }
    if (!hit.lastPurchaseAt) {
      nullLast += 1
      if (nullSamples.length < 20) {
        nullSamples.push({
          invoice: o.name,
          phone,
          createdAt: o.createdAt,
          contactId: hit.id,
          contactPhone: hit.phoneNumber,
          purchaseLastOrderAt: hit.purchaseLastOrderAt,
          assignedMerchant: hit.assignedMerchant,
        })
      }
    } else {
      hasLast += 1
      if (hasSamples.length < 5) {
        hasSamples.push({
          invoice: o.name,
          phone,
          lastPurchaseAt: hit.lastPurchaseAt,
        })
      }
    }
  }

  // For null-last contacts, check if they have any paid orders / adapt rows
  const nullContactIds = [...new Set(nullSamples.map((s) => s.contactId))]
  const adaptCounts = {}
  if (nullContactIds.length) {
    const grouped = await prisma.adaptPurchaseHistory.groupBy({
      by: ["contactId"],
      where: { contactId: { in: nullContactIds } },
      _count: true,
      _max: { invoiceDate: true },
    })
    for (const g of grouped) adaptCounts[g.contactId] = {
      count: g._count,
      maxInvoiceDate: g._max.invoiceDate,
    }
  }

  console.log(
    JSON.stringify(
      {
        requested: nums.length,
        ordersFound: orders.length,
        missingInvoices: missing.slice(0, 30),
        missingCount: missing.length,
        phonesUnique: phones.length,
        contactsMatched: contacts.length,
        noPhone,
        noContact,
        nullLastPurchaseAt: nullLast,
        hasLastPurchaseAt: hasLast,
        noContactSamples,
        nullSamples: nullSamples.map((s) => ({
          ...s,
          adapt: adaptCounts[s.contactId] ?? null,
        })),
        hasSamples,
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
