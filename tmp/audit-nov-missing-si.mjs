import { PrismaClient } from "@prisma/client"
const prisma = new PrismaClient()
const from = new Date("2026-11-01T00:00:00.000+05:30")
const to = new Date("2026-11-30T23:59:59.999+05:30")
const json = (v) =>
  JSON.stringify(
    v,
    (_, x) =>
      typeof x === "bigint"
        ? Number(x)
        : x instanceof Date
          ? x.toISOString()
          : typeof x === "object" && x && typeof x.toFixed === "function"
            ? Number(x)
            : x,
    2,
  )

const missing = await prisma.$queryRaw`
  SELECT coalesce(name, "orderNumber") AS ref, "sourceName", "fulfillmentStage"::text AS stage,
         "financialStatus", "erpnextInvoiceId", left(coalesce("erpnextSyncError", ''), 200) AS err,
         "totalPrice", "createdAt"
  FROM "Order"
  WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}
    AND (
      coalesce("erpnextInvoiceId", '') = ''
      OR lower(coalesce("erpnextInvoiceId", '')) IN ('pending', 'pending_approval', 'skipped', 'n/a')
    )
  ORDER BY "createdAt"
  LIMIT 30
`
const errors = await prisma.$queryRaw`
  SELECT coalesce(name, "orderNumber") AS ref, "sourceName", "fulfillmentStage"::text AS stage,
         "financialStatus", "erpnextInvoiceId", left(coalesce("erpnextSyncError", ''), 240) AS err,
         "totalPrice", "createdAt"
  FROM "Order"
  WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}
    AND coalesce("erpnextSyncError", '') <> ''
  ORDER BY "createdAt"
  LIMIT 30
`
console.log("missing SI", json(missing))
console.log("sync errors", json(errors))
await prisma.$disconnect()
