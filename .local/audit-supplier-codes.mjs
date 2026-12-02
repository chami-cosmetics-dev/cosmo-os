import "dotenv/config"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()
const re = /^[A-Z0-9][A-Z0-9_-]{0,31}$/

try {
  const rows = await prisma.supplier.findMany({
    select: {
      code: true,
      name: true,
      email: true,
      contactNumber: true,
      address: true,
    },
  })
  const bad = rows.filter((r) => !re.test((r.code || "").trim().toUpperCase()))
  console.log(
    JSON.stringify(
      {
        count: rows.length,
        badCount: bad.length,
        badCodes: bad.slice(0, 40).map((r) => ({ code: r.code, name: r.name })),
        sample: rows.slice(0, 8).map((r) => r.code),
        longAddress: rows.filter((r) => (r.address || "").length > 2000).length,
        longEmail: rows.filter((r) => (r.email || "").length > 320).length,
        longContact: rows.filter((r) => (r.contactNumber || "").length > 64).length,
        longName: rows.filter((r) => (r.name || "").length > 200).length,
        emptyCode: rows.filter((r) => !(r.code || "").trim()).length,
      },
      null,
      2,
    ),
  )
} finally {
  await prisma.$disconnect()
}
