import {
  callUpdateStatusMatch,
  displayCallCenterCategory,
} from "@/lib/contact-call-center-categories";
import { effectiveLoyaltyTierKey } from "@/lib/customer-insight/erp-loyalty";
import { findContactIdsByLastPurchaseLocation } from "@/lib/customer-insight/last-purchase-location";
import {
  foldAbsorbedAdaptTotals,
  lifetimeTotalsByContactId,
} from "@/lib/customer-insight/lifetime-totals-batch";
import {
  collapsePhoneSubsetContacts,
  findPhoneSharePeers,
  releasePreviousNumberAllocations,
  transferAbsorbedNumbers,
} from "@/lib/customer-insight/phone-contact-collapse";
import {
  loyaltyOutreachStageLabel,
  pendingLoyaltySuggestion,
} from "@/lib/customer-insight/loyalty-outreach";
import {
  loyaltyCode,
  loyaltyLabel,
} from "@/lib/customer-insight/loyalty-tier";
import { assignedMerchantExactWhere } from "@/lib/customer-insight/assigned-merchant-where";
import { merchantMatchKeysForUser } from "@/lib/customer-insight/ownership";
import type {
  AllocatedFilterResultDto,
  LoyaltyEligibilityDto,
  LoyaltyTierKey,
} from "@/lib/customer-insight/types";
import {
  findContactsByPurchasedBrandRanked,
  type BrandPurchaseRank,
} from "@/lib/page-data/contact-brand-ids";
import { findContactsByPurchasedItemRanked } from "@/lib/customer-insight/item-filter";
import { findContactsByPurchasedItemStatusRanked } from "@/lib/customer-insight/item-status-filter";
import { resolveAssignedMerchantFilterLabels } from "@/lib/customer-insight/merchant-label-aliases";
import {
  laterDate,
  purchaseAtsForLoadedContacts,
} from "@/lib/customer-insight/first-purchase";
import { prisma } from "@/lib/prisma";

export type MonthDay = { month: number; day: number };

export type OsRegScope = {
  active: boolean;
  includeNew: boolean;
  includeAlready: boolean;
  location: string | undefined;
};

/** Location-only → both kinds. Kind flags without location still apply. */
export function resolveOsRegScope(input: {
  osRegLocation?: string;
  osRegCreated?: boolean;
  osRegAlready?: boolean;
}): OsRegScope {
  const location = input.osRegLocation?.trim() || undefined;
  const includeNew = Boolean(input.osRegCreated);
  const includeAlready = Boolean(input.osRegAlready);
  const kindSpecified = includeNew || includeAlready;
  if (!location && !kindSpecified) {
    return {
      active: false,
      includeNew: false,
      includeAlready: false,
      location: undefined,
    };
  }
  return {
    active: true,
    includeNew: kindSpecified ? includeNew : true,
    includeAlready: kindSpecified ? includeAlready : true,
    location,
  };
}

/** Export never includes already-registered register stamps. */
export function applyOsRegExportGuard(
  scope: OsRegScope,
  forExport?: boolean
): OsRegScope {
  if (!forExport || !scope.active) return scope;
  return { ...scope, includeNew: true, includeAlready: false };
}

export function osRegWhereAnd(scope: OsRegScope): Record<string, unknown>[] {
  if (!scope.active) return [];
  const locationEq = scope.location
    ? {
        osRegLocation: {
          equals: scope.location,
          mode: "insensitive" as const,
        },
      }
    : { osRegLocation: { not: null } };

  if (scope.includeNew && scope.includeAlready) {
    return [locationEq];
  }
  if (scope.includeNew) {
    return [
      { osRegistrationCreated: true },
      ...(scope.location ? [locationEq] : []),
    ];
  }
  return [{ osRegistrationCreated: { not: true } }, locationEq];
}

export type FilterQueryInput = {
  companyId: string;
  viewer: {
    knownName?: string | null;
    name?: string | null;
    email?: string | null;
    couponCodes?: string[] | null;
    roleNames?: string[];
  };
  isAdmin: boolean;
  scopeAllContacts?: boolean;
  brands?: string[];
  items?: string[];
  /** ProductItem.itemStatusCategory values (e.g. VAT_TOP_PRIORITY_BRAND). */
  itemStatusCategories?: string[];
  city?: string;
  /** Admin-only: ContactMaster.assignedMerchant (alias groups expanded). */
  assignedMerchant?: string;
  /** Admin-only: company location id of the contact's latest purchase. */
  purchaseLocationId?: string;
  /** Admin-only: OS registration location (created or already-registered stamp). */
  osRegLocation?: string;
  /** Admin-only: include OS-created (new) registration contacts. */
  osRegCreated?: boolean;
  /** Admin-only: include already-registered contacts stamped via register. */
  osRegAlready?: boolean;
  /** Registered ContactMaster.loyaltyAssignedTier, matching the results badge. */
  customerType?: LoyaltyTierKey;
  minTotal?: number;
  maxTotal?: number;
  birthdayFrom?: MonthDay;
  birthdayTo?: MonthDay;
  lastContactedFrom?: string;
  lastContactedTo?: string;
  /** Latest ContactAllocationUpdate with category=allocation (Colombo day). */
  allocatedFrom?: string;
  allocatedTo?: string;
  loyaltyRegisteredFrom?: string;
  loyaltyRegisteredTo?: string;
  notInterestedInLoyalty?: boolean;
  noPurchaseFrom?: string;
  noPurchaseTo?: string;
  noPurchaseMonths?: 3 | 6;
  /** Last purchase on or after this Colombo calendar day (YYYY-MM-DD). */
  purchasedFrom?: string;
  /** Last purchase on or before this Colombo calendar day (YYYY-MM-DD). */
  purchasedTo?: string;
  /** ContactMaster.category — latest call update status. */
  callUpdateStatus?: string;
  page: number;
  pageSize: number;
  /** When true, return all matches instead of one page. */
  forExport?: boolean;
  /** Avoid repeating the full count on each page of a streamed export. */
  skipTotalCount?: boolean;
};

/** Item-rank slice only. Unranked tot/city/birthday filters scan full admin or assigned set. */
const FILTER_CANDIDATE_CAP = 800;

/**
 * Fast SQL page uses cached purchaseTotalValue, which is not Lifetime.
 * Min/max must load candidates and compare live Lifetime instead.
 */
export function insightFilterSqlPaginate(input: {
  hasBrands: boolean;
  hasItemScope: boolean;
  needLastContacted: boolean;
  needAllocated: boolean;
  birthdayFrom?: MonthDay;
  purchaseLocationId?: string | null;
  minTotal?: number;
  maxTotal?: number;
}): boolean {
  return (
    !input.hasBrands &&
    !input.hasItemScope &&
    !input.needLastContacted &&
    !input.needAllocated &&
    !input.birthdayFrom &&
    !input.purchaseLocationId &&
    input.minTotal == null &&
    input.maxTotal == null
  );
}

const LAST_CONTACTED_ID_CHUNK = 4_000;

export function matchesBirthdayThisMonth(
  birthMonth: number | null | undefined,
  now = new Date()
): boolean {
  if (birthMonth == null || birthMonth < 1 || birthMonth > 12) return false;
  return birthMonth === now.getMonth() + 1;
}

/** Ordinal day-of-year style key for month-day (non-leap Feb 29 → 60). */
export function monthDayKey(month: number, day: number): number {
  return month * 100 + day;
}

/** Union spend maps (OR): contact matches if they bought any selected brand/item. */
export function mergeRankedSpendMaps(
  rankLists: Array<Array<{ contactId: string; spend: number }>>
): { spendById: Map<string, number>; sortedContactIds: string[] } {
  const spendById = new Map<string, number>();
  for (const ranks of rankLists) {
    for (const row of ranks) {
      spendById.set(
        row.contactId,
        (spendById.get(row.contactId) ?? 0) + row.spend
      );
    }
  }
  const sortedContactIds = [...spendById.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([contactId]) => contactId);
  return { spendById, sortedContactIds };
}

/**
 * Newest completed brand purchase across OR-selected brands.
 * Used so Purchased from / No purchase date filters scope to the brand, not overall last buy.
 */
export function mergeBrandLastPurchaseAts(
  rankLists: BrandPurchaseRank[][]
): Map<string, Date> {
  const lastById = new Map<string, Date>();
  for (const ranks of rankLists) {
    for (const row of ranks) {
      if (!row.lastPurchaseAt) continue;
      const next = laterDate(lastById.get(row.contactId), row.lastPurchaseAt);
      if (next) lastById.set(row.contactId, next);
    }
  }
  return lastById;
}

/** Fold absorbed-contact brand last dates onto keepers (newest wins). */
export function transferAbsorbedDates(
  dateById: Map<string, Date>,
  absorbedIdsByKeeperId: Map<string, string[]>
) {
  for (const [keeperId, absorbed] of absorbedIdsByKeeperId) {
    let best = dateById.get(keeperId) ?? null;
    for (const id of absorbed) {
      const at = dateById.get(id);
      if (at) best = laterDate(best, at);
      dateById.delete(id);
    }
    if (best) dateById.set(keeperId, best);
  }
}

const CONTACT_ID_IN_CHUNK = 800;
const CONTACT_ID_PAGE = 500;

async function findContactsByIds(
  ids: string[],
  where: Record<string, unknown>,
  select: Record<string, unknown>
): Promise<ContactCandidate[]> {
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CONTACT_ID_IN_CHUNK) {
    chunks.push(ids.slice(i, i + CONTACT_ID_IN_CHUNK));
  }
  const rows = (
    await Promise.all(
      chunks.map((slice) =>
        prisma.contactMaster.findMany({
          where: { ...where, id: { in: slice } } as never,
          select: select as never,
        })
      )
    )
  ).flat() as ContactCandidate[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered: ContactCandidate[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (row) ordered.push(row);
  }
  return ordered;
}

async function findAllMatchingContactIds(
  where: Record<string, unknown>
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.contactMaster.findMany({
      where: where as never,
      select: { id: true },
      orderBy: { id: "asc" },
      take: CONTACT_ID_PAGE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (page.length === 0) break;
    for (const row of page) ids.push(row.id);
    if (page.length < CONTACT_ID_PAGE) break;
    cursor = page[page.length - 1]!.id;
  }
  return ids;
}

/**
 * True when birth month-day falls in [from, to] inclusive.
 * Supports year wrap (e.g. Dec 20 – Jan 5).
 */
export function matchesBirthdayRange(
  birthMonth: number | null | undefined,
  birthDay: number | null | undefined,
  from: MonthDay,
  to: MonthDay
): boolean {
  if (
    birthMonth == null ||
    birthDay == null ||
    birthMonth < 1 ||
    birthMonth > 12 ||
    birthDay < 1 ||
    birthDay > 31
  ) {
    return false;
  }
  const b = monthDayKey(birthMonth, birthDay);
  const f = monthDayKey(from.month, from.day);
  const t = monthDayKey(to.month, to.day);
  if (f <= t) return b >= f && b <= t;
  return b >= f || b <= t;
}

export function noPurchaseCutoff(months: 3 | 6, now = new Date()): Date {
  const d = new Date(now.getTime());
  d.setMonth(d.getMonth() - months);
  return d;
}

export function hasNoPurchaseWithinMonths(
  lastPurchaseAt: Date | string | null | undefined,
  months: 3 | 6,
  now = new Date()
): boolean {
  if (lastPurchaseAt == null || lastPurchaseAt === "") return true;
  const last =
    lastPurchaseAt instanceof Date
      ? lastPurchaseAt
      : new Date(lastPurchaseAt);
  if (Number.isNaN(last.getTime())) return true;
  return last.getTime() < noPurchaseCutoff(months, now).getTime();
}

/** No purchase overlapping [from, to] inclusive Colombo calendar days (UTC noon approx). */
export function hasNoPurchaseInDateRange(
  lastPurchaseAt: Date | string | null | undefined,
  fromYmd: string,
  toYmd: string
): boolean {
  const from = new Date(`${fromYmd}T00:00:00+05:30`);
  const to = new Date(`${toYmd}T23:59:59.999+05:30`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return false;
  if (lastPurchaseAt == null || lastPurchaseAt === "") return true;
  const last =
    lastPurchaseAt instanceof Date
      ? lastPurchaseAt
      : new Date(lastPurchaseAt);
  if (Number.isNaN(last.getTime())) return true;
  return last.getTime() < from.getTime() || last.getTime() > to.getTime();
}

function startOfColomboDay(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+05:30`);
}

function endOfColomboDay(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999+05:30`);
}

/**
 * Inclusive Colombo-day bounds for completed-sale last purchase
 * (`ContactMaster.purchaseLastOrderAt` — Cosmo createdAt / Adapt invoiceDate).
 * Null when unset.
 */
export function purchasedAtBounds(
  fromYmd?: string,
  toYmd?: string
): { gte?: Date; lte?: Date } | null {
  const from = fromYmd?.trim();
  const to = toYmd?.trim();
  if (!from && !to) return null;
  const bounds: { gte?: Date; lte?: Date } = {};
  if (from) bounds.gte = startOfColomboDay(from);
  if (to) bounds.lte = endOfColomboDay(to);
  return bounds;
}

/** SQL: completed last purchase not inside [from, to] (never bought counts). */
export function noPurchaseDateRangeWhere(fromYmd: string, toYmd: string) {
  const from = startOfColomboDay(fromYmd);
  const to = endOfColomboDay(toYmd);
  return {
    OR: [
      { purchaseLastOrderAt: null },
      { purchaseLastOrderAt: { lt: from } },
      { purchaseLastOrderAt: { gt: to } },
    ],
  };
}

export function noPurchaseMonthsWhere(months: 3 | 6, now = new Date()) {
  return {
    OR: [
      { purchaseLastOrderAt: null },
      { purchaseLastOrderAt: { lt: noPurchaseCutoff(months, now) } },
    ],
  };
}

/** Same meaning as effectiveLoyaltyTierKey: anything not gold/platinum is standard. */
export function customerTypeWhere(type: LoyaltyTierKey) {
  if (type !== "standard") return { loyaltyAssignedTier: type };
  return {
    OR: [
      { loyaltyAssignedTier: null },
      { loyaltyAssignedTier: { notIn: ["gold", "platinum"] } },
    ],
  };
}

function andWhere(where: Record<string, unknown>, clause: unknown) {
  const existingAnd = Array.isArray(where.AND)
    ? (where.AND as unknown[])
    : where.AND
      ? [where.AND]
      : [];
  where.AND = [...existingAnd, clause];
}

type ContactCandidate = {
  id: string;
  name: string;
  phoneNumber: string | null;
  email: string | null;
  assignedMerchant: string | null;
  birthMonth: number | null;
  birthDay: number | null;
  lastPurchaseAt: Date | null;
  loyaltyAssignedAt: Date | null;
  loyaltyAssignedTier: string | null;
  loyaltyOutreachStatus: string | null;
  category: string | null;
  osRegistrationCreated: boolean;
  phones: { phoneNumber: string }[];
  emails: { email: string }[];
  updatedAt: Date;
};

function insightFilterNeedsPhonePeers(input: FilterQueryInput): boolean {
  if (!(input.scopeAllContacts ?? input.isAdmin)) return true;
  return Boolean(
    input.assignedMerchant?.trim() ||
      input.city?.trim() ||
      input.customerType ||
      input.purchaseLocationId?.trim() ||
      (input.brands && input.brands.length > 0) ||
      (input.items && input.items.length > 0) ||
      (input.itemStatusCategories && input.itemStatusCategories.length > 0) ||
      input.birthdayFrom ||
      input.birthdayTo ||
      input.lastContactedFrom ||
      input.lastContactedTo ||
      input.allocatedFrom ||
      input.allocatedTo ||
      input.loyaltyRegisteredFrom ||
      input.loyaltyRegisteredTo ||
      input.notInterestedInLoyalty ||
      input.noPurchaseFrom ||
      input.noPurchaseTo ||
      input.noPurchaseMonths ||
      input.purchasedFrom ||
      input.purchasedTo ||
      input.callUpdateStatus?.trim() ||
      input.osRegLocation?.trim() ||
      input.osRegCreated ||
      input.osRegAlready
  );
}

async function buildAllocationWhere(input: FilterQueryInput): Promise<{
  empty: boolean;
  where: Record<string, unknown>;
}> {
  const labels = merchantMatchKeysForUser(input.viewer);
  const scopeAll = Boolean(input.scopeAllContacts ?? input.isAdmin);

  const where: Record<string, unknown> = {
    companyId: input.companyId,
  };

  if (scopeAll) {
    // all company contacts
  } else if (labels.length === 0) {
    return { empty: true, where };
  } else {
    where.AND = [await assignedMerchantExactWhere(input.companyId, labels)];
  }

  if (input.customerType) andWhere(where, customerTypeWhere(input.customerType));

  if (input.loyaltyRegisteredFrom || input.loyaltyRegisteredTo) {
    const assignedAt: Record<string, Date> = {};
    if (input.loyaltyRegisteredFrom) {
      assignedAt.gte = startOfColomboDay(input.loyaltyRegisteredFrom);
    }
    if (input.loyaltyRegisteredTo) {
      assignedAt.lte = endOfColomboDay(input.loyaltyRegisteredTo);
    }
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [
      ...existingAnd,
      { loyaltyAssignedAt: assignedAt },
      { loyaltyAssignedTier: { not: null } },
    ];
  }

  if (input.notInterestedInLoyalty) {
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [...existingAnd, { loyaltyOutreachStatus: "not_interested" }];
  }

  const callUpdateStatus = callUpdateStatusMatch(input.callUpdateStatus);
  if (callUpdateStatus) {
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [...existingAnd, callUpdateStatus];
  }

  const cityNeedle = input.city?.trim();
  if (cityNeedle) {
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [
      ...existingAnd,
      { city: { equals: cityNeedle, mode: "insensitive" as const } },
    ];
  }

  const osRegScope = applyOsRegExportGuard(
    resolveOsRegScope(input),
    input.forExport
  );
  const osRegClause = osRegWhereAnd(osRegScope);
  if (osRegClause.length > 0) {
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [...existingAnd, ...osRegClause];
  }

  // Brand selected → purchase dates come from brand scan (post-filter), not overall last buy.
  const brandScopedPurchaseDates = (input.brands ?? []).some((b) => b.trim());

  const purchasedBounds = purchasedAtBounds(input.purchasedFrom, input.purchasedTo);
  if (purchasedBounds && !brandScopedPurchaseDates) {
    andWhere(where, { purchaseLastOrderAt: purchasedBounds });
  }

  if (input.noPurchaseFrom && input.noPurchaseTo && !brandScopedPurchaseDates) {
    andWhere(where, noPurchaseDateRangeWhere(input.noPurchaseFrom, input.noPurchaseTo));
  }

  if (
    (input.noPurchaseMonths === 3 || input.noPurchaseMonths === 6) &&
    !brandScopedPurchaseDates
  ) {
    andWhere(where, noPurchaseMonthsWhere(input.noPurchaseMonths));
  }

  const assignedNeedle = input.assignedMerchant?.trim();
  if (assignedNeedle) {
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    const assignedAliases = await resolveAssignedMerchantFilterLabels(
      input.companyId,
      assignedNeedle
    );
    where.AND = [
      ...existingAnd,
      assignedAliases.length <= 1
        ? {
            assignedMerchant: {
              equals: assignedAliases[0] ?? assignedNeedle,
              mode: "insensitive" as const,
            },
          }
        : {
            OR: assignedAliases.map((alias) => ({
              assignedMerchant: {
                equals: alias,
                mode: "insensitive" as const,
              },
            })),
          },
    ];
  }

  return { empty: false, where };
}

async function lastContactedMap(
  companyId: string,
  contactIds: string[]
): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  if (contactIds.length === 0) return map;

  const chunks: string[][] = [];
  for (let i = 0; i < contactIds.length; i += LAST_CONTACTED_ID_CHUNK) {
    chunks.push(contactIds.slice(i, i + LAST_CONTACTED_ID_CHUNK));
  }

  const grouped = await Promise.all(
    chunks.map((slice) =>
      prisma.contactAllocationUpdate.groupBy({
        by: ["contactId"],
        where: {
          companyId,
          contactId: { in: slice },
          NOT: { category: "allocation" },
        },
        _max: { createdAt: true },
      })
    )
  );

  for (const rows of grouped) {
    for (const row of rows) {
      if (row._max.createdAt) map.set(row.contactId, row._max.createdAt);
    }
  }
  return map;
}

/** Latest allocation event (category=allocation) per contact. */
async function allocationAtMap(
  companyId: string,
  contactIds: string[]
): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  if (contactIds.length === 0) return map;

  const chunks: string[][] = [];
  for (let i = 0; i < contactIds.length; i += LAST_CONTACTED_ID_CHUNK) {
    chunks.push(contactIds.slice(i, i + LAST_CONTACTED_ID_CHUNK));
  }

  const grouped = await Promise.all(
    chunks.map((slice) =>
      prisma.contactAllocationUpdate.groupBy({
        by: ["contactId"],
        where: {
          companyId,
          contactId: { in: slice },
          category: "allocation",
        },
        _max: { createdAt: true },
      })
    )
  );

  for (const rows of grouped) {
    for (const row of rows) {
      if (row._max.createdAt) map.set(row.contactId, row._max.createdAt);
    }
  }
  return map;
}

function inColomboDateRange(
  at: Date | undefined,
  fromYmd?: string,
  toYmd?: string
): boolean {
  if (!fromYmd && !toYmd) return true;
  if (!at) return false;
  if (fromYmd && at.getTime() < startOfColomboDay(fromYmd).getTime()) return false;
  if (toYmd && at.getTime() > endOfColomboDay(toYmd).getTime()) return false;
  return true;
}

export async function filterAllocatedContacts(
  input: FilterQueryInput
): Promise<AllocatedFilterResultDto> {
  const emptyResult = (): AllocatedFilterResultDto => ({
    items: [],
    pagination: { page: input.page, pageSize: input.pageSize, total: 0 },
  });

  const { empty, where } = await buildAllocationWhere(input);
  if (empty) return emptyResult();

  const purchaseLocationId = input.purchaseLocationId?.trim() || null;
  if (purchaseLocationId) {
    const locationContactIds = await findContactIdsByLastPurchaseLocation(
      input.companyId,
      purchaseLocationId
    );
    if (locationContactIds.length === 0) return emptyResult();
    const existingAnd = Array.isArray(where.AND)
      ? (where.AND as unknown[])
      : where.AND
        ? [where.AND]
        : [];
    where.AND = [...existingAnd, { id: { in: locationContactIds } }];
  }

  const brandNeedles = (input.brands ?? []).map((b) => b.trim()).filter(Boolean);
  const itemNeedles = (input.items ?? []).map((i) => i.trim()).filter(Boolean);
  const statusNeedles = (input.itemStatusCategories ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const hasBrands = brandNeedles.length > 0;
  const hasItems = itemNeedles.length > 0;
  const hasStatus = statusNeedles.length > 0;
  /** Item label and/or live ProductItem status — both contribute to itemSpend. */
  const hasItemScope = hasItems || hasStatus;

  const allocationScoped =
    !(input.scopeAllContacts ?? input.isAdmin) ||
    Boolean(input.assignedMerchant?.trim());
  let brandContactScope: string[] | undefined;
  if (hasBrands && allocationScoped) {
    brandContactScope = await findAllMatchingContactIds(where);
    if (brandContactScope.length === 0) return emptyResult();
  }

  const brandRankLists = hasBrands
    ? await Promise.all(
        brandNeedles.map((brand) =>
          findContactsByPurchasedBrandRanked(input.companyId, brand, {
            contactIds: brandContactScope,
          })
        )
      )
    : [];
  const { spendById: brandSpendById, sortedContactIds: brandSortedIds } =
    mergeRankedSpendMaps(
      brandRankLists.map((ranks) =>
        ranks.map((r) => ({ contactId: r.contactId, spend: r.brandSpend }))
      )
    );
  const brandLastPurchaseById = hasBrands
    ? mergeBrandLastPurchaseAts(brandRankLists)
    : new Map<string, Date>();

  if (hasBrands && brandSortedIds.length === 0) {
    return emptyResult();
  }

  const itemRankLists = hasItems
    ? await Promise.all(
        itemNeedles.map((item) =>
          findContactsByPurchasedItemRanked(
            input.companyId,
            item,
            hasBrands ? brandNeedles : null
          )
        )
      )
    : [];
  const statusRankList = hasStatus
    ? await findContactsByPurchasedItemStatusRanked(
        input.companyId,
        statusNeedles,
        hasBrands ? brandNeedles : null
      )
    : [];
  const { spendById: itemSpendById, sortedContactIds: itemSortedIds } =
    mergeRankedSpendMaps([
      ...itemRankLists.map((ranks) =>
        ranks.map((r) => ({ contactId: r.contactId, spend: r.itemSpend }))
      ),
      ...(hasStatus
        ? [
            statusRankList.map((r) => ({
              contactId: r.contactId,
              spend: r.itemSpend,
            })),
          ]
        : []),
    ]);
  const itemContactIds = hasItemScope ? new Set(itemSortedIds) : null;
  if (hasItemScope && (!itemContactIds || itemContactIds.size === 0)) {
    return emptyResult();
  }

  const needLastContacted = Boolean(
    input.lastContactedFrom || input.lastContactedTo
  );
  const needAllocated = Boolean(input.allocatedFrom || input.allocatedTo);
  const sqlPaginate = insightFilterSqlPaginate({
    hasBrands,
    hasItemScope,
    needLastContacted,
    needAllocated,
    birthdayFrom: input.birthdayFrom,
    purchaseLocationId,
    minTotal: input.minTotal,
    maxTotal: input.maxTotal,
  });

  let sqlPageTotal: number | null = null;
  let candidates: ContactCandidate[];

  const select = {
    id: true,
    name: true,
    phoneNumber: true,
    email: true,
    assignedMerchant: true,
    birthMonth: true,
    birthDay: true,
    lastPurchaseAt: true,
    loyaltyAssignedAt: true,
    loyaltyAssignedTier: true,
    loyaltyOutreachStatus: true,
    category: true,
    osRegistrationCreated: true,
    phones: { select: { phoneNumber: true } },
    emails: { select: { email: true } },
    updatedAt: true,
  } as const;

  if (sqlPaginate && (input.minTotal != null || input.maxTotal != null)) {
    const totalFilter: Record<string, number> = {};
    if (input.minTotal != null) totalFilter.gte = input.minTotal;
    if (input.maxTotal != null) totalFilter.lte = input.maxTotal;
    andWhere(where, { purchaseTotalValue: totalFilter });
  }

  if (hasBrands) {
    const brandIds = brandSortedIds.filter((id) =>
      itemContactIds ? itemContactIds.has(id) : true
    );
    candidates = await findContactsByIds(brandIds, where, select);
  } else if (itemContactIds) {
    const ids = input.forExport ? itemSortedIds : itemSortedIds.slice(0, FILTER_CANDIDATE_CAP);
    candidates = await findContactsByIds(ids, where, select);
  } else if (sqlPaginate) {
    sqlPageTotal = input.skipTotalCount ? 0 : await prisma.contactMaster.count({ where: where as never });
    const skip = input.forExport ? 0 : (input.page - 1) * input.pageSize;
    const take = input.forExport ? undefined : input.pageSize;
    candidates = (await prisma.contactMaster.findMany({
      where: where as never,
      select: select as never,
      orderBy: [{ purchaseTotalValue: "desc" }, { id: "asc" }],
      skip,
      ...(take != null ? { take } : {}),
    })) as ContactCandidate[];
  } else {
    const ids = await findAllMatchingContactIds(where);
    candidates = await findContactsByIds(ids, where, select);
  }

  const candidateIds = candidates.map((c) => c.id);
  const [contacted, allocatedAt, purchaseAts] = await Promise.all([
    lastContactedMap(input.companyId, candidateIds),
    needAllocated
      ? allocationAtMap(input.companyId, candidateIds)
      : Promise.resolve(new Map<string, Date>()),
    purchaseAtsForLoadedContacts(input.companyId, candidates),
  ]);

  const eligible: ContactCandidate[] = [];
  for (const contact of candidates) {
    if (input.birthdayFrom && input.birthdayTo) {
      if (
        !matchesBirthdayRange(
          contact.birthMonth,
          contact.birthDay,
          input.birthdayFrom,
          input.birthdayTo
        )
      ) {
        continue;
      }
    }

    if (
      needLastContacted &&
      !inColomboDateRange(
        contacted.get(contact.id),
        input.lastContactedFrom,
        input.lastContactedTo
      )
    ) {
      continue;
    }

    if (
      needAllocated &&
      !inColomboDateRange(
        allocatedAt.get(contact.id),
        input.allocatedFrom,
        input.allocatedTo
      )
    ) {
      continue;
    }

    // Same rule as insight detail: newest completed Cosmo createdAt / Adapt invoiceDate.
    // With brand filter: use that brand's last completed sale, not overall last buy.
    // Do not merge ContactMaster.lastPurchaseAt (place-stamp; can be in-progress / void).
    const lastPurchaseAt = hasBrands
      ? brandLastPurchaseById.get(contact.id) ?? null
      : purchaseAts.last.get(contact.id) ?? null;

    if (!sqlPaginate) {
      if (
        !inColomboDateRange(
          lastPurchaseAt ?? undefined,
          input.purchasedFrom,
          input.purchasedTo
        )
      ) {
        continue;
      }

      if (input.noPurchaseMonths === 3 || input.noPurchaseMonths === 6) {
        if (!hasNoPurchaseWithinMonths(lastPurchaseAt, input.noPurchaseMonths)) {
          continue;
        }
      }

      if (input.noPurchaseFrom && input.noPurchaseTo) {
        if (
          !hasNoPurchaseInDateRange(
            lastPurchaseAt,
            input.noPurchaseFrom,
            input.noPurchaseTo
          )
        ) {
          continue;
        }
      }
    }

    eligible.push(contact);
  }

  const peers = insightFilterNeedsPhonePeers(input)
    ? await findPhoneSharePeers(input.companyId, eligible)
    : [];
  const collapsed = collapsePhoneSubsetContacts([...eligible, ...peers]);
  await releasePreviousNumberAllocations(
    input.companyId,
    [...eligible, ...peers],
    collapsed.absorbedIdsByKeeperId
  );
  const absorbedIds = new Set(
    [...collapsed.absorbedIdsByKeeperId.values()].flat()
  );
  const presentIds = new Set(eligible.map((contact) => contact.id));
  const missingKeeperIds = [...collapsed.absorbedIdsByKeeperId.keys()].filter(
    (id) => !presentIds.has(id)
  );
  const fetchedKeepers =
    missingKeeperIds.length > 0
      ? await findContactsByIds(missingKeeperIds, where, select)
      : [];
  if (fetchedKeepers.length > 0) {
    const keeperAts = await purchaseAtsForLoadedContacts(
      input.companyId,
      fetchedKeepers
    );
    for (const [id, at] of keeperAts.first) purchaseAts.first.set(id, at);
    for (const [id, at] of keeperAts.last) purchaseAts.last.set(id, at);
  }
  const linkedEligible = [
    ...(absorbedIds.size > 0
      ? eligible.filter((contact) => !absorbedIds.has(contact.id))
      : eligible),
    ...fetchedKeepers,
  ];
  const keptIds = new Set(linkedEligible.map((contact) => contact.id));
  const absorbedIdsByKeeperId = new Map<string, string[]>();
  for (const [keeperId, ids] of collapsed.absorbedIdsByKeeperId) {
    if (!keptIds.has(keeperId)) continue;
    absorbedIdsByKeeperId.set(keeperId, ids);
  }
  transferAbsorbedNumbers(brandSpendById, absorbedIdsByKeeperId);
  transferAbsorbedNumbers(itemSpendById, absorbedIdsByKeeperId);
  if (hasBrands) {
    transferAbsorbedDates(brandLastPurchaseById, absorbedIdsByKeeperId);
  }

  const lifetimeById = await lifetimeTotalsByContactId(
    input.companyId,
    linkedEligible
  );
  await foldAbsorbedAdaptTotals(
    input.companyId,
    lifetimeById,
    absorbedIdsByKeeperId
  );

  const osRegScopeActive = applyOsRegExportGuard(
    resolveOsRegScope(input),
    input.forExport
  ).active;

  const scored: Array<{
    contactId: string;
    name: string;
    phoneNumber: string | null;
    lifetimeTotal: number;
    brandSpend: number | null;
    itemSpend: number | null;
    assignedMerchant: string | null;
    lastPurchaseAt: Date | null;
    lastContactedAt: Date | null;
    callUpdateStatus: string;
    key: LoyaltyTierKey;
    loyaltyEligibility: LoyaltyEligibilityDto | null;
    loyaltyOutreachStatus: string | null;
    osRegKind: "new" | "already_registered" | null;
  }> = [];

  for (const contact of linkedEligible) {
    const lifetimeTotal = lifetimeById.get(contact.id) ?? 0;

    // Registered badge vs pending Gold/Platinum eligibility (spend-based).
    const key = effectiveLoyaltyTierKey(contact.loyaltyAssignedTier);
    const pending = pendingLoyaltySuggestion(
      contact.loyaltyAssignedTier,
      lifetimeTotal
    );
    const loyaltyEligibility: LoyaltyEligibilityDto | null = pending
      ? {
          suggestedTier: pending.suggestedTier,
          kind: pending.kind,
          currentAssigned: pending.currentAssigned,
        }
      : null;
    if (!sqlPaginate) {
      if (input.minTotal != null && lifetimeTotal < input.minTotal) continue;
      if (input.maxTotal != null && lifetimeTotal > input.maxTotal) continue;
    }

    const brandSpend = hasBrands
      ? brandSpendById.has(contact.id)
        ? brandSpendById.get(contact.id) ?? 0
        : null
      : null;
    if (hasBrands && !brandSpendById.has(contact.id)) continue;

    const itemSpend = hasItemScope
      ? itemSpendById.has(contact.id)
        ? itemSpendById.get(contact.id) ?? 0
        : null
      : null;
    if (hasItemScope && !itemSpendById.has(contact.id)) continue;

    scored.push({
      contactId: contact.id,
      name: contact.name,
      phoneNumber: contact.phoneNumber,
      lifetimeTotal,
      brandSpend,
      itemSpend,
      assignedMerchant: contact.assignedMerchant,
      lastPurchaseAt: hasBrands
        ? brandLastPurchaseById.get(contact.id) ?? null
        : purchaseAts.last.get(contact.id) ?? null,
      lastContactedAt: contacted.get(contact.id) ?? null,
      callUpdateStatus: displayCallCenterCategory(contact.category),
      key,
      loyaltyEligibility,
      loyaltyOutreachStatus: contact.loyaltyOutreachStatus,
      osRegKind: osRegScopeActive
        ? contact.osRegistrationCreated
          ? "new"
          : "already_registered"
        : null,
    });
  }

  if (hasItemScope) {
    scored.sort((a, b) => {
      const spendDiff = (b.itemSpend ?? 0) - (a.itemSpend ?? 0);
      if (spendDiff !== 0) return spendDiff;
      return b.lifetimeTotal - a.lifetimeTotal;
    });
  } else if (hasBrands) {
    scored.sort((a, b) => {
      const spendDiff = (b.brandSpend ?? 0) - (a.brandSpend ?? 0);
      if (spendDiff !== 0) return spendDiff;
      return b.lifetimeTotal - a.lifetimeTotal;
    });
  } else if (!sqlPaginate) {
    scored.sort((a, b) => b.lifetimeTotal - a.lifetimeTotal);
  }

  const total = sqlPageTotal ?? scored.length;
  const exportRows = input.forExport ? scored : null;
  const start = (input.page - 1) * input.pageSize;
  const pageItems =
    exportRows ??
    (sqlPageTotal != null ? scored : scored.slice(start, start + input.pageSize));
  return {
    items: pageItems.map((row) => {
      return {
        contactId: row.contactId,
        name: row.name,
        phoneNumber: row.phoneNumber,
        lifetimeTotal: row.lifetimeTotal,
        brandSpend: row.brandSpend,
        itemSpend: row.itemSpend,
        loyalty: {
          key: row.key,
          label: loyaltyLabel(row.key),
          code: loyaltyCode(row.key),
        },
        loyaltyEligibility: row.loyaltyEligibility,
        assignedMerchant: row.assignedMerchant,
        lastPurchaseAt: row.lastPurchaseAt?.toISOString() ?? null,
        firstPurchaseAt: purchaseAts.first.get(row.contactId)?.toISOString() ?? null,
        lastContactedAt: row.lastContactedAt?.toISOString() ?? null,
        callUpdateStatus: row.callUpdateStatus,
        loyaltyOutreachStatus: row.loyaltyOutreachStatus,
        loyaltyStage: loyaltyOutreachStageLabel(row.loyaltyOutreachStatus) || null,
        osRegKind: row.osRegKind,
      };
    }),
    pagination: {
      page: input.forExport ? 1 : input.page,
      pageSize: input.forExport ? pageItems.length : input.pageSize,
      total,
    },
  };
}
