/**
 * Item Drafting → Dashboard doughnuts, from the saved status of each SKU's latest cycle (held
 * lines are never passed in). The first two doughnuts chain: Shopify Draft = Purchasing
 * "Approved". A cycle closed by the nightly ERP check (enabled again in an ERP) leaves both and is
 * counted only in After Drafting/Disabling, under "Active Again: ERP". Pure, client-safe.
 *
 * After Drafting/Disabling: an item can be in both Active Again segments (active in Shopify and
 * enabled again in an ERP), so its centre shows unique items, not the sum of the segments.
 */

import type { DiscontinuedItemPresence, DiscontinuedItemStage } from "@prisma/client";

export type SummaryInput = {
  stage: DiscontinuedItemStage;
  presentIn: DiscontinuedItemPresence | null;
  erp1Done: boolean;
  erp2Done: boolean;
  draftClicked: boolean;
  verification: "PASS" | "FAIL" | null;
  madeActiveAgain: boolean;
  /** The current Draft click's Shopify check could not be done (Phase 5). */
  checkFailed: boolean;
  /** Completed by the system: Shopify already showed Draft at approval ("Already drafted in Shopify"). */
  alreadyDrafted?: boolean;
  /** Closed by the system, not drafted: the SKU is on the Excluded SKUs list. */
  closedExcluded?: boolean;
  /** Closed by the nightly ERP check: enabled again in an ERP (Phase B). */
  closedEnabledAgain?: boolean;
};

export type PurchasingSegment = "waiting" | "pending" | "approved" | "notOnWebsite";
export type ShopifySegment =
  | "awaitingDraft"
  | "alreadyDraft"
  | "awaitingCheck"
  | "mismatch"
  | "completed"
  | "excluded";

/** Shopify Draft groups a Dashboard click can open (Draft column filter). */
export type ShopifyDraftGroup = "awaitingDraft" | "awaitingCheck" | "mismatch";
export type AfterSegment = "stillDrafted" | "activeAgainShopify" | "activeAgainErp";

export type ItemSegments = {
  /** Null: closed by the nightly ERP check (no longer Waiting / Pending / Approved). */
  purchasing: PurchasingSegment | null;
  shopify: ShopifySegment | null;
  /** After Drafting/Disabling: none, one, or both Active Again segments. */
  after: AfterSegment[];
};

/** Drafted and verified (by a Draft click or already Draft in Shopify), not an Excluded SKU. */
function isDrafted(item: SummaryInput): boolean {
  return item.stage === "DONE" && item.presentIn !== "ERP2_ONLY" && !item.closedExcluded;
}

export function segmentsOf(item: SummaryInput): ItemSegments {
  if (item.closedEnabledAgain) {
    // Left out of Purchasing and Shopify Draft; also Active Again: Shopify if that applies.
    const after: AfterSegment[] = ["activeAgainErp"];
    if (isDrafted(item) && item.madeActiveAgain) after.unshift("activeAgainShopify");
    return { purchasing: null, shopify: null, after };
  }

  let purchasing: PurchasingSegment;
  if (item.stage === "AWAITING_APPROVAL") purchasing = "waiting";
  else if (item.stage === "PENDING") purchasing = "pending";
  else if (item.stage === "DONE" && item.presentIn === "ERP2_ONLY") purchasing = "notOnWebsite";
  else purchasing = "approved"; // SHOPIFY_DRAFT, or DONE on the website (verified drafted)

  let shopify: ShopifySegment | null = null;
  if (purchasing === "approved") {
    // Already Draft in Shopify at approval: completed by the system, never in the Shopify Draft tab.
    // On the Excluded SKUs list: closed by the system, not drafted (never checked for Active Again).
    if (item.stage === "DONE") {
      shopify = item.closedExcluded ? "excluded" : item.alreadyDrafted ? "alreadyDraft" : "completed";
    }
    else if (item.draftClicked) shopify = "awaitingCheck";
    else shopify = item.verification === "FAIL" ? "mismatch" : "awaitingDraft";
  }

  // Both kinds of drafted items are checked weekly for Active Again in Shopify.
  const after: AfterSegment[] =
    shopify === "completed" || shopify === "alreadyDraft"
      ? [item.madeActiveAgain ? "activeAgainShopify" : "stillDrafted"]
      : [];
  return { purchasing, shopify, after };
}

export type ItemDraftingSummary = {
  total: number;
  purchasing: Record<PurchasingSegment, number>;
  /** Pending split: which ERP is still to disable. */
  pendingErp1Left: number;
  pendingErp2Left: number;
  shopify: Record<ShopifySegment, number>;
  /** Of Awaiting Check: the check could not be done (retried). */
  checkFailed: number;
  after: Record<AfterSegment, number>;
  /** After Drafting/Disabling centre: unique items (one in both Active Again segments counts once). */
  afterItems: number;
  /** On the one-month hold (Phase C): in no doughnut, only on the "On hold" card. */
  onHold: number;
};

export function summarize(items: SummaryInput[], onHold = 0): ItemDraftingSummary {
  const summary: ItemDraftingSummary = {
    total: items.length,
    purchasing: { waiting: 0, pending: 0, approved: 0, notOnWebsite: 0 },
    pendingErp1Left: 0,
    pendingErp2Left: 0,
    shopify: { awaitingDraft: 0, alreadyDraft: 0, awaitingCheck: 0, mismatch: 0, completed: 0, excluded: 0 },
    checkFailed: 0,
    after: { stillDrafted: 0, activeAgainShopify: 0, activeAgainErp: 0 },
    afterItems: 0,
    onHold,
  };
  for (const item of items) {
    const s = segmentsOf(item);
    if (s.purchasing) summary.purchasing[s.purchasing] += 1;
    if (s.purchasing === "pending") {
      if (!item.erp1Done) summary.pendingErp1Left += 1;
      else summary.pendingErp2Left += 1;
    }
    if (s.shopify) {
      summary.shopify[s.shopify] += 1;
      if (s.shopify === "awaitingCheck" && item.checkFailed) summary.checkFailed += 1;
    }
    for (const segment of s.after) summary.after[segment] += 1;
    if (s.after.length > 0) summary.afterItems += 1;
  }
  return summary;
}
