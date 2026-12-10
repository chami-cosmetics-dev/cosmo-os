import "server-only";

import { OPEN_CYCLE } from "@/lib/discontinued-items/cycles";
import { EXCLUDED_SKU_CLOSED_BY } from "@/lib/discontinued-items/excluded-close";
import { prisma } from "@/lib/prisma";
import { excludedEntryForVariantSku } from "@/lib/stock-health/calc";
import { loadExcludedSkus } from "@/lib/stock-health/weekly-summary";

/** Discontinued items are not per company; the Excluded SKUs list is read from the ERP company. */
async function erpCompanyId(): Promise<string | null> {
  const company = await prisma.company.findFirst({
    where: { erpnextInstances: { some: {} } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return company?.id ?? null;
}

/**
 * Items in the Shopify Draft tab whose SKU is on the Excluded SKUs list (approved before it was
 * excluded) are not drafted: closed by the system — stage Done, Draft click date = when closed,
 * Drafted by = EXCLUDED_SKU_CLOSED_BY. Verification stays empty, so they are never checked in
 * Shopify or for Active Again. A Draft click someone already made stays in the attempt history.
 * Returns how many were closed.
 */
export async function closeExcludedDraftItems(
  options: { companyId?: string | null; now?: Date } = {},
): Promise<number> {
  const items = await prisma.discontinuedItem.findMany({
    where: { ...OPEN_CYCLE, stage: "SHOPIFY_DRAFT" },
    select: { id: true, sku: true },
  });
  if (items.length === 0) return 0;
  const companyId = options.companyId ?? (await erpCompanyId());
  if (!companyId) return 0;
  const excluded = await loadExcludedSkus(companyId);
  const ids = items.filter((item) => excludedEntryForVariantSku(item.sku, excluded) !== null).map((i) => i.id);
  if (ids.length === 0) return 0;

  const now = options.now ?? new Date();
  const { count } = await prisma.discontinuedItem.updateMany({
    // Conditional, so a Draft check finishing at the same moment is not overwritten.
    where: { id: { in: ids }, stage: "SHOPIFY_DRAFT" },
    data: {
      stage: "DONE",
      doneDate: now,
      draftClickedDate: now,
      draftClickedBy: EXCLUDED_SKU_CLOSED_BY,
      verification: null,
      verifiedAt: null,
    },
  });
  if (count > 0) console.log(`[Discontinued Items] ${count} Shopify Draft item(s) on the Excluded SKUs list closed.`);
  return count;
}

/** Same, but never throws (used inside page loads). */
export async function closeExcludedDraftItemsSafely(options: { companyId?: string | null } = {}): Promise<void> {
  try {
    await closeExcludedDraftItems(options);
  } catch (error) {
    console.error("[Discontinued Items] closing excluded Shopify Draft items failed:", error);
  }
}
