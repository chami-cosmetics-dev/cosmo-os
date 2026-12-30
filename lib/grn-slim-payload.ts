import { Prisma } from "@prisma/client"

import { prisma } from "@/lib/prisma"

const SLIM_SSR_PAYLOAD = Prisma.sql`
  jsonb_strip_nulls(jsonb_build_object(
    'company', "rawPayload"::jsonb -> 'company',
    'items', CASE
      WHEN jsonb_typeof("rawPayload"::jsonb -> 'items') = 'array' THEN (
        SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'item_code', item -> 'item_code'
        ))), '[]'::jsonb)
        FROM jsonb_array_elements("rawPayload"::jsonb -> 'items') AS item
      )
    END
  ))
`

type SlimSsrRow = { name: string; rawPayload: Prisma.JsonValue | null }

/** Ageing only needs ERP company and item codes from the stock-return payload. */
export async function loadSlimStockReturnPayloads(
  table: "GrnSupplierStockReturn" | "GrnBackfillSupplierStockReturn",
  companyId: string,
  names: string[],
) {
  if (names.length === 0) return [] as SlimSsrRow[]
  const tableSql = table === "GrnSupplierStockReturn"
    ? Prisma.sql`"GrnSupplierStockReturn"`
    : Prisma.sql`"GrnBackfillSupplierStockReturn"`
  return prisma.$queryRaw<SlimSsrRow[]>`
    SELECT name, ${SLIM_SSR_PAYLOAD} AS "rawPayload"
    FROM ${tableSql}
    WHERE "companyId" = ${companyId}
      AND name IN (${Prisma.join(names)})
      AND docstatus = 1
      AND "deletedAt" IS NULL
  `
}
