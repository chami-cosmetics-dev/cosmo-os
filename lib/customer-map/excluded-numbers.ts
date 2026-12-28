/**
 * Numbers allocated to the "Error Number" or "Staff Sales" category are left out of the Customer Map.
 * Applied when the map is read, so a change of allocation shows without a rebuild.
 */

import { Prisma } from "@prisma/client";

import {
  ERROR_NUMBER_ASSIGNED_MERCHANT,
  ERROR_NUMBER_DISPLAY_LABEL,
  STAFF_SALES_ASSIGNED_MERCHANT,
  STAFF_SALES_DISPLAY_LABEL,
} from "@/lib/contacts/staff-sales-allocation";
import { assignedMerchantExactWhere } from "@/lib/customer-insight/assigned-merchant-where";
import { canonicalPhoneForErpCustomerId } from "@/lib/phone-lookup";
import { prisma } from "@/lib/prisma";

const last9 = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-9);

export type ContactNumbers = { id: string; phones: Array<string | null> };

/**
 * Customer keys to leave out: every contact in those categories, and any other contact holding
 * one of their numbers.
 */
export function excludedKeys(allocated: ContactNumbers[], sharingContacts: ContactNumbers[]) {
  const keys = new Set<string>();
  const numbers = new Set<string>();

  for (const contact of allocated) {
    keys.add(`contact:${contact.id}`);
    for (const raw of contact.phones) {
      const phone = raw?.trim();
      if (!phone) continue;
      keys.add(`phone:${canonicalPhoneForErpCustomerId(phone) ?? phone}`);
      if (last9(phone).length === 9) numbers.add(last9(phone));
    }
  }
  for (const contact of sharingContacts) {
    if (contact.phones.some((p) => numbers.has(last9(p)))) {
      keys.add(`contact:${contact.id}`);
    }
  }
  return keys;
}

/** Stored values and dropdown labels of the left-out categories. */
const LEFT_OUT_ALLOCATIONS = [
  ERROR_NUMBER_ASSIGNED_MERCHANT,
  ERROR_NUMBER_DISPLAY_LABEL,
  "Error Number",
  STAFF_SALES_ASSIGNED_MERCHANT,
  STAFF_SALES_DISPLAY_LABEL,
];

const PHONES_SELECT = {
  id: true,
  phoneNumber: true,
  phones: { select: { phoneNumber: true } },
} satisfies Prisma.ContactMasterSelect;

const toNumbers = (contact: Prisma.ContactMasterGetPayload<{ select: typeof PHONES_SELECT }>) => ({
  id: contact.id,
  phones: [contact.phoneNumber, ...contact.phones.map((p) => p.phoneNumber)],
});

export async function loadExcludedKeys(companyId: string): Promise<Set<string>> {
  const allocated = (
    await prisma.contactMaster.findMany({
      where: {
        companyId,
        ...(await assignedMerchantExactWhere(companyId, [...LEFT_OUT_ALLOCATIONS])),
      },
      select: PHONES_SELECT,
    })
  ).map(toNumbers);

  const numbers = [
    ...new Set(allocated.flatMap((c) => c.phones.map(last9)).filter((d) => d.length === 9)),
  ];
  if (numbers.length === 0) return excludedKeys(allocated, []);

  const sharing = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    select id from "ContactMaster"
    where "companyId" = ${companyId}
      and right(regexp_replace(coalesce("phoneNumber", ''), '\\D', '', 'g'), 9) = any(${numbers}::text[])
    union
    select cp."contactId" as id from "ContactPhone" cp
    join "ContactMaster" cm on cm.id = cp."contactId"
    where cm."companyId" = ${companyId}
      and right(regexp_replace(cp."phoneNumber", '\\D', '', 'g'), 9) = any(${numbers}::text[])`);

  const sharingContacts = (
    await prisma.contactMaster.findMany({
      where: { companyId, id: { in: sharing.map((row) => row.id) } },
      select: PHONES_SELECT,
    })
  ).map(toNumbers);

  return excludedKeys(allocated, sharingContacts);
}
