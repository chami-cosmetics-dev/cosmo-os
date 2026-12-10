import "server-only";

import { timesDisabledBySku, timesDisabledOf } from "@/lib/discontinued-items/cycles";
import {
  type HistoryData,
  type HistoryEventRow,
  type HistoryAttempt,
  type HistoryRow,
} from "@/lib/discontinued-items/history";
import { prisma } from "@/lib/prisma";

const iso = (value: Date | null) => (value ? value.toISOString() : null);
const num = (value: { toString(): string } | null) => (value != null ? Number(value) : null);

/**
 * The History tab (Manager): the same lines as "Download history" (every cycle of every SKU), each
 * with its Draft attempts and its hold / ERP events. Database reads only: no ERP, no Shopify, no
 * writes.
 */
export async function loadDiscontinuedItemsHistory(): Promise<HistoryData> {
  const [items, attempts, events] = await Promise.all([
    prisma.discontinuedItem.findMany({ orderBy: [{ sku: "asc" }, { cycleNumber: "asc" }] }),
    prisma.discontinuedItemDraftAttempt.findMany({
      orderBy: { clickedAt: "asc" },
      select: {
        itemId: true,
        clickedAt: true,
        clickedBy: true,
        result: true,
        shopifyStatus: true,
        checkedAt: true,
        lastError: true,
      },
    }),
    prisma.discontinuedItemHoldEvent.findMany({
      orderBy: [{ at: "asc" }, { createdAt: "asc" }],
      select: { itemId: true, at: true, event: true, oldValue: true, newValue: true, note: true },
    }),
  ]);

  const attemptsById = new Map<string, HistoryAttempt[]>();
  for (const a of attempts) {
    const list = attemptsById.get(a.itemId) ?? [];
    list.push({
      clickedAt: a.clickedAt.toISOString(),
      clickedBy: a.clickedBy,
      result: a.result,
      shopifyStatus: a.shopifyStatus,
      checkedAt: iso(a.checkedAt),
      lastError: a.lastError,
    });
    attemptsById.set(a.itemId, list);
  }
  const eventsById = new Map<string, HistoryEventRow[]>();
  for (const e of events) {
    const list = eventsById.get(e.itemId) ?? [];
    list.push({ at: e.at.toISOString(), event: e.event, oldValue: e.oldValue, newValue: e.newValue, note: e.note });
    eventsById.set(e.itemId, list);
  }

  const timesDisabled = timesDisabledBySku(items);
  const rows: HistoryRow[] = items.map((item) => ({
    id: item.id,
    sku: item.sku,
    productTitle: item.productTitle,
    cycleNumber: item.cycleNumber,
    presentIn: item.presentIn,
    stage: item.stage,
    createdAt: item.createdAt.toISOString(),
    maxSaleQty: item.maxSaleQty,
    impressions: item.impressions,
    clicks: item.clicks,
    timesDisabled: timesDisabledOf(timesDisabled, item.sku),
    redirectionLink: item.redirectionLink,
    erp1DisabledDate: iso(item.erp1DisabledDate),
    erp1DisabledBy: item.erp1DisabledBy,
    erp2DisabledDate: iso(item.erp2DisabledDate),
    erp2DisabledBy: item.erp2DisabledBy,
    disableReason: item.disableReason,
    draftClickedDate: iso(item.draftClickedDate),
    draftClickedBy: item.draftClickedBy,
    verification: item.verification,
    doneDate: iso(item.doneDate),
    madeActiveAgain: item.madeActiveAgain,
    activeDate: iso(item.activeDate),
    stockoutDate: iso(item.stockoutDate),
    holdUntil: iso(item.holdUntil),
    onHold: item.onHold,
    stockArrivedDate: iso(item.stockArrivedDate),
    stockArrivedQty: num(item.stockArrivedQty),
    ropBefore: num(item.ropBefore),
    ropAfter: num(item.ropAfter),
    closedReason: item.closedReason,
    erp1EnabledAgainDate: iso(item.erp1EnabledAgainDate),
    erp2EnabledAgainDate: iso(item.erp2EnabledAgainDate),
    attempts: attemptsById.get(item.id) ?? [],
    events: eventsById.get(item.id) ?? [],
  }));

  return { rows };
}
