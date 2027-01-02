import { Prisma } from "@prisma/client"

import { prisma } from "@/lib/prisma"

const CHUNK = 500

export const WAYBILL_HISTORY_KEYS = ["historyArchived", "manual"] as const
export const WAYBILL_STATUS_KEYS = ["citypakStatus", "citypakStatusLabel"] as const
export const WAYBILL_FM_SCAN_KEYS = [
  "reference",
  "shipment",
  "citypakStatus",
  "citypakStatusLabel",
  "citypakStatusCheckedAt",
  "citypakDeliveredAt",
  "citypakPodImageUrl",
  "citypakStatusCheckpoints",
] as const

function slimPayload(keys: readonly string[]) {
  const pairs = keys.flatMap((key) => [Prisma.sql`${key}`, Prisma.sql`"rawPayload"::jsonb -> ${key}`])
  return Prisma.sql`jsonb_strip_nulls(jsonb_build_object(${Prisma.join(pairs)}))`
}

/** Load listed JSON keys only. Full CityPak payload stays in Postgres. */
export async function loadSlimWaybillPayloads(ids: string[], keys: readonly string[]) {
  const byId = new Map<string, Prisma.JsonValue | null>()
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length === 0 || keys.length === 0) return byId
  const payload = slimPayload(keys)
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK)
    const rows = await prisma.$queryRaw<Array<{ id: string; payload: Prisma.JsonValue | null }>>`
      SELECT id, ${payload} AS payload
      FROM "OrderWaybill"
      WHERE id IN (${Prisma.join(chunk)})
    `
    for (const row of rows) byId.set(row.id, row.payload)
  }
  return byId
}

export async function attachSlimWaybillPayloads<T extends { id: string }>(
  rows: T[],
  keys: readonly string[],
) {
  const withPayload = rows as Array<T & { rawPayload: Prisma.JsonValue | null }>
  if (rows.length === 0) return withPayload
  const payloads = await loadSlimWaybillPayloads(rows.map((row) => row.id), keys)
  for (const row of withPayload) {
    row.rawPayload = payloads.get(row.id) ?? null
  }
  return withPayload
}
