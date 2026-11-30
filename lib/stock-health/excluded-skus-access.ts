import { DISCONTINUED_ITEMS_PERMISSIONS, resolveItemDraftingAccess } from "@/lib/discontinued-items/config";

/**
 * The Excluded SKUs list is shared by Stock Health and Item Drafting (Excluded SKUs tab), so
 * either screen's users may read it; Stock Health managers and Item Drafting Managers may edit it.
 */
export function canReadExcludedSkus(has: (key: string) => boolean): boolean {
  if (has("purchasing.stock_health.read")) return true;
  const drafting = resolveItemDraftingAccess(has);
  return drafting.canPurchasingApproval || drafting.canShopifyDraft;
}

export function canManageExcludedSkus(has: (key: string) => boolean): boolean {
  return has("purchasing.stock_health.manage") || has(DISCONTINUED_ITEMS_PERMISSIONS.manager);
}
