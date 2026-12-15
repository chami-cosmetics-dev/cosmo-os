import "server-only";

import { formatAppIsoDate } from "@/lib/format-datetime";
import { compareNewlyAdded, type NewlyAddedChanges } from "@/lib/newly-added-review/changes";
import type { NewlyAddedReview } from "@/lib/newly-added-review/calc";
import { prisma } from "@/lib/prisma";
import { buildCommonSkuRows, commonSkuOf, stockHealthStatusOf } from "@/lib/stock-health/calc";
import type { StockHealthStatus } from "@/lib/stock-health/config";
import { getLiveStockHealthData, readExcludedSkus } from "@/lib/stock-health/weekly-summary";

/**
 * The first mail's items are kept in StockHealthSkuSnapshot (no new table) under this key
 * instead of a date, with the variant SKU as commonSku. Stock Health reads that table by exact
 * date only, so it never sees these rows.
 */
const snapshotKey = (mailMonth: string) => `newly-added-review:${mailMonth}`;

/**
 * After the first mail went out: saves which items it listed as Newly Added, for the follow-up.
 * Never throws — the mail has already been sent.
 */
export async function saveFirstMailItems(companyId: string, review: NewlyAddedReview): Promise<void> {
  const snapshotDate = snapshotKey(review.mailMonth);
  try {
    await prisma.$transaction([
      prisma.stockHealthSkuSnapshot.deleteMany({ where: { companyId, snapshotDate } }),
      prisma.stockHealthSkuSnapshot.createMany({
        data: review.all.map((row) => ({
          companyId,
          snapshotDate,
          commonSku: row.sku,
          status: row.priorityStatus,
          itemName: row.productTitle,
        })),
        skipDuplicates: true,
      }),
    ]);
  } catch (error) {
    console.error(`[newly-added-review-mail] saving the ${review.mailMonth} items failed (company ${companyId}):`, error);
  }
}

export type CurrentPriority = { sku: string; brand: string | null; priority: string | null };

const newlyAddedRows = (companyId: string, snapshotDate: string) =>
  prisma.stockHealthSkuSnapshot.findMany({
    where: { companyId, snapshotDate, status: "Newly Added" },
    select: { commonSku: true, itemName: true },
  });

/**
 * Each Common SKU's status now, worked out exactly as Stock Health Weekly does for its snapshot
 * (live ERP items, skipped items left out, highest status wins), so only real changes differ.
 */
async function liveStatusByCommonSku(companyId: string): Promise<Map<string, StockHealthStatus>> {
  const [live, excluded] = await Promise.all([
    getLiveStockHealthData(companyId, { refresh: true, listRuleMatches: false }),
    readExcludedSkus(companyId),
  ]);
  return new Map(buildCommonSkuRows(live.items, live.stockBySku, excluded).map((row) => [row.commonSku, row.status]));
}

/**
 * What changed since the month's first mail; null when that cannot be told (it was not sent, or
 * nothing was saved that day) — which is not the same as "no changes".
 * `current`: every catalog item with its priority now.
 */
export async function loadChangesSinceFirstMail(
  companyId: string,
  mailMonth: string,
  current: CurrentPriority[],
): Promise<NewlyAddedChanges | null> {
  const firstMail = await prisma.stockHealthSummaryMail.findUnique({
    where: { companyId_mailDate_part: { companyId, mailDate: mailMonth, part: "newly_added_review" } },
    select: { status: true, updatedAt: true },
  });
  if (firstMail?.status !== "sent") return null;
  const firstMailDate = formatAppIsoDate(firstMail.updatedAt);

  const saved = await newlyAddedRows(companyId, snapshotKey(mailMonth));
  if (saved.length > 0) {
    const statuses = new Map(current.map((item) => [item.sku, stockHealthStatusOf(item.priority)]));
    const before = saved.map((row) => ({ sku: row.commonSku, productTitle: row.itemName }));
    return { firstMailDate, items: compareNewlyAdded(before, (sku) => statuses.get(sku) ?? null) };
  }

  // Sent before its items were saved (December 2026): that day's Stock Health Weekly snapshot,
  // which goes out the same morning. It is per Common SKU; left out: items not on the website
  // (never in this mail) and ones Stock Health no longer counts (status unknown).
  const weekly = await newlyAddedRows(companyId, firstMailDate);
  if (weekly.length === 0) return null;
  const onWebsite = new Set(
    current.map((item) => commonSkuOf({ ...item, siteStatus: null, itemName: null })),
  );
  const statuses = await liveStatusByCommonSku(companyId);
  const before = weekly.filter((row) => onWebsite.has(row.commonSku)).map((row) => ({ sku: row.commonSku, productTitle: row.itemName }));
  return { firstMailDate, items: compareNewlyAdded(before, (sku) => statuses.get(sku)) };
}
