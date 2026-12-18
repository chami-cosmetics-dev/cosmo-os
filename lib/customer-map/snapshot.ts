/** Customer Map read path: from the snapshot when there is one, else the slow live count. */

import { effectiveLoyaltyTierKey } from "@/lib/customer-insight/erp-loyalty";
import {
  createCustomerMapTally,
  type CustomerMapResult,
  type CustomerMapSale,
} from "@/lib/customer-map/calc";
import { loadExcludedKeys } from "@/lib/customer-map/excluded-numbers";
import type { CallConversionShopKey } from "@/lib/customer-insight/call-conversion-channel";
import { DISTRICTS } from "@/lib/customer-map/district";
import {
  loadCustomerMap,
  type CustomerMapFilters,
} from "@/lib/customer-map/load";
import { syncCustomerMap } from "@/lib/customer-map/sync";
import {
  parseCallCenterDayEnd,
  parseCallCenterDayStart,
} from "@/lib/page-data/call-center-performance";
import { prisma } from "@/lib/prisma";

/** How long a page load may spend catching the snapshot up before it just reads what is there. */
const CATCH_UP_MS = 10_000;
/** A page load only checks for new orders when the last check is older than this. */
const CATCH_UP_EVERY_MS = 5 * 60_000;

export type CustomerMapSource = {
  source: "snapshot" | "live";
  /** When the snapshot last checked for changes (null for a live count). */
  updatedAt: Date | null;
};

/** The sync state once a full snapshot exists; null before that, or when the tables are not there yet. */
async function snapshotState(companyId: string) {
  try {
    const state = await prisma.customerMapSyncState.findUnique({ where: { companyId } });
    return state?.lastFullBuildAt ? state : null;
  } catch (error) {
    // For example the migration has not been applied to this database yet: use the live count.
    console.error("[customer-map] snapshot unavailable, counting live", error);
    return null;
  }
}

const isStale = (state: { lastSyncAt: Date | null; fullBuildStartedAt: Date | null }) =>
  // A full pass in progress is the cron's job; do not take it over from a page load.
  !state.fullBuildStartedAt &&
  (!state.lastSyncAt || Date.now() - state.lastSyncAt.getTime() > CATCH_UP_EVERY_MS);

/** Bring the snapshot up to date with new and changed orders; never fails the page. */
async function catchUp(companyId: string) {
  try {
    await syncCustomerMap(companyId, { budgetMs: CATCH_UP_MS });
  } catch (error) {
    console.error("[customer-map] catch-up failed", error);
  }
}

async function snapshotTally(companyId: string, filters: CustomerMapFilters) {
  const saleDate = {
    ...(filters.fromYmd ? { gte: parseCallCenterDayStart(filters.fromYmd) } : {}),
    ...(filters.toYmd ? { lte: parseCallCenterDayEnd(filters.toYmd) } : {}),
  };
  const [groups, loyalContacts, leftOutKeys] = await Promise.all([
    prisma.customerMapSale.groupBy({
      by: ["customerKey", "channel", "district", "city", "shopKey", "unmatchedLabel"],
      where: { companyId, ...(Object.keys(saleDate).length ? { saleDate } : {}) },
      _count: { _all: true },
    }),
    // Loyalty is the customer's tier today, so it is read now, not stored with each sale.
    prisma.contactMaster.findMany({
      where: { companyId, loyaltyAssignedTier: { not: null } },
      select: { id: true, loyaltyAssignedTier: true },
    }),
    loadExcludedKeys(companyId),
  ]);
  const loyal = new Set(
    loyalContacts
      .filter((c) => effectiveLoyaltyTierKey(c.loyaltyAssignedTier) !== "standard")
      .map((c) => c.id)
  );

  const tally = createCustomerMapTally(filters.loyalty, leftOutKeys);
  for (const g of groups) {
    const sale: CustomerMapSale = {
      channel: g.channel === "shop" ? "shop" : "online",
      district: DISTRICTS.find((d) => d === g.district) ?? null,
      customerKey: g.customerKey,
      isLoyalty: g.customerKey?.startsWith("contact:")
        ? loyal.has(g.customerKey.slice("contact:".length))
        : false,
      shop: g.shopKey as CallConversionShopKey | null,
      city: g.city,
      unmatchedLabel: g.unmatchedLabel ?? undefined,
      count: g._count._all,
    };
    tally.add(sale);
  }
  if (filters.withHistory && filters.fromYmd) {
    const before = await prisma.customerMapSale.groupBy({
      by: ["customerKey"],
      where: { companyId, saleDate: { lt: parseCallCenterDayStart(filters.fromYmd) } },
    });
    before.forEach((row) => tally.addEarlier(row));
  }
  return tally;
}

export async function loadCustomerMapAuto(
  companyId: string,
  filters: CustomerMapFilters
): Promise<CustomerMapResult & CustomerMapSource> {
  const first = await snapshotState(companyId);
  if (!first) {
    return { ...(await loadCustomerMap(companyId, filters)), source: "live", updatedAt: null };
  }
  if (isStale(first)) await catchUp(companyId);
  const state = await snapshotState(companyId);
  try {
    const tally = await snapshotTally(companyId, filters);
    return { ...tally.result(), source: "snapshot", updatedAt: state?.lastSyncAt ?? null };
  } catch (error) {
    console.error("[customer-map] snapshot read failed, counting live", error);
    return { ...(await loadCustomerMap(companyId, filters)), source: "live", updatedAt: null };
  }
}
