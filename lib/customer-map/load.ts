import { Prisma } from "@prisma/client";

import { effectiveLoyaltyTierKey } from "@/lib/customer-insight/erp-loyalty";
import {
  createCustomerMapTally,
  createCustomerResolver,
  type CustomerMapResult,
  type LoyaltyFilter,
} from "@/lib/customer-map/calc";
import { loadExcludedKeys } from "@/lib/customer-map/excluded-numbers";
import {
  ADAPT_SELECT,
  adaptSaleTotalWhere,
  ORDER_SELECT,
  saleFromAdapt,
  saleFromOrder,
} from "@/lib/customer-map/sale-rows";
import {
  parseCallCenterDayEnd,
  parseCallCenterDayStart,
} from "@/lib/page-data/call-center-performance";
import { prisma } from "@/lib/prisma";

export const BATCH = 5000;

export type CustomerMapFilters = {
  /** Order date, Sri Lanka days (YYYY-MM-DD). Omit for the whole history. */
  fromYmd?: string;
  toYmd?: string;
  loyalty: LoyaltyFilter;
  /** Also read sales before fromYmd, to tell new customers from existing ones. */
  withHistory?: boolean;
};

/** Read a whole table in id order without holding one huge query. */
async function eachRow<T extends { id: string }>(
  page: (cursor: { cursor?: { id: string }; skip?: number }) => Promise<T[]>,
  handle: (row: T) => void
) {
  let after: string | undefined;
  for (;;) {
    const rows = await page(after ? { cursor: { id: after }, skip: 1 } : {});
    rows.forEach(handle);
    if (rows.length < BATCH) return;
    after = rows[rows.length - 1].id;
  }
}

/** Every contact, so a sale can be tied to the same person by phone or email. */
export async function loadCustomerResolver(companyId: string) {
  const resolver = createCustomerResolver();
  await eachRow(
    (cursor) =>
      prisma.contactMaster.findMany({
        where: { companyId },
        orderBy: { id: "asc" },
        take: BATCH,
        ...cursor,
        select: {
          id: true,
          phoneNumber: true,
          email: true,
          loyaltyAssignedTier: true,
          phones: { select: { phoneNumber: true } },
          emails: { select: { email: true } },
        },
      }),
    (contact) =>
      resolver.addContact({
        id: contact.id,
        isLoyalty: effectiveLoyaltyTierKey(contact.loyaltyAssignedTier) !== "standard",
        phones: [contact.phoneNumber, ...contact.phones.map((p) => p.phoneNumber)],
        emails: [contact.email, ...contact.emails.map((e) => e.email)],
      })
  );
  return resolver;
}

const CONTACT_SELECT = {
  id: true,
  phoneNumber: true,
  email: true,
  loyaltyAssignedTier: true,
  phones: { select: { phoneNumber: true } },
  emails: { select: { email: true } },
} satisfies Prisma.ContactMasterSelect;

/**
 * Like loadCustomerResolver, but only the contacts that can matter to these sales (same
 * phone, same email, or the contact itself). Matching on the last 9 digits finds every
 * spelling of a number (+94…, 0…, with spaces), so the answers are the same as the full
 * resolver's, at a fraction of the cost: this is what keeps a page-load catch-up fast.
 */
export async function loadCustomerResolverFor(
  companyId: string,
  need: { phones: Array<string | null>; emails: Array<string | null>; contactIds: string[] }
) {
  const raws = [...new Set(need.phones.map((p) => p?.trim() ?? "").filter(Boolean))];
  const last9 = [...new Set(raws.map((p) => p.replace(/\D/g, "").slice(-9)).filter((d) => d.length >= 7))];
  const emails = [...new Set(need.emails.map((e) => e?.trim().toLowerCase() ?? "").filter(Boolean))];
  const ids = new Set(need.contactIds);

  const found: Array<Array<{ id: string }>> = [];
  if (raws.length > 0) {
    found.push(
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select id from "ContactMaster"
        where "companyId" = ${companyId}
          and (right(regexp_replace(coalesce("phoneNumber", ''), '\\D', '', 'g'), 9) = any(${last9}::text[])
               or "phoneNumber" = any(${raws}::text[]))`),
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select cp."contactId" as id from "ContactPhone" cp
        join "ContactMaster" cm on cm.id = cp."contactId"
        where cm."companyId" = ${companyId}
          and (right(regexp_replace(cp."phoneNumber", '\\D', '', 'g'), 9) = any(${last9}::text[])
               or cp."phoneNumber" = any(${raws}::text[]))`)
    );
  }
  if (emails.length > 0) {
    found.push(
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select id from "ContactMaster"
        where "companyId" = ${companyId} and lower("email") = any(${emails}::text[])`),
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select ce."contactId" as id from "ContactEmail" ce
        join "ContactMaster" cm on cm.id = ce."contactId"
        where cm."companyId" = ${companyId} and lower(ce."email") = any(${emails}::text[])`)
    );
  }
  for (const rows of found) rows.forEach((row) => ids.add(row.id));

  // Same order as the full load (by id), so the first contact for a number wins the same way.
  const sorted = [...ids].sort();
  const resolver = createCustomerResolver();
  for (let i = 0; i < sorted.length; i += 1000) {
    const contacts = await prisma.contactMaster.findMany({
      where: { companyId, id: { in: sorted.slice(i, i + 1000) } },
      orderBy: { id: "asc" },
      select: CONTACT_SELECT,
    });
    for (const contact of contacts) {
      resolver.addContact({
        id: contact.id,
        isLoyalty: effectiveLoyaltyTierKey(contact.loyaltyAssignedTier) !== "standard",
        phones: [contact.phoneNumber, ...contact.phones.map((p) => p.phoneNumber)],
        emails: [contact.email, ...contact.emails.map((e) => e.email)],
      });
    }
  }
  return resolver;
}

async function buildTally(companyId: string, filters: CustomerMapFilters) {
  const range: Prisma.DateTimeFilter = {
    ...(filters.fromYmd ? { gte: parseCallCenterDayStart(filters.fromYmd) } : {}),
    ...(filters.toYmd ? { lte: parseCallCenterDayEnd(filters.toYmd) } : {}),
  };
  const dated = Boolean(filters.fromYmd || filters.toYmd);
  const start =
    filters.withHistory && filters.fromYmd ? parseCallCenterDayStart(filters.fromYmd) : null;
  if (start) delete range.gte;

  const resolver = await loadCustomerResolver(companyId);
  const tally = createCustomerMapTally(filters.loyalty, await loadExcludedKeys(companyId));

  await eachRow(
    (cursor) =>
      prisma.order.findMany({
        where: { companyId, ...(dated ? { createdAt: range } : {}) },
        orderBy: { id: "asc" },
        take: BATCH,
        ...cursor,
        select: ORDER_SELECT,
      }),
    (order) => {
      const sale = saleFromOrder(order, resolver);
      if (!sale) return;
      if (start && order.createdAt < start) tally.addEarlier(sale);
      else tally.add(sale);
    }
  );

  await eachRow(
    (cursor) =>
      prisma.adaptPurchaseHistory.findMany({
        where: {
          companyId,
          ...adaptSaleTotalWhere(),
          ...(dated ? { invoiceDate: range } : {}),
        },
        orderBy: { id: "asc" },
        take: BATCH,
        ...cursor,
        select: ADAPT_SELECT,
      }),
    (row) => {
      const sale = saleFromAdapt(row, resolver);
      if (!sale) return;
      if (start && row.invoiceDate < start) tally.addEarlier(sale);
      else tally.add(sale);
    }
  );

  return tally;
}

/** Counts straight from every order and Adapt invoice (slow). The snapshot is the fast path. */
export async function loadCustomerMap(
  companyId: string,
  filters: CustomerMapFilters
): Promise<CustomerMapResult> {
  return (await buildTally(companyId, filters)).result();
}
