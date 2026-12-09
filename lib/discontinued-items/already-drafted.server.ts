import "server-only";

import { ALREADY_DRAFTED_BY } from "@/lib/discontinued-items/already-drafted";
import { OPEN_CYCLE } from "@/lib/discontinued-items/cycles";
import { verdictOfShopifyStatus } from "@/lib/discontinued-items/verification";
import {
  shopifyStoreHandle,
  syncedProductsBySku,
  type SyncedShopifyProduct,
} from "@/lib/discontinued-items/verification.server";
import { prisma } from "@/lib/prisma";
import { skuKey } from "@/lib/stock-health/calc";

export type AlreadyDraftedRunResult = {
  checked: number;
  completed: number;
  /** No Shopify store is set: the items stay unchecked and are retried on the next run. */
  error: string | null;
};

/** Items completed at the same time (each in its own small transaction). */
const PARALLEL = 10;

/**
 * Once per approved item (stage Shopify Draft, no Draft click yet), from the synced Shopify
 * product status. A product that is already Draft is completed by the system — Drafted by
 * "Already drafted in Shopify", Drafted date = the Purchasing approval date, no Search Console
 * figures — and never shows in the Shopify Draft list (checked weekly for Active Again like any
 * drafted item). Active / Archived only stamps the check: the item stays for SEO and is never
 * checked again (items drafted by hand later still need the Draft click). No status known (not
 * on the store) → not stamped, looked at again on the next run.
 */
export async function completeAlreadyDraftedItems(
  options: { skus?: string[]; now?: Date } = {},
): Promise<AlreadyDraftedRunResult> {
  const result: AlreadyDraftedRunResult = { checked: 0, completed: 0, error: null };
  const items = await prisma.discontinuedItem.findMany({
    where: {
      ...OPEN_CYCLE,
      stage: "SHOPIFY_DRAFT",
      draftClickedDate: null,
      alreadyDraftCheckedAt: null,
      draftAttempts: { none: {} },
      ...(options.skus ? { sku: { in: options.skus } } : {}),
    },
    select: { id: true, sku: true, approvedDate: true },
  });
  if (items.length === 0) return result;

  const storeHandle = await shopifyStoreHandle();
  if (!storeHandle) {
    result.error = "No Shopify store is set on the company locations.";
    return result;
  }
  const synced = await syncedProductsBySku(
    storeHandle,
    items.map((item) => item.sku),
  );

  const now = options.now ?? new Date();
  const notDraft: string[] = [];
  const drafted: Array<{ item: (typeof items)[number]; product: SyncedShopifyProduct }> = [];
  for (const item of items) {
    const product = synced.get(skuKey(item.sku));
    const verdict = verdictOfShopifyStatus(product?.status);
    if (!product || verdict === null) continue; // not on the store (yet): looked at again next run
    result.checked += 1;
    if (verdict === "PASS") drafted.push({ item, product });
    else notDraft.push(item.id);
  }

  const complete = async ({ item, product }: (typeof drafted)[number]) => {
    const draftedDate = item.approvedDate ?? now;
    return prisma.$transaction(async (tx) => {
      // Conditional, so a Draft click or another run at the same moment cannot double up.
      const claim = await tx.discontinuedItem.updateMany({
        where: { id: item.id, stage: "SHOPIFY_DRAFT", draftClickedDate: null, alreadyDraftCheckedAt: null },
        data: {
          alreadyDraftCheckedAt: now,
          stage: "DONE",
          doneDate: now,
          draftClickedDate: draftedDate,
          draftClickedBy: ALREADY_DRAFTED_BY,
          verification: "PASS",
          verifiedAt: now,
          impressions: null,
          clicks: null,
          ctr: null,
          avgPosition: null,
        },
      });
      if (claim.count === 0) return false;
      // Kept on the Draft Attempts history sheet like a verified Draft click.
      await tx.discontinuedItemDraftAttempt.create({
        data: {
          itemId: item.id,
          clickedAt: draftedDate,
          clickedBy: ALREADY_DRAFTED_BY,
          result: "PASS",
          shopifyStatus: product.status,
          handle: product.handle,
          checkedAt: now,
          checkCount: 1,
        },
      });
      return true;
    });
  };
  for (let i = 0; i < drafted.length; i += PARALLEL) {
    const done = await Promise.all(drafted.slice(i, i + PARALLEL).map(complete));
    result.completed += done.filter(Boolean).length;
  }
  if (notDraft.length > 0) {
    await prisma.discontinuedItem.updateMany({
      where: { id: { in: notDraft }, alreadyDraftCheckedAt: null },
      data: { alreadyDraftCheckedAt: now },
    });
  }
  return result;
}

/** Same, but never throws (used inside page loads and button clicks). */
export async function completeAlreadyDraftedItemsSafely(options: { skus?: string[] } = {}): Promise<void> {
  try {
    await completeAlreadyDraftedItems(options);
  } catch (error) {
    console.error("[Discontinued Items] Already-drafted check failed:", error);
  }
}
