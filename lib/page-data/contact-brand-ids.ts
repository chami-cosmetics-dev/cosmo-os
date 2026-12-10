import {
  brandFromAdaptLineItem,
  brandsMatch,
  lineMatchesBrand,
} from "@/lib/customer-insight/brand";
import { addFilterMatchSpend } from "@/lib/customer-insight/filter-match-spend";
import {
  isAdaptAmountExcludedFromSaleTotal,
  isOrderIncludedInCustomerLifetimeTotal,
  isOrderReversed,
} from "@/lib/customer-insight/lifetime-total";
import { laterDate } from "@/lib/customer-insight/first-purchase";
import {
  chunkArray,
  forEachIdPage,
  findAllContactsForPurchaseLookup,
  INSIGHT_LOOKUP_CHUNK,
  type PurchaseContactRow,
} from "@/lib/customer-insight/purchase-scan";
import { emailsForPurchaseLookup } from "@/lib/contact-purchase-lookup";
import { buildPhoneLookupVariants } from "@/lib/phone-lookup";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";

export type BrandPurchaseRank = {
  contactId: string;
  /** Spend on this brand only (verified via contact purchase lookup). */
  brandSpend: number;
  /**
   * Newest completed sale of this brand (Cosmo createdAt / Adapt invoiceDate).
   * Null when the contact only matches via voided/reversed brand lines.
   */
  lastPurchaseAt: Date | null;
};

/** Limit Adapt/Cosmo brand scan to these allocated contacts (merchant / view-as). */
export type BrandPurchaseScanOptions = {
  contactIds?: string[];
};

const CONTACT_SCOPE_IN_MAX = 20_000;

type AdaptBrandRow = {
  id: string;
  contactId: string;
  lineItems: unknown;
  financialStatus: string | null;
  invoiceDate: Date;
};

function rememberLaterPurchase(
  map: Map<string, Date>,
  contactId: string,
  at: Date | null | undefined
) {
  if (!contactId || !at) return;
  const next = laterDate(map.get(contactId), at);
  if (next) map.set(contactId, next);
}

/**
 * Postgres has no lower(jsonb). Prisma `string_contains` + `mode: insensitive`
 * becomes lower(jsonb) and throws — use text cast + position instead.
 */
async function fetchAdaptBrandPage(input: {
  companyId: string;
  needle: string;
  take: number;
  cursor?: string;
  contactIds?: string[];
}): Promise<AdaptBrandRow[]> {
  const needle = input.needle.trim();
  if (!needle) return [];

  const contactFilter =
    input.contactIds && input.contactIds.length > 0
      ? Prisma.sql`AND "contactId" IN (${Prisma.join(input.contactIds)})`
      : Prisma.empty;
  const cursorFilter = input.cursor
    ? Prisma.sql`AND id > ${input.cursor}`
    : Prisma.empty;

  return prisma.$queryRaw<AdaptBrandRow[]>`
    SELECT id, "contactId", "lineItems", "financialStatus", "invoiceDate"
    FROM "AdaptPurchaseHistory"
    WHERE "companyId" = ${input.companyId}
      AND position(lower(${needle}) in lower("lineItems"::text)) > 0
      ${contactFilter}
      ${cursorFilter}
    ORDER BY id ASC
    LIMIT ${input.take}
  `;
}

function lineSpend(quantity: number, price: string | number): number {
  const q = Number.isFinite(quantity) ? quantity : 0;
  const p = typeof price === "number" ? price : Number.parseFloat(price);
  if (!Number.isFinite(p)) return 0;
  return q * p;
}

export { lineMatchesBrand } from "@/lib/customer-insight/brand";

function adaptItemMatchesBrand(item: unknown, brand: string): boolean {
  if (brandsMatch(brandFromAdaptLineItem(item), brand)) return true;
  if (!item || typeof item !== "object") return false;
  const obj = item as Record<string, unknown>;
  const name = String(obj.itemName ?? obj.productTitle ?? obj.name ?? "");
  return lineMatchesBrand(brand, { productTitle: name });
}

function sumBrandSpendOnOrderLines(
  brand: string,
  lineItems: Array<{
    quantity: number;
    price: { toString(): string } | string;
    productItem: { productTitle: string; vendor: { name: string } | null };
  }>
): { spend: number; matched: boolean } {
  let spend = 0;
  let matched = false;
  for (const li of lineItems) {
    if (
      !lineMatchesBrand(brand, {
        vendorName: li.productItem.vendor?.name,
        productTitle: li.productItem.productTitle,
      })
    ) {
      continue;
    }
    matched = true;
    spend += lineSpend(li.quantity, li.price.toString());
  }
  return { spend, matched };
}

function indexContactsForBrandOrders(contacts: PurchaseContactRow[]) {
  const phoneToContacts = new Map<string, Set<string>>();
  const emailToContacts = new Map<string, Set<string>>();
  for (const c of contacts) {
    const phones = [c.phoneNumber, ...c.phones.map((p) => p.phoneNumber)].filter(
      Boolean
    ) as string[];
    for (const phone of phones) {
      for (const v of buildPhoneLookupVariants(phone)) {
        const set = phoneToContacts.get(v) ?? new Set<string>();
        set.add(c.id);
        phoneToContacts.set(v, set);
      }
    }
    const emails = emailsForPurchaseLookup(
      [c.email, ...c.emails.map((e) => e.email)].filter(Boolean) as string[]
    );
    for (const email of emails) {
      const key = email.trim().toLowerCase();
      const set = emailToContacts.get(key) ?? new Set<string>();
      set.add(c.id);
      emailToContacts.set(key, set);
    }
  }
  return { phoneToContacts, emailToContacts };
}

function contactIdForBrandOrder(
  order: { phoneVariants: string[]; email: string | null },
  phoneToContacts: Map<string, Set<string>>,
  emailToContacts: Map<string, Set<string>>
): string | null {
  if (order.phoneVariants.length > 0) {
    const hits = new Set<string>();
    for (const v of order.phoneVariants) {
      const set = phoneToContacts.get(v);
      if (!set) continue;
      for (const id of set) hits.add(id);
    }
    if (hits.size === 1) return [...hits][0]!;
    return null;
  }
  if (order.email) {
    const set = emailToContacts.get(order.email);
    if (set && set.size === 1) return [...set][0]!;
  }
  return null;
}

/**
 * Contacts who actually purchased the brand, ranked by brand spend highest first.
 * Full history scan (paged) — no soft take caps that drop older buyers.
 * Pass `contactIds` to scan only an allocated merchant set (avoids company-wide Adapt).
 */
export async function findContactsByPurchasedBrandRanked(
  companyId: string,
  brand: string,
  options?: BrandPurchaseScanOptions
): Promise<BrandPurchaseRank[]> {
  const needle = brand.trim();
  if (!needle) return [];

  const requestedIds = (options?.contactIds ?? [])
    .map((id) => id.trim())
    .filter(Boolean);
  if (options?.contactIds && requestedIds.length === 0) return [];
  const scopedIds =
    requestedIds.length > 0 && requestedIds.length <= CONTACT_SCOPE_IN_MAX
      ? requestedIds
      : null;
  const allowedIds = scopedIds ? new Set(scopedIds) : null;

  const spendByContact = new Map<string, number>();
  const lastPurchaseByContact = new Map<string, Date>();

  const applyAdaptPage = (adaptRows: AdaptBrandRow[]) => {
    for (const row of adaptRows) {
      if (!row.contactId) continue;
      if (allowedIds && !allowedIds.has(row.contactId)) continue;
      const items = Array.isArray(row.lineItems) ? row.lineItems : [];
      let spend = 0;
      let matched = false;
      const countSpend = !isAdaptAmountExcludedFromSaleTotal(row.financialStatus);
      for (const item of items) {
        if (!adaptItemMatchesBrand(item, needle)) continue;
        matched = true;
        if (!countSpend || !item || typeof item !== "object") continue;
        const obj = item as Record<string, unknown>;
        spend += lineSpend(
          Number(obj.quantity ?? 0),
          String(obj.unitPrice ?? obj.price ?? "0")
        );
      }
      if (!matched) continue;
      addFilterMatchSpend(spendByContact, row.contactId, spend);
      if (countSpend) {
        rememberLaterPurchase(
          lastPurchaseByContact,
          row.contactId,
          row.invoiceDate
        );
      }
    }
  };

  if (scopedIds) {
    for (const chunk of chunkArray(scopedIds, INSIGHT_LOOKUP_CHUNK)) {
      await forEachIdPage<AdaptBrandRow>(
        ({ take, cursor }) =>
          fetchAdaptBrandPage({
            companyId,
            needle,
            take,
            cursor,
            contactIds: chunk,
          }),
        applyAdaptPage
      );
    }
  } else {
    await forEachIdPage<AdaptBrandRow>(
      ({ take, cursor }) =>
        fetchAdaptBrandPage({
          companyId,
          needle,
          take,
          cursor,
        }),
      applyAdaptPage
    );
  }

  // --- Cosmo: all brand-matching orders, attribute via unique phone/email ---
  type BrandOrder = {
    phoneVariants: string[];
    email: string | null;
    spend: number;
    /** Completed Cosmo createdAt only; null for in-progress / reversed. */
    purchasedAt: Date | null;
  };
  const scoredOrders: BrandOrder[] = [];
  const allPhoneVariants = new Set<string>();
  const allEmails = new Set<string>();

  const brandOrderWhere = {
    companyId,
    lineItems: {
      some: {
        OR: [
          {
            productItem: {
              vendor: { name: { equals: needle, mode: "insensitive" as const } },
            },
          },
          {
            productItem: {
              productTitle: { contains: needle, mode: "insensitive" as const },
            },
          },
        ],
      },
    },
  };

  await forEachIdPage(
    ({ take, cursor }) =>
      prisma.order.findMany({
        where: brandOrderWhere,
        select: {
          id: true,
          customerPhone: true,
          customerEmail: true,
          cancelledAt: true,
          financialStatus: true,
          fulfillmentStage: true,
          createdAt: true,
          lineItems: {
            select: {
              quantity: true,
              price: true,
              productItem: {
                select: {
                  productTitle: true,
                  vendor: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { id: "asc" },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      }),
    (brandOrders) => {
      for (const order of brandOrders) {
        const { spend: matchedSpend, matched } = sumBrandSpendOnOrderLines(
          needle,
          order.lineItems
        );
        if (!matched) continue;
        // Voided/cancelled/returned match the contact but add 0 to brand spend.
        const spend = isOrderReversed(order) ? 0 : matchedSpend;
        const purchasedAt = isOrderIncludedInCustomerLifetimeTotal(order)
          ? order.createdAt
          : null;
        const phone = order.customerPhone?.trim();
        const variants = phone ? buildPhoneLookupVariants(phone) : [];
        const email = order.customerEmail?.trim().toLowerCase() || null;
        for (const v of variants) allPhoneVariants.add(v);
        if (email) allEmails.add(email);
        scoredOrders.push({ phoneVariants: variants, email, spend, purchasedAt });
      }
    }
  );

  const finalize = () =>
    [...spendByContact.entries()]
      .map(([contactId, brandSpend]) => ({
        contactId,
        brandSpend: Math.round(brandSpend * 100) / 100,
        lastPurchaseAt: lastPurchaseByContact.get(contactId) ?? null,
      }))
      .sort((a, b) => b.brandSpend - a.brandSpend);

  if (
    scoredOrders.length === 0 ||
    (allPhoneVariants.size === 0 && allEmails.size === 0)
  ) {
    return finalize();
  }

  const contacts: PurchaseContactRow[] = scopedIds
    ? (
        await Promise.all(
          chunkArray(scopedIds, INSIGHT_LOOKUP_CHUNK).map((chunk) =>
            prisma.contactMaster.findMany({
              where: { companyId, id: { in: chunk } },
              select: {
                id: true,
                phoneNumber: true,
                email: true,
                phones: { select: { phoneNumber: true } },
                emails: { select: { email: true } },
              },
            })
          )
        )
      ).flat()
    : await findAllContactsForPurchaseLookup({
        companyId,
        phoneVariants: [...allPhoneVariants],
        emails: [...allEmails],
      });

  const { phoneToContacts, emailToContacts } =
    indexContactsForBrandOrders(contacts);

  for (const order of scoredOrders) {
    const contactId = contactIdForBrandOrder(
      order,
      phoneToContacts,
      emailToContacts
    );
    if (!contactId) continue;
    if (allowedIds && !allowedIds.has(contactId)) continue;
    addFilterMatchSpend(spendByContact, contactId, order.spend);
    rememberLaterPurchase(
      lastPurchaseByContact,
      contactId,
      order.purchasedAt
    );
  }

  return finalize();
}

/** Contact IDs that purchased the given brand. */
export async function findContactIdsByPurchasedBrand(
  companyId: string,
  brand: string,
  options?: BrandPurchaseScanOptions
): Promise<string[]> {
  const ranked = await findContactsByPurchasedBrandRanked(
    companyId,
    brand,
    options
  );
  return ranked.map((r) => r.contactId);
}
