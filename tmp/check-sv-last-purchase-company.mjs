import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

async function main() {
  const companies = await prisma.company.findMany({
    select: { id: true, name: true },
  })

  const contactStats = await prisma.$queryRaw`
    SELECT
      COUNT(*)::int AS total,
      COUNT("lastPurchaseAt")::int AS with_last,
      COUNT("purchaseLastOrderAt")::int AS with_purchase_last
    FROM "ContactMaster"
  `

  const phone = "0701966911"
  const contactsAny = await prisma.contactMaster.findMany({
    where: {
      OR: [
        { phoneNumber: { contains: "701966911" } },
        { phones: { some: { phoneNumber: { contains: "701966911" } } } },
      ],
    },
    select: {
      id: true,
      companyId: true,
      phoneNumber: true,
      lastPurchaseAt: true,
      purchaseLastOrderAt: true,
      source: true,
    },
  })

  const order = await prisma.order.findFirst({
    where: { name: "SV1009895" },
    select: {
      id: true,
      companyId: true,
      customerPhone: true,
      createdAt: true,
      financialStatus: true,
    },
  })

  // How often dump path would see purchaseLastOrderAt but not lastPurchaseAt
  const mismatch = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS cnt
    FROM "ContactMaster"
    WHERE "purchaseLastOrderAt" IS NOT NULL
      AND "lastPurchaseAt" IS NULL
  `

  console.log(
    JSON.stringify(
      {
        companies,
        contactStats,
        mismatchNullLastButHasPurchaseLast: mismatch,
        sampleOrder: order,
        sampleContacts: contactsAny,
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
