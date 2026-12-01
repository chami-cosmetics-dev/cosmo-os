import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"

import { loadDumpContactFieldsByPhones, dumpContactFieldsForPhone } from "../lib/reports/dump-contact-fields"

const prisma = new PrismaClient()

const nums = readFileSync(new URL("./sv-missing-last-purchase.txt", import.meta.url), "utf8")
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)

async function main() {
  const company = await prisma.company.findFirstOrThrow()
  const orders = await prisma.order.findMany({
    where: {
      companyId: company.id,
      OR: [{ name: { in: nums } }, { erpnextInvoiceId: { in: nums } }],
    },
    select: { name: true, customerPhone: true, createdAt: true },
  })

  const byPhone = await loadDumpContactFieldsByPhones(
    company.id,
    orders.map((o) => o.customerPhone),
  )

  let withDate = 0
  let withoutDate = 0
  const blanks: Array<{ invoice: string; phone: string | null }> = []

  for (const order of orders) {
    const fields = dumpContactFieldsForPhone(byPhone, order.customerPhone)
    if (fields.lastPurchaseDate) withDate += 1
    else {
      withoutDate += 1
      if (blanks.length < 15) {
        blanks.push({ invoice: order.name ?? "", phone: order.customerPhone })
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        orders: orders.length,
        withDate,
        withoutDate,
        blanks,
        sample: orders.slice(0, 5).map((o) => ({
          invoice: o.name,
          phone: o.customerPhone,
          fields: dumpContactFieldsForPhone(byPhone, o.customerPhone),
        })),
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
