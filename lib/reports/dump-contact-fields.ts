import {
  lastPurchaseAtForCheckoutPhones,
  lookupLastPurchaseAtByPhones,
} from "@/lib/abandoned-checkout-last-purchase"
import { prisma } from "@/lib/prisma"
import {
  buildPhoneLookupVariants,
  canonicalPhoneForErpCustomerId,
  phoneDigitsOnly,
} from "@/lib/phone-lookup"
import type { AllocatedMerchantRosterMatch } from "@/lib/reports/allocated-merchant-format"
import {
  EMPTY_DUMP_CONTACT_CSV_FIELDS,
  formatDumpContactCsvFields,
  type DumpContactCsvFields,
} from "@/lib/reports/order-dump"
import { formatIsoDate } from "@/lib/reports/csv"

export function dumpPhoneKeys(raw: string | null | undefined): string[] {
  const trimmed = (raw ?? "").trim()
  if (!trimmed) return []
  const keys = new Set<string>()
  for (const variant of buildPhoneLookupVariants(trimmed)) {
    const key =
      canonicalPhoneForErpCustomerId(variant) ?? phoneDigitsOnly(variant) ?? variant
    if (key) keys.add(key)
  }
  return [...keys]
}

function mergeDumpContactFields(
  current: DumpContactCsvFields | undefined,
  next: DumpContactCsvFields,
): DumpContactCsvFields {
  return {
    lastPurchaseDate: next.lastPurchaseDate || current?.lastPurchaseDate || "",
    allocatedMerchant: current?.allocatedMerchant || next.allocatedMerchant || "",
  }
}

/**
 * Batch-load Contact Master last-purchase + allocated merchant by order phones.
 * Keys every phone variant so Cosmo dump rows resolve without per-row queries.
 *
 * last_purchase_date prefers the later of ContactMaster.lastPurchaseAt /
 * purchaseLastOrderAt, then Order/Adapt sale stamps when Contact Master is missing
 * or still null (common on Vault Shopify orders that never synced a purchase stamp).
 */
export async function loadDumpContactFieldsByPhones(
  companyId: string,
  phones: Array<string | null | undefined>,
  aliasToRoster?: Map<string, AllocatedMerchantRosterMatch> | null,
): Promise<Map<string, DumpContactCsvFields>> {
  const out = new Map<string, DumpContactCsvFields>()
  const variants = new Set<string>()
  for (const phone of phones) {
    for (const variant of buildPhoneLookupVariants(String(phone ?? "").trim())) {
      if (variant) variants.add(variant)
    }
  }
  if (variants.size === 0) return out

  const variantList = [...variants]
  const contacts: Array<{
    phoneNumber: string | null
    lastPurchaseAt: Date | null
    purchaseLastOrderAt: Date | null
    assignedMerchant: string | null
    phones: Array<{ phoneNumber: string }>
  }> = []

  const [lastByPhone] = await Promise.all([
    lookupLastPurchaseAtByPhones(companyId, [...phones]),
    (async () => {
      for (let i = 0; i < variantList.length; i += 400) {
        const chunk = variantList.slice(i, i + 400)
        const rows = await prisma.contactMaster.findMany({
          where: {
            companyId,
            OR: [
              { phoneNumber: { in: chunk } },
              { phones: { some: { phoneNumber: { in: chunk } } } },
            ],
          },
          select: {
            phoneNumber: true,
            lastPurchaseAt: true,
            purchaseLastOrderAt: true,
            assignedMerchant: true,
            phones: { select: { phoneNumber: true } },
          },
        })
        contacts.push(...rows)
      }
    })(),
  ])

  for (const contact of contacts) {
    const fields = formatDumpContactCsvFields(contact, aliasToRoster)
    const linkPhones = [
      contact.phoneNumber,
      ...contact.phones.map((row) => row.phoneNumber),
    ]
    for (const raw of linkPhones) {
      for (const key of dumpPhoneKeys(raw)) {
        out.set(key, mergeDumpContactFields(out.get(key), fields))
      }
    }
  }

  // Overlay Order/Adapt-derived stamps so dump rows are not blank when Contact Master
  // never received lastPurchaseAt (or the phone has no contact row yet).
  for (const phone of phones) {
    const keys = dumpPhoneKeys(phone)
    if (keys.length === 0) continue

    const best = lastPurchaseAtForCheckoutPhones(lastByPhone, [phone])
    if (!best) continue

    const stamp = formatIsoDate(best)
    for (const key of keys) {
      const prev = out.get(key)
      out.set(key, {
        lastPurchaseDate: stamp,
        allocatedMerchant: prev?.allocatedMerchant ?? "",
      })
    }
  }

  return out
}

/** Resolve dump contact fields for one order phone from a batch map. */
export function dumpContactFieldsForPhone(
  byPhone: Map<string, DumpContactCsvFields>,
  phone: string | null | undefined,
): DumpContactCsvFields {
  for (const key of dumpPhoneKeys(phone)) {
    const hit = byPhone.get(key)
    if (hit) return hit
  }
  return { ...EMPTY_DUMP_CONTACT_CSV_FIELDS }
}

/**
 * Allocated merchant for the given order phones, read directly: bulk allocation
 * does not bump ContactMaster.updatedAt, so changes cannot be detected.
 * Only contacts matching these phones are read, not the whole contact table.
 */
export async function loadDumpAllocatedMerchants(
  companyId: string,
  phones: Array<string | null | undefined>,
  aliasToRoster?: Map<string, AllocatedMerchantRosterMatch> | null,
): Promise<Map<string, string>> {
  const variants = new Set<string>()
  for (const phone of phones) {
    for (const variant of buildPhoneLookupVariants(String(phone ?? "").trim())) {
      if (variant) variants.add(variant)
    }
  }
  const variantList = [...variants]
  const chunks: string[][] = []
  for (let i = 0; i < variantList.length; i += 400) chunks.push(variantList.slice(i, i + 400))

  const out = new Map<string, string>()
  const READS_AT_ONCE = 4
  for (let i = 0; i < chunks.length; i += READS_AT_ONCE) {
    const batches = await Promise.all(
      chunks.slice(i, i + READS_AT_ONCE).map((chunk) =>
        prisma.contactMaster.findMany({
          where: {
            companyId,
            assignedMerchant: { not: null },
            OR: [
              { phoneNumber: { in: chunk } },
              { phones: { some: { phoneNumber: { in: chunk } } } },
            ],
          },
          select: {
            phoneNumber: true,
            lastPurchaseAt: true,
            purchaseLastOrderAt: true,
            assignedMerchant: true,
            phones: { select: { phoneNumber: true } },
          },
        }),
      ),
    )
    for (const contact of batches.flat()) {
      const { allocatedMerchant } = formatDumpContactCsvFields(contact, aliasToRoster)
      if (!allocatedMerchant) continue
      for (const raw of [contact.phoneNumber, ...contact.phones.map((row) => row.phoneNumber)]) {
        for (const key of dumpPhoneKeys(raw)) {
          if (!out.has(key)) out.set(key, allocatedMerchant)
        }
      }
    }
  }
  return out
}
