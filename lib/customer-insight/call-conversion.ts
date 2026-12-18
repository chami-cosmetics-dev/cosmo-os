/**
 * Call Conversion — loads answered calls and the completed orders after them.
 * Pure rules (answered calls, order crediting, buckets, tables) live in
 * ./call-conversion-calc.ts.
 *
 * Sources:
 * - Calls: ContactAllocationUpdate (Call History). createdAt = call time,
 *   category = call status, merchantId / merchantName = who took the call
 *   (labelled the same way as Call Center Performance + Data Collection).
 * - Phones: ContactMaster.phoneNumber + ContactPhone aliases (lookup variants).
 * - Orders: Order matched on customerPhone / erpnextCustomerId, completed only
 *   (delivery_complete / invoice_complete, not cancelled, not voided — returned
 *   stages are never completed). Order date = Order.createdAt (Invoice history Date).
 */

import {
  assignOrdersToCalls,
  bucketForDays,
  CALL_CONVERSION_BUCKETS,
  daysBetweenYmd,
  firstOrderOf,
  isAnsweredCallCategory,
  isBulkImportCallRow,
  type CallConversionCall,
  type CallConversionOrder,
  type CallConversionOrderSource,
  type CallConversionUnansweredCall,
} from "@/lib/customer-insight/call-conversion-calc";
import {
  loadAssignedMerchantAliasMap,
  merCodeFromDiscountCodes,
  resolveAllocatedMerchant,
  resolveMerchantKeyFromLabels,
  resolveOrderMerchantKey,
} from "@/lib/customer-insight/allocation-summary";
import {
  isPosSale,
  resolveOrderPlacement,
  shopChannelForOutletName,
  type CallConversionPlacement,
  type CallConversionShopKey,
  type CallConversionWebFallback,
} from "@/lib/customer-insight/call-conversion-channel";
import { customerLifetimeTotalOrderWhere } from "@/lib/customer-insight/lifetime-total";
import { collectContactPhonesSync } from "@/lib/contact-identifiers";
import { formatAppIsoDate } from "@/lib/format-datetime";
import {
  labelCallCenterPerformanceMerchant,
  listCallCenterMerchantUserIds,
  parseCallCenterDayEnd,
  parseCallCenterDayStart,
} from "@/lib/page-data/call-center-performance";
import { merchantMatchKeysForUser } from "@/lib/customer-insight/ownership";
import { getPrimaryMerCode } from "@/lib/merchant-allocation";
import { prisma } from "@/lib/prisma";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const CONTACT_BATCH = 150;
const BATCH_CONCURRENCY = 4;

export type CallConversionRange = { fromYmd: string; toYmd: string };

type AliasMap = Awaited<ReturnType<typeof loadAssignedMerchantAliasMap>>;
type ChannelMaps = {
  /** Roster key → merchant display label (ONLINE column headers). */
  labelByMerchantKey: Map<string, string>;
  /** Roster key → SHOP column, for merchants allocated to a shop outlet. */
  shopByMerchant: Map<string, CallConversionShopKey>;
  /** DM - General: web orders (600 series) with no merchant. */
  webFallback: CallConversionWebFallback;
};

function isValidYmd(value: string): boolean {
  if (!YMD_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** `from` / `to` as YYYY-MM-DD (Asia/Colombo call dates), from ≤ to. */
export function parseCallConversionRange(
  searchParams: URLSearchParams
): CallConversionRange | { error: string } {
  const fromYmd = searchParams.get("from")?.trim() ?? "";
  const toYmd = searchParams.get("to")?.trim() ?? "";
  if (!isValidYmd(fromYmd) || !isValidYmd(toYmd)) {
    return { error: "From and To must be dates (YYYY-MM-DD)." };
  }
  if (fromYmd > toYmd) return { error: "From must be on or before To." };
  return { fromYmd, toYmd };
}

export type CallConversionData = {
  /** Answered calls, each with the orders credited to it. */
  calls: CallConversionCall[];
  /** Not-answered calls, by merchant (no orders). */
  unanswered: CallConversionUnansweredCall[];
};

/**
 * Shared by every Call Conversion table: one entry per ANSWERED call in the
 * range (repeat calls to the same customer included), each with the completed
 * orders credited to it. An order goes to the customer's latest answered call
 * saved before it (date and time), so it is counted once. Not-answered calls come back
 * separately so tables can show them and no call is left out.
 */
export async function loadCallConversion(
  companyId: string,
  range: CallConversionRange
): Promise<CallConversionData> {
  const [allRows, aliasToRoster] = await Promise.all([
    prisma.contactAllocationUpdate.findMany({
      where: {
        companyId,
        createdAt: {
          gte: parseCallCenterDayStart(range.fromYmd),
          lte: parseCallCenterDayEnd(range.toYmd),
        },
        // Bulk allocation is not a call. Blank category = N/A (not answered).
        OR: [{ category: null }, { category: { not: "allocation" } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        contactId: true,
        createdAt: true,
        category: true,
        remark: true,
        merchantId: true,
        merchantName: true,
        contact: { select: { assignedMerchant: true } },
      },
    }),
    loadAssignedMerchantAliasMap(companyId),
  ]);
  const rows = allRows.filter((row) => !isBulkImportCallRow(row));

  if (rows.length === 0) return { calls: [], unanswered: [] };

  const merchantOf = await callMerchantResolver(companyId, rows, aliasToRoster);
  const answered = rows.filter((row) => isAnsweredCallCategory(row.category));
  const toCall = (row: (typeof rows)[number]): CallConversionCall => {
    const merchant = merchantOf(row);
    return {
      callId: row.id,
      contactId: row.contactId,
      merchantKey: merchant.value.trim().toLowerCase(),
      merchantLabel: merchant.label,
      ...allocatedMerchantOf(row.contact?.assignedMerchant ?? null, aliasToRoster),
      callAt: row.createdAt,
      callYmd: formatAppIsoDate(row.createdAt),
      orders: [],
    };
  };
  const calls: CallConversionCall[] = answered.map(toCall);
  const unanswered: CallConversionUnansweredCall[] = rows
    .filter((row) => !isAnsweredCallCategory(row.category))
    .map(toCall);

  const callsByContact = new Map<string, CallConversionCall[]>();
  for (const call of calls) {
    const list = callsByContact.get(call.contactId) ?? [];
    list.push(call);
    callsByContact.set(call.contactId, list);
  }

  const channels: ChannelMaps = {
    labelByMerchantKey: new Map(
      [...aliasToRoster.values()].map((r) => [r.value.trim().toLowerCase(), r.label])
    ),
    shopByMerchant: await loadMerchantShopChannels(companyId, aliasToRoster),
    webFallback: dmGeneralMerchant(aliasToRoster),
  };
  const unansweredByContact = new Map<string, CallConversionCall[]>();
  for (const call of unanswered) {
    const list = unansweredByContact.get(call.contactId) ?? [];
    list.push(call);
    unansweredByContact.set(call.contactId, list);
  }
  const contactIds = [...new Set([...callsByContact.keys(), ...unansweredByContact.keys()])];
  const batches: string[][] = [];
  for (let i = 0; i < contactIds.length; i += CONTACT_BATCH) {
    batches.push(contactIds.slice(i, i + CONTACT_BATCH));
  }
  for (let i = 0; i < batches.length; i += BATCH_CONCURRENCY) {
    await Promise.all(
      batches
        .slice(i, i + BATCH_CONCURRENCY)
        .map((batch) =>
          attachOrders(companyId, batch, callsByContact, unansweredByContact, aliasToRoster, channels)
        )
    );
  }
  return { calls, unanswered };
}

/** Row key + label for calls that cannot be credited to any merchant. */
export const CALL_CONVERSION_NOT_ALLOCATED_KEY = "__not_allocated__";
export const CALL_CONVERSION_NOT_ALLOCATED_LABEL = "Not allocated";

type CallMerchantInput = {
  merchantId: string | null;
  merchantName: string | null;
  contact: { assignedMerchant: string | null } | null;
};

export type CallMerchant = {
  value: string;
  label: string;
  /** Who actually saved the call (display name, or saved name for a deleted user). */
  savedBy: string;
  /** caller = a merchant saved it; allocated = credited to the customer's allocated merchant. */
  source: "caller" | "allocated" | "none";
};

/**
 * Merchant credited with a call. Merchants = users with a merchant role (the
 * Insight "Allocated to" roster; aliasToRoster is built from them only).
 * 1. Saved by a merchant-role user → that merchant.
 * 2. Saved by anyone else (loyalty staff, admins, deleted users whose saved
 *    name is not a roster merchant) → the customer's allocated merchant,
 *    matched on MER code / name / email / legacy alias.
 * 3. No allocation, or allocated to a name that is not a merchant → Not allocated.
 */
async function callMerchantResolver(
  companyId: string,
  calls: CallMerchantInput[],
  aliasToRoster: AliasMap
): Promise<(call: CallMerchantInput) => CallMerchant> {
  const userIds = [
    ...new Set(calls.map((c) => c.merchantId).filter((id): id is string => Boolean(id))),
  ];
  const [users, merchantUserIds] = await Promise.all([
    userIds.length === 0
      ? Promise.resolve([])
      : prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, knownName: true, name: true, email: true },
        }),
    listCallCenterMerchantUserIds(companyId),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const merchantIdSet = new Set(merchantUserIds);

  return (call) => {
    const savedBy = labelCallCenterPerformanceMerchant({
      user: call.merchantId ? (userById.get(call.merchantId) ?? null) : null,
      orphanName: call.merchantId ? null : call.merchantName,
    });

    if (call.merchantId && merchantIdSet.has(call.merchantId)) {
      const merchant = resolveAllocatedMerchant(savedBy, aliasToRoster);
      return { ...merchant, savedBy, source: "caller" };
    }
    if (!call.merchantId) {
      // Deleted user: only a saved name that is a roster merchant counts as the caller.
      const roster = aliasToRoster.get(savedBy.trim().toLowerCase());
      if (roster) return { ...roster, savedBy, source: "caller" };
    }

    const allocated = call.contact?.assignedMerchant?.trim();
    const roster = allocated ? aliasToRoster.get(allocated.toLowerCase()) : undefined;
    if (roster) return { ...roster, savedBy, source: "allocated" };

    return {
      value: CALL_CONVERSION_NOT_ALLOCATED_KEY,
      label: CALL_CONVERSION_NOT_ALLOCATED_LABEL,
      savedBy,
      source: "none",
    };
  };
}

export type CallConversionDetailRow = {
  callAt: Date;
  customerName: string;
  phone: string;
  /** Merchant credited in the tables. */
  merchantLabel: string;
  /** Who actually saved the call in Call History. */
  savedBy: string;
  /** Why merchantLabel was chosen: "Saved the call", "Allocated merchant" or "Not allocated". */
  merchantSource: string;
  status: string;
  answered: boolean;
  /** True for every call: answered ones are counted in the first line of Table 1, the rest in its unanswered line. */
  counted: boolean;
  firstOrderYmd: string | null;
  /** Order / invoice number of the first order. */
  firstOrderRef: string;
  /** Who placed the first order (Purchase Channel column, or why none fits). */
  firstOrderPlacedBy: string;
  /** Order fields behind "placed by" (blank when there is no first order). */
  firstOrderSource: CallConversionOrderSource | null;
  daysToFirstOrder: number | null;
  bucketLabel: string;
  remark: string;
};

/**
 * Every Call History row in the range (bulk allocation excluded), oldest
 * first. Answered calls carry the first order credited to them.
 */
export async function loadCallConversionCallDetails(
  companyId: string,
  range: CallConversionRange
): Promise<CallConversionDetailRow[]> {
  const [allRows, aliasToRoster, { calls, unanswered }] = await Promise.all([
    prisma.contactAllocationUpdate.findMany({
      where: {
        companyId,
        createdAt: {
          gte: parseCallCenterDayStart(range.fromYmd),
          lte: parseCallCenterDayEnd(range.toYmd),
        },
        OR: [{ category: null }, { category: { not: "allocation" } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        createdAt: true,
        category: true,
        remark: true,
        merchantId: true,
        merchantName: true,
        contact: { select: { name: true, phoneNumber: true, assignedMerchant: true } },
      },
    }),
    loadAssignedMerchantAliasMap(companyId),
    loadCallConversion(companyId, range),
  ]);

  const rows = allRows.filter((row) => !isBulkImportCallRow(row));
  const merchantOf = await callMerchantResolver(companyId, rows, aliasToRoster);
  const countedByCallId = new Map([...calls, ...unanswered].map((c) => [c.callId, c]));

  return rows.map((row) => {
    const merchant = merchantOf(row);
    const counted = countedByCallId.get(row.id);
    const first = counted ? firstOrderOf(counted) : null;
    const days = counted && first ? daysBetweenYmd(counted.callYmd, first.ymd) : null;
    const bucket = days == null ? null : bucketForDays(days);
    return {
      callAt: row.createdAt,
      customerName: row.contact?.name ?? "",
      phone: row.contact?.phoneNumber ?? "",
      merchantLabel: merchant.label,
      savedBy: merchant.savedBy,
      merchantSource:
        merchant.source === "caller"
          ? "Saved the call"
          : merchant.source === "allocated"
            ? "Allocated merchant"
            : "Not allocated",
      status: row.category?.trim() || "N/A",
      answered: isAnsweredCallCategory(row.category),
      counted: Boolean(counted),
      firstOrderYmd: first?.ymd ?? null,
      firstOrderRef: first?.orderRef ?? "",
      firstOrderPlacedBy: first?.placedBy ?? "",
      firstOrderSource: first?.source ?? null,
      daysToFirstOrder: days,
      bucketLabel: counted
        ? (CALL_CONVERSION_BUCKETS.find((b) => b.key === bucket)?.label ?? "No purchase")
        : "",
      remark: row.remark?.trim() ?? "",
    };
  });
}

/** Max ids / phones per IN list (Postgres allows ~32k bind parameters per query). */
const QUERY_BATCH = 5000;

/** Completed orders since the earliest call whose phone or ERP customer id is in `phones`. */
function findCallOrders(companyId: string, earliestCallYmd: string, phones: string[]) {
  return prisma.order.findMany({
    where: {
      companyId,
      ...customerLifetimeTotalOrderWhere(),
      createdAt: { gte: parseCallCenterDayStart(earliestCallYmd) },
      OR: [{ customerPhone: { in: phones } }, { erpnextCustomerId: { in: phones } }],
    },
    select: {
      id: true,
      createdAt: true,
      customerPhone: true,
      erpnextCustomerId: true,
      discountCodes: true,
      sourceName: true,
      name: true,
      orderNumber: true,
      erpnextInvoiceId: true,
      posProfile: true,
      erpnextWarehouse: true,
      assignedMerchant: {
        select: { knownName: true, name: true, email: true, couponCodes: true },
      },
    },
  });
}

/**
 * "Up to now": every call since calling started. From = the company's first
 * call (same filter as loadCallConversion), To = today. Today..today if none.
 */
export async function resolveAllCallsRange(companyId: string): Promise<CallConversionRange> {
  const today = formatAppIsoDate(new Date());
  const first = await prisma.contactAllocationUpdate.findFirst({
    where: {
      companyId,
      OR: [{ category: null }, { category: { not: "allocation" } }],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { createdAt: true },
  });
  return { fromYmd: first ? formatAppIsoDate(first.createdAt) : today, toYmd: today };
}

/** Fills each call's `orders`: completed orders by phone, credited per assignOrdersToCalls. */
async function attachOrders(
  companyId: string,
  contactIds: string[],
  callsByContact: Map<string, CallConversionCall[]>,
  unansweredByContact: Map<string, CallConversionCall[]>,
  aliasToRoster: AliasMap,
  channels: ChannelMaps
): Promise<void> {
  const contacts = [];
  for (let i = 0; i < contactIds.length; i += QUERY_BATCH) {
    contacts.push(
      ...(await prisma.contactMaster.findMany({
        where: { companyId, id: { in: contactIds.slice(i, i + QUERY_BATCH) } },
        select: { id: true, phoneNumber: true, phones: { select: { phoneNumber: true } } },
      }))
    );
  }

  const phoneIndex = new Map<string, Set<string>>();
  for (const contact of contacts) {
    const phones = collectContactPhonesSync(
      contact.phoneNumber,
      contact.phones.map((p) => p.phoneNumber)
    );
    for (const phone of phones) {
      const ids = phoneIndex.get(phone) ?? new Set<string>();
      ids.add(contact.id);
      phoneIndex.set(phone, ids);
    }
  }
  const phones = [...phoneIndex.keys()];
  if (phones.length === 0) return;

  let earliestCallYmd: string | null = null;
  for (const id of contactIds) {
    for (const call of [...(callsByContact.get(id) ?? []), ...(unansweredByContact.get(id) ?? [])]) {
      if (earliestCallYmd === null || call.callYmd < earliestCallYmd) {
        earliestCallYmd = call.callYmd;
      }
    }
  }
  if (!earliestCallYmd) return;

  // Batches keep each query under the database's bind-parameter limit
  // ("Up to now" can cover every call ever taken). An order matching phones
  // in two batches comes back twice, so keep the first copy only.
  const orderBatches = [];
  for (let i = 0; i < phones.length; i += QUERY_BATCH) {
    const batch = phones.slice(i, i + QUERY_BATCH);
    orderBatches.push(await findCallOrders(companyId, earliestCallYmd, batch));
  }
  const seenOrders = new Set<string>();
  const orders = orderBatches.flat().filter((o) => {
    if (seenOrders.has(o.id)) return false;
    seenOrders.add(o.id);
    return true;
  });

  const ordersByContact = new Map<string, CallConversionOrder[]>();
  for (const order of orders) {
    const merchantKey = resolveOrderMerchantKey(order, aliasToRoster);
    const placement = resolveOrderPlacement(
      {
        sourceName: order.sourceName,
        posProfile: order.posProfile,
        erpnextWarehouse: order.erpnextWarehouse,
        merchantKey,
        merchantLabel: merchantKey
          ? (channels.labelByMerchantKey.get(merchantKey) ?? sellerName(order))
          : null,
        orderRefs: [order.name, order.orderNumber, order.erpnextInvoiceId],
      },
      channels.shopByMerchant,
      channels.webFallback
    );
    const converted: CallConversionOrder = {
      orderId: order.id,
      at: order.createdAt,
      ymd: formatAppIsoDate(order.createdAt),
      merchantKey,
      placement,
      placedBy: placedByLabel(placement, order),
      orderRef: order.erpnextInvoiceId?.trim() || order.name?.trim() || order.orderNumber?.trim() || order.id,
      source: {
        saleType: isPosSale(order.sourceName) ? "Shop (POS)" : "Online",
        merCode: merCodeFromDiscountCodes(order.discountCodes) ?? "",
        assignedMerchant:
          order.assignedMerchant?.knownName?.trim() ||
          order.assignedMerchant?.name?.trim() ||
          order.assignedMerchant?.email?.trim() ||
          "",
        posProfile: order.posProfile?.trim() ?? "",
        warehouse: order.erpnextWarehouse?.trim() ?? "",
      },
    };
    const matched = new Set<string>();
    for (const key of [order.customerPhone, order.erpnextCustomerId]) {
      const k = key?.trim();
      if (!k) continue;
      for (const id of phoneIndex.get(k) ?? []) matched.add(id);
    }
    for (const id of matched) {
      const list = ordersByContact.get(id) ?? [];
      list.push(converted);
      ordersByContact.set(id, list);
    }
  }

  for (const id of contactIds) {
    // Answered and not-answered calls are credited separately, each by its own latest call.
    for (const calls of [callsByContact.get(id) ?? [], unansweredByContact.get(id) ?? []]) {
      const credited = assignOrdersToCalls(calls, ordersByContact.get(id) ?? []);
      for (const call of calls) call.orders = credited.get(call.callId) ?? [];
    }
  }
}

type SellerFields = {
  discountCodes: unknown;
  sourceName: string | null;
  posProfile: string | null;
  assignedMerchant: { knownName: string | null; name: string | null; email: string | null } | null;
};

/** Seller name from the order itself (MER code, else assigned merchant). */
function sellerName(order: SellerFields): string | null {
  const user = order.assignedMerchant;
  return (
    merCodeFromDiscountCodes(order.discountCodes) ??
    (user?.knownName?.trim() || user?.name?.trim() || user?.email?.trim() || null)
  );
}

/** For the call details export: "Online - Imandi", "Shop - OGF" or why no column fits. */
function placedByLabel(placement: CallConversionPlacement | null, order: SellerFields): string {
  if (placement?.group === "online") return `Online - ${placement.label}`;
  if (placement?.group === "shop") return `Shop - ${placement.label}`;
  const seller = sellerName(order) ?? "No merchant";
  return order.sourceName === "pos" || order.sourceName === "erpnext-pos"
    ? `Not matched: shop sale, unknown shop (${seller}${order.posProfile ? ` @ ${order.posProfile}` : ""})`
    : `Not matched: online sale with no merchant`;
}

/**
 * Merchants allocated to a shop (Staff → employee profile: active outlet,
 * else their outlet assignments when these all point to one shop), keyed the
 * same way as resolveOrderMerchantKey so an order by e.g. Semini → OGF.
 */
async function loadMerchantShopChannels(
  companyId: string,
  aliasToRoster: AliasMap
): Promise<Map<string, CallConversionShopKey>> {
  const profiles = await prisma.employeeProfile.findMany({
    where: {
      companyId,
      OR: [{ outletId: { not: null } }, { outletAssignments: { some: {} } }],
    },
    select: {
      outlet: { select: { name: true } },
      outletAssignments: { select: { outlet: { select: { name: true } } } },
      user: { select: { knownName: true, name: true, email: true, couponCodes: true } },
    },
  });

  const out = new Map<string, CallConversionShopKey>();
  for (const profile of profiles) {
    let shop = shopChannelForOutletName(profile.outlet?.name);
    if (!shop) {
      const assigned = new Set(
        profile.outletAssignments
          .map((a) => shopChannelForOutletName(a.outlet.name))
          .filter((k): k is CallConversionShopKey => k !== null)
      );
      if (assigned.size === 1) shop = [...assigned][0];
    }
    if (!shop) continue;
    const user = profile.user;
    const key = resolveMerchantKeyFromLabels(
      [getPrimaryMerCode(user.couponCodes), ...merchantMatchKeysForUser(user)],
      aliasToRoster
    );
    if (key) out.set(key, shop);
  }
  return out;
}

/**
 * Customer's allocated merchant (ContactMaster.assignedMerchant) matched to the
 * merchant roster; blank or a non-merchant label → Not allocated (as Table 1).
 */
function allocatedMerchantOf(
  assignedMerchant: string | null,
  aliasToRoster: AliasMap
): { allocatedKey: string; allocatedLabel: string } {
  const raw = assignedMerchant?.trim();
  const roster = raw ? aliasToRoster.get(raw.toLowerCase()) : undefined;
  return roster
    ? { allocatedKey: roster.value.trim().toLowerCase(), allocatedLabel: roster.label }
    : { allocatedKey: CALL_CONVERSION_NOT_ALLOCATED_KEY, allocatedLabel: CALL_CONVERSION_NOT_ALLOCATED_LABEL };
}

/** DM - General on the merchant roster (MER115 / DM_General), for unclaimed web orders. */
function dmGeneralMerchant(aliasToRoster: AliasMap): CallConversionWebFallback {
  for (const alias of ["MER115", "DM_General", "DM - General", "DM General"]) {
    const roster = aliasToRoster.get(alias.toLowerCase());
    if (roster) return { key: roster.value.trim().toLowerCase(), label: roster.label };
  }
  return { key: "dm_general", label: "DM - General" };
}
