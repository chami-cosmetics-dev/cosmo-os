import "server-only";

import { EXCLUDED_SKU_CLOSED_BY } from "@/lib/discontinued-items/excluded-close";
import { ALREADY_DRAFTED_BY } from "@/lib/discontinued-items/already-drafted";
import { LATEST_CYCLE, timesDisabledBySku, timesDisabledOf } from "@/lib/discontinued-items/cycles";
import {
  EMPTY_ERP_HISTORY,
  erpStatusOf,
  type ErpCycleHistory,
  type ItemDraftingDashboardData,
} from "@/lib/discontinued-items/dashboard";
import { summarize } from "@/lib/discontinued-items/dashboard-summary";
import { prisma } from "@/lib/prisma";
import { loadPurchasingApproval } from "@/lib/discontinued-items/purchasing-approval.server";
import { commonSkuOf, skuKey } from "@/lib/stock-health/calc";
import { loadRopBySku } from "@/lib/stock-health/rop-status";
import { getLiveStockHealthData } from "@/lib/stock-health/weekly-summary";

/**
 * Dashboard (read only: it never changes any data): the Purchasing Approval items, one row per
 * variant SKU, with Common SKU, created date (ERP Item list "Created On"), current stock, OSF ROP,
 * Max Sale Qty and which ERP(s) it is in; the doughnuts; the lines on the one-month hold.
 * Creating new lines, closing Excluded SKUs and completing already-drafted items happen when the
 * other tabs / badges load, so a newly qualifying item can show here a little later.
 */
export async function loadItemDraftingDashboard(
  companyId: string,
  options: { refresh?: boolean } = {},
): Promise<ItemDraftingDashboardData> {
  const approval = await loadPurchasingApproval(companyId, { refresh: Boolean(options.refresh), readOnly: true });
  const [live, ropBySku, saved, held] = await Promise.all([
    getLiveStockHealthData(companyId, { listRuleMatches: false }),
    loadRopBySku(companyId),
    // Saved statuses for the doughnuts (Draft click, verification, active again, latest check).
    prisma.discontinuedItem.findMany({
      // Each SKU's latest cycle only, so every SKU is counted once.
      where: { ...LATEST_CYCLE, sku: { in: approval.rows.map((row) => row.sku) } },
      select: {
        sku: true,
        stage: true,
        presentIn: true,
        erp1DisabledDate: true,
        erp2DisabledDate: true,
        draftClickedDate: true,
        draftClickedBy: true,
        verification: true,
        madeActiveAgain: true,
        closedReason: true,
        impressions: true,
        clicks: true,
        avgPosition: true,
        erp1DisabledBy: true,
        erp1DryRun: true,
        erp1EnabledAgainDate: true,
        erp2DisabledBy: true,
        erp2DryRun: true,
        erp2EnabledAgainDate: true,
        draftAttempts: { orderBy: { clickedAt: "desc" }, take: 1, select: { result: true } },
      },
    }),
    // On the one-month hold (Phase C): only on the "On hold" card.
    prisma.discontinuedItem.findMany({
      where: { ...LATEST_CYCLE, onHold: true },
      orderBy: [{ holdUntil: "asc" }, { sku: "asc" }],
      select: { sku: true, productTitle: true, stockoutDate: true, holdUntil: true },
    }),
  ]);
  const itemBySku = new Map(live.items.map((item) => [skuKey(item.sku), item]));
  const savedBySku = new Map(saved.map((s) => [skuKey(s.sku), s]));
  // Times disabled: every cycle of these SKUs (history), counted as in Download history.
  const allCycles = await prisma.discontinuedItem.findMany({
    where: { sku: { in: approval.rows.map((row) => row.sku) } },
    select: { sku: true, erp1DisabledDate: true, erp2DisabledDate: true },
  });
  const timesDisabled = timesDisabledBySku(allCycles);
  const historyOf = (s: (typeof saved)[number] | undefined, erp: "erp1" | "erp2"): ErpCycleHistory => {
    if (!s) return EMPTY_ERP_HISTORY;
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return erp === "erp1"
      ? {
          disabledDate: iso(s.erp1DisabledDate),
          disabledBy: s.erp1DisabledBy,
          dryRun: s.erp1DryRun,
          enabledAgainDate: iso(s.erp1EnabledAgainDate),
        }
      : {
          disabledDate: iso(s.erp2DisabledDate),
          disabledBy: s.erp2DisabledBy,
          dryRun: s.erp2DryRun,
          enabledAgainDate: iso(s.erp2EnabledAgainDate),
        };
  };

  // Exactly the Purchasing Approval rows, so Waiting / Pending always match that tab. A cycle
  // closed by the nightly ERP check leaves Purchasing / Shopify Draft for "Active Again: ERP".
  const summary = summarize(
    saved.map((s) => ({
      stage: s.stage,
      presentIn: s.presentIn,
      erp1Done: Boolean(s.erp1DisabledDate),
      erp2Done: Boolean(s.erp2DisabledDate),
      draftClicked: Boolean(s.draftClickedDate),
      verification: s.verification,
      madeActiveAgain: s.madeActiveAgain,
      checkFailed: Boolean(s.draftClickedDate) && s.draftAttempts[0]?.result === "CHECK_FAILED",
      alreadyDrafted: s.draftClickedBy === ALREADY_DRAFTED_BY,
      closedExcluded: s.draftClickedBy === EXCLUDED_SKU_CLOSED_BY,
      closedEnabledAgain: Boolean(s.closedReason) && s.draftClickedBy !== EXCLUDED_SKU_CLOSED_BY,
      impressions: s.impressions,
      clicks: s.clicks,
      avgPosition: s.avgPosition != null ? Number(s.avgPosition) : null,
    })),
    held.length,
  );

  return {
    summary,
    rows: approval.rows.map((row) => {
      const key = skuKey(row.sku);
      const item = itemBySku.get(key);
      const savedRow = savedBySku.get(key);
      const inErp1 = item ? Boolean(item.inErp1) : row.presentIn !== "ERP2_ONLY";
      const inErp2 = item ? Boolean(item.inErp2) : row.presentIn !== "ERP1_ONLY";
      return {
        sku: row.sku,
        commonSku: commonSkuOf(
          item ?? { sku: row.sku, brand: null, priority: null, siteStatus: null, itemName: null },
        ),
        productTitle: row.productTitle,
        priorityStatus: row.priorityStatus,
        createdDate: item?.createdOn ?? null,
        createdBy: item?.createdBy ?? null,
        currentStock: live.stockBySku.get(key) ?? 0,
        rop: ropBySku.get(key) ?? null,
        maxSaleQty: row.maxSaleQty,
        inErp1,
        inErp2,
        // From the same ERP read as the rest of the row (no extra ERP call).
        erp1Status: erpStatusOf(inErp1, item?.erp1Disabled),
        erp2Status: erpStatusOf(inErp2, item?.erp2Disabled),
        erp1History: historyOf(savedRow, "erp1"),
        erp2History: historyOf(savedRow, "erp2"),
        timesDisabled: timesDisabledOf(timesDisabled, row.sku),
      };
    }),
    held: held.map((h) => ({
      sku: h.sku,
      productTitle: h.productTitle,
      stockoutDate: h.stockoutDate?.toISOString() ?? null,
      holdUntil: h.holdUntil?.toISOString() ?? null,
    })),
    fetchedAt: approval.fetchedAt,
  };
}
