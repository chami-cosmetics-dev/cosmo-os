import type { Prisma } from "@prisma/client"

import { prisma } from "@/lib/prisma"

type ContactMasterPhoneRow<S extends Prisma.ContactMasterSelect> =
  Prisma.ContactMasterGetPayload<{ select: S }> & { id: string }

/**
 * Match ContactMaster by primary or alias phone.
 * Two indexed lookups. Prisma `OR` + `phones.some` becomes a slow EXISTS scan.
 */
export async function findContactMastersByPhones<S extends Prisma.ContactMasterSelect>(
  companyId: string,
  phones: string[],
  select: S,
): Promise<Array<ContactMasterPhoneRow<S>>> {
  if (phones.length === 0) return []

  const selectWithId = { ...select, id: true }
  const [primary, aliases] = await Promise.all([
    prisma.contactMaster.findMany({
      where: { companyId, phoneNumber: { in: phones } },
      select: selectWithId,
    }) as Promise<Array<ContactMasterPhoneRow<S>>>,
    prisma.contactPhone.findMany({
      where: { phoneNumber: { in: phones }, contact: { companyId } },
      select: { contactId: true },
    }),
  ])

  const byId = new Map(primary.map((row) => [row.id, row]))
  const missingIds = [
    ...new Set(aliases.map((row) => row.contactId).filter((id) => !byId.has(id))),
  ]
  if (missingIds.length > 0) {
    const extra = (await prisma.contactMaster.findMany({
      where: { companyId, id: { in: missingIds } },
      select: selectWithId,
    })) as Array<ContactMasterPhoneRow<S>>
    for (const row of extra) byId.set(row.id, row)
  }

  return [...byId.values()]
}
