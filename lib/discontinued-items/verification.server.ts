import "server-only";

import {
  notifyCheckFailed,
  notifyMismatchIfDue,
} from "@/lib/discontinued-items/notifications";
import { LATEST_CYCLE } from "@/lib/discontinued-items/cycles";
import { verdictOfShopifyStatus } from "@/lib/discontinued-items/verification";
import { clearTestDataIfLive } from "@/lib/discontinued-items/purchasing-approval.server";
import { pickShopifyStoreHandle } from "@/lib/osf/shopify-catalog-prices";
import { prisma } from "@/lib/prisma";
import { normalizeShopifyStoreHandle } from "@/lib/shopify-admin";
import { skuKey } from "@/lib/stock-health/calc";

/** The cosmetics.lk Shopify store (same pick as the OSF catalog prices). */
export async function shopifyStoreHandle(): Promise<string | null> {
  const locations = await prisma.companyLocation.findMany({
    where: { shopifyAdminStoreHandle: { not: null } },
    select: { shopifyAdminStoreHandle: true, name: true, isMainCompany: true, locationReference: true },
  });
  return pickShopifyStoreHandle(locations);
}

export type SyncedShopifyProduct = {
  /** Lower-cased product handle (kept on the check for the history). */
  handle: string | null;
  /** Upper-cased: DRAFT / ACTIVE / ARCHIVED; null when not synced. */
  status: string | null;
};

/**
 * READ-ONLY, no Shopify call: variant SKU → product handle and status from the synced Shopify
 * products of that store (the same data as a Shopify product export, kept current by the Shopify
 * products webhook). Matched by SKU; the newest synced row wins. A SKU missing from the map is not
 * on the store. (The Admin token cannot read products, so Shopify is not asked live.)
 */
export async function syncedProductsBySku(
  storeHandle: string,
  skus: string[],
): Promise<Map<string, SyncedShopifyProduct>> {
  const out = new Map<string, SyncedShopifyProduct>();
  if (skus.length === 0) return out;
  const store = normalizeShopifyStoreHandle(storeHandle);
  const rows = await prisma.productItem.findMany({
    where: { sku: { in: skus }, companyLocation: { shopifyAdminStoreHandle: { not: null } } },
    select: {
      sku: true,
      handle: true,
      status: true,
      companyLocation: { select: { shopifyAdminStoreHandle: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  for (const row of rows) {
    if (normalizeShopifyStoreHandle(row.companyLocation.shopifyAdminStoreHandle ?? "") !== store) continue;
    const key = skuKey(row.sku ?? "");
    if (key && !out.has(key)) {
      out.set(key, {
        handle: row.handle?.trim().toLowerCase() || null,
        status: row.status?.trim().toUpperCase() || null,
      });
    }
  }
  return out;
}

export type VerificationRunResult = {
  checked: number;
  passed: number;
  failed: number;
  checkFailed: number;
  mismatchNotified: boolean;
  checkFailedNotified: number;
};

/**
 * Checks Draft clicks against the synced Shopify product status, matched by SKU (read-only):
 * - scheduled (daily 5:30 PM): every attempt still waiting (or whose check failed) clicked before the run;
 * - re-check (`recheckSkus`): the failed checks of those SKUs (null = every failed check), now.
 *
 * Draft → pass: item done (done date), leaves the Shopify Draft screen, kept in the database.
 * Active / Archived → fail (mismatch): the Draft button becomes clickable again; the attempt is kept.
 * Not on the store / no status → "check failed": not pass or fail, retried next run, reported.
 */
export async function runDraftVerification(
  options: { now?: Date; recheckSkus?: string[] | null } = {},
): Promise<VerificationRunResult> {
  await clearTestDataIfLive();
  const now = options.now ?? new Date();
  const recheck = options.recheckSkus !== undefined;
  const attempts = await prisma.discontinuedItemDraftAttempt.findMany({
    // Only Draft clicks on each SKU's latest cycle (older cycles are history).
    where: recheck
      ? {
          result: "CHECK_FAILED",
          item: { ...LATEST_CYCLE, ...(options.recheckSkus ? { sku: { in: options.recheckSkus } } : {}) },
        }
      : {
          result: { in: ["AWAITING", "CHECK_FAILED"] },
          clickedAt: { lte: now },
          item: LATEST_CYCLE,
        },
    include: { item: true },
    orderBy: { clickedAt: "asc" },
  });

  const result: VerificationRunResult = {
    checked: 0,
    passed: 0,
    failed: 0,
    checkFailed: 0,
    mismatchNotified: false,
    checkFailedNotified: 0,
  };
  // Only the item's current Draft click is checked (an item re-drafted later has a newer attempt).
  const current = attempts.filter(
    (a) =>
      a.item.stage === "SHOPIFY_DRAFT" &&
      a.item.draftClickedDate != null &&
      a.item.draftClickedDate.getTime() === a.clickedAt.getTime(),
  );

  if (current.length > 0) {
    const storeHandle = await shopifyStoreHandle();
    const lookupError = storeHandle ? null : "No Shopify store is set on the company locations.";
    const products = storeHandle
      ? await syncedProductsBySku(
          storeHandle,
          current.map((a) => a.item.sku),
        )
      : new Map<string, SyncedShopifyProduct>();

    for (const attempt of current) {
      result.checked += 1;
      const product = products.get(skuKey(attempt.item.sku));
      const handle = product?.handle ?? null;
      const status = product?.status ?? undefined;
      const verdict = lookupError ? null : verdictOfShopifyStatus(status);

      if (verdict === null) {
        const reason = lookupError
          ? lookupError
          : !product
            ? "SKU not found on the Shopify store."
            : status
              ? `Unexpected Shopify status "${status}".`
              : "No Shopify status synced for this SKU.";
        await prisma.discontinuedItemDraftAttempt.update({
          where: { id: attempt.id },
          data: {
            result: "CHECK_FAILED",
            handle,
            shopifyStatus: status ?? null,
            checkedAt: now,
            checkCount: { increment: 1 },
            lastError: reason,
          },
        });
        result.checkFailed += 1;
        continue;
      }

      await prisma.$transaction(async (tx) => {
        await tx.discontinuedItemDraftAttempt.update({
          where: { id: attempt.id },
          data: {
            result: verdict,
            handle,
            shopifyStatus: status ?? null,
            checkedAt: now,
            checkCount: { increment: 1 },
            lastError: null,
          },
        });
        // Conditional: only if this click is still the item's current one.
        await tx.discontinuedItem.updateMany({
          where: { id: attempt.itemId, stage: "SHOPIFY_DRAFT", draftClickedDate: attempt.clickedAt },
          data:
            verdict === "PASS"
              ? { verification: "PASS", verifiedAt: now, stage: "DONE", doneDate: now }
              : // Mismatch: Draft becomes clickable again; the click stays in the attempt history.
                { verification: "FAIL", verifiedAt: now, draftClickedDate: null, draftClickedBy: null },
        });
      });
      if (verdict === "PASS") result.passed += 1;
      else result.failed += 1;
    }
  }

  // Awaiting Check lines found enabled again in an ERP close once the check has settled them.
  if (result.passed + result.failed > 0) {
    const { closeEnabledAgainLines } = await import("@/lib/discontinued-items/stock-check.server");
    await closeEnabledAgainLines().catch((error) =>
      console.error("[Discontinued Items] closing enabled-again lines after the check failed:", error),
    );
  }
  result.mismatchNotified = (await notifyMismatchIfDue(now)).sent;
  result.checkFailedNotified = await notifyCheckFailed(now);
  if (result.checkFailed > 0) {
    console.warn(`[Discontinued Items] ${result.checkFailed} Shopify check(s) failed; retried next run.`);
  }
  return result;
}
