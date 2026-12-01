import { PrismaClient } from "@prisma/client"
import { readFileSync } from "node:fs"

const prisma = new PrismaClient()
const nums = readFileSync(new URL("./sv-missing-last-purchase.txt", import.meta.url), "utf8")
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)

async function main() {
  const orders = await prisma.order.findMany({
    where: { OR: [{ name: { in: nums } }, { erpnextInvoiceId: { in: nums } }] },
    select: {
      name: true,
      sourceName: true,
      shopifyOrderId: true,
      financialStatus: true,
      createdAt: true,
      customerPhone: true,
    },
  })

  const bySource = {}
  for (const o of orders) {
    const key = o.sourceName || "(blank)"
    bySource[key] = (bySource[key] || 0) + 1
  }

  // How many of ALL paid vault orders with phone lack a contact?
  const company = await prisma.company.findFirst()
  const recentPaid = await prisma.order.findMany({
    where: {
      companyId: company.id,
      financialStatus: "paid",
      customerPhone: { not: null },
      createdAt: { gte: new Date("2026-06-01") },
    },
    select: { customerPhone: true },
    take: 5000,
  })

  console.log(
    JSON.stringify(
      {
        listed: orders.length,
        bySource,
        sample: orders.slice(0, 5),
        paidSinceJunWithPhone: recentPaid.length,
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
  .finally(async () => prisma.$disconnect())
