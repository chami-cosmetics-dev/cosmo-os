import { isDashboardSalesOrderEligible } from "@/lib/page-data/dashboard-sales";
import { listLastYearMonths, monthBounds } from "@/lib/page-data/merchant-dashboard-history";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { isPosOrderSource } from "@/lib/fulfillment-queue-filters";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import {
  classifyMerchantSalesBucket,
  parseOrderCouponList,
  splitMerchantCouponSets,
} from "@/lib/merchant-dm-sales";
import {
  isWholesaleTrackingCode,
  orderIsWholesale,
} from "@/lib/merchant-wholesale";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { salesAmountExcludingShipping } from "@/lib/sales-amount-excluding-shipping";

/** Current month + this many past months (3 months total) are selectable for compare. */
export const SALES_INSIGHTS_MONTHS_BACK = 2;

export type SalesTotals = { total: number; orderCount: number };

export type SalesInsightsDay = {
  ymd: string;
  /** Invoiced (created) that day. */
  invoice: SalesTotals;
  /** Delivery completed that day. */
  delivered: SalesTotals;
};

export type MerchantSalesInsights = {
  todayYmd: string;
  /** First selectable day (1st of the month SALES_INSIGHTS_MONTHS_BACK ago). */
  windowFromYmd: string;
  cancelled: { today: SalesTotals; mtd: SalesTotals };
  /** Every Colombo day windowFromYmd..todayYmd, oldest first — client sums any range. */
  days: SalesInsightsDay[];
};

export type InsightsSourceOrder = {
  amount: number;
  createdYmd: string;
  /** Counted as invoice-date sale (paid / pending / partially paid). */
  eligible: boolean;
  /** Colombo day the order was delivered; null when not delivery-complete. */
  deliveredYmd: string | null;
  /** Colombo day the order was cancelled; null when not cancelled. */
  cancelledYmd: string | null;
};

function emptyTotals(): SalesTotals {
  return { total: 0, orderCount: 0 };
}

function add(target: SalesTotals, amount: number) {
  target.total += amount;
  target.orderCount += 1;
}

export function salesInsightsWindowFrom(todayYmd: string): string {
  const months = listLastYearMonths(todayYmd.slice(0, 7), SALES_INSIGHTS_MONTHS_BACK + 1);
  return monthBounds(months[0]).fromYmd;
}

function listDays(fromYmd: string, toYmd: string): string[] {
  const days: string[] = [];
  const [y, m, d] = fromYmd.split("-").map(Number);
  for (let i = 0; ; i += 1) {
    const date = new Date(Date.UTC(y, m - 1, d + i));
    const ymd = date.toISOString().slice(0, 10);
    if (ymd > toYmd) break;
    days.push(ymd);
  }
  return days;
}

/**
 * Invoice basis = created day. Delivered basis = delivery-complete day
 * (POS counter sales count as delivered on the sale day).
 * Cancellations are dated by the day they were cancelled.
 */
export function buildMerchantSalesInsights(input: {
  todayYmd: string;
  orders: InsightsSourceOrder[];
}): MerchantSalesInsights {
  const { todayYmd } = input;
  const windowFromYmd = salesInsightsWindowFrom(todayYmd);
  const currentYearMonth = todayYmd.slice(0, 7);

  const byDay = new Map<string, SalesInsightsDay>(
    listDays(windowFromYmd, todayYmd).map((ymd) => [
      ymd,
      { ymd, invoice: emptyTotals(), delivered: emptyTotals() },
    ]),
  );
  const cancelled = { today: emptyTotals(), mtd: emptyTotals() };

  for (const order of input.orders) {
    if (order.eligible) {
      const day = byDay.get(order.createdYmd);
      if (day) add(day.invoice, order.amount);
    }
    if (order.deliveredYmd) {
      const day = byDay.get(order.deliveredYmd);
      if (day) add(day.delivered, order.amount);
    }
    if (order.cancelledYmd && order.cancelledYmd <= todayYmd) {
      if (order.cancelledYmd.startsWith(currentYearMonth)) {
        add(cancelled.mtd, order.amount);
      }
      if (order.cancelledYmd === todayYmd) add(cancelled.today, order.amount);
    }
  }

  return {
    todayYmd,
    windowFromYmd,
    cancelled,
    days: [...byDay.values()],
  };
}

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function isReturned(stage: string | null): boolean {
  const s = normalize(stage);
  return s === "returned" || s === "returned_to_store";
}

function normalizePostingDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ymd = value.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : null;
}

function postingDateFromRawPayload(rawPayload: unknown): string | null {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    return null;
  }
  return normalizePostingDate((rawPayload as Record<string, unknown>).posting_date);
}

/**
 * Delivery day for the "Delivery completed only" toggle.
 * Non-POS: deliveryCompleteAt while stage is delivery_complete or invoice_complete
 * (invoice_complete still counts — stage moves on after delivery).
 * POS: sale day (ERP posting_date, else created day) — counter sales are delivered on sale day.
 */
export function resolveInsightsDeliveredYmd(order: {
  sourceName: string | null;
  fulfillmentStage: string | null;
  deliveryCompleteAt: Date | null;
  createdAt: Date;
  rawPayload?: unknown;
  postingDate?: string | null;
}): string | null {
  if (isPosOrderSource(order.sourceName)) {
    return (
      postingDateFromRawPayload(order.rawPayload) ??
      normalizePostingDate(order.postingDate) ??
      formatAppIsoDate(order.createdAt)
    );
  }
  const stage = normalize(order.fulfillmentStage);
  if (
    (stage === "delivery_complete" || stage === "invoice_complete") &&
    order.deliveryCompleteAt
  ) {
    return formatAppIsoDate(order.deliveryCompleteAt);
  }
  return null;
}

export async function fetchMerchantSalesInsights(
  companyId: string,
  merchantUserId: string,
  params?: { todayYmd?: string },
): Promise<MerchantSalesInsights> {
  const todayYmd = params?.todayYmd ?? formatAppIsoDate(new Date());
  const empty = buildMerchantSalesInsights({ todayYmd, orders: [] });

  const merchant = await prisma.user.findFirst({
    where: { id: merchantUserId, companyId },
    select: { id: true, couponCodes: true },
  });
  if (!merchant) return empty;

  const sets = splitMerchantCouponSets(
    merchant.couponCodes.filter((code) => !isWholesaleTrackingCode(code)),
  );

  const fromDate = new Date(`${empty.windowFromYmd}T00:00:00.000+05:30`);
  const toDate = new Date(`${todayYmd}T23:59:59.999+05:30`);
  const inRange = { gte: fromDate, lte: toDate };

  // Delivered / cancelled in the window may have been created before it.
  const orders = await prisma.order.findMany({
    where: {
      companyId,
      OR: [
        { createdAt: inRange },
        { deliveryCompleteAt: inRange },
        { cancelledAt: inRange },
      ],
    },
    select: {
      id: true,
      totalPrice: true,
      totalShipping: true,
      shippingLines: true,
      createdAt: true,
      updatedAt: true,
      cancelledAt: true,
      assignedMerchantId: true,
      companyLocation: {
        select: { name: true, defaultMerchantUserId: true },
      },
      sourceName: true,
      financialStatus: true,
      fulfillmentStatus: true,
      fulfillmentStage: true,
      deliveryCompleteAt: true,
      invoiceCompleteAt: true,
      discountCodes: true,
    },
  });

  const postingDateById = await loadPosPostingDates(
    orders.filter((order) => isPosOrderSource(order.sourceName)).map((order) => order.id),
  );

  const rows: InsightsSourceOrder[] = [];
  for (const order of orders) {
    const merchantCouponCode = getMerchantCouponCode({
      sourceName: order.sourceName,
      discountCodes: order.discountCodes,
      rawPayload: null,
      assignedMerchantCouponCodes: null,
      joinAllDiscountCodes: true,
    });
    const orderCoupons = parseOrderCouponList(merchantCouponCode);
    if (orderIsWholesale(orderCoupons)) continue;
    const bucket = classifyMerchantSalesBucket({
      orderCoupons,
      personal: sets.personal,
      dm: sets.dm,
      hasDm: sets.hasDm,
      assignedToViewer: order.assignedMerchantId === merchantUserId,
      locationName: order.companyLocation?.name,
      locationDefaultIsViewer:
        order.companyLocation?.defaultMerchantUserId === merchantUserId,
    });
    if (!bucket) continue;

    const eligible = isDashboardSalesOrderEligible(order, "all_orders");
    const isCancelled =
      !isReturned(order.fulfillmentStage) &&
      (order.cancelledAt != null || normalize(order.financialStatus) === "voided");

    const deliveredYmd =
      eligible && !isCancelled
        ? resolveInsightsDeliveredYmd({
            sourceName: order.sourceName,
            fulfillmentStage: order.fulfillmentStage,
            deliveryCompleteAt: order.deliveryCompleteAt,
            createdAt: order.createdAt,
            postingDate: postingDateById.get(order.id) ?? null,
          })
        : null;

    rows.push({
      amount: salesAmountExcludingShipping(order) ?? 0,
      createdYmd: formatAppIsoDate(order.createdAt),
      eligible,
      deliveredYmd,
      cancelledYmd: isCancelled
        ? formatAppIsoDate(order.cancelledAt ?? order.updatedAt)
        : null,
    });
  }

  return buildMerchantSalesInsights({ todayYmd, orders: rows });
}

async function loadPosPostingDates(orderIds: string[]) {
  const postingDateById = new Map<string, string>();
  for (let i = 0; i < orderIds.length; i += 500) {
    const slice = orderIds.slice(i, i + 500);
    const rows = await prisma.$queryRaw<Array<{ id: string; postingDate: string | null }>>`
      SELECT id, "rawPayload"->>'posting_date' AS "postingDate"
      FROM "Order"
      WHERE id IN (${Prisma.join(slice)})
    `;
    for (const row of rows) {
      const ymd = normalizePostingDate(row.postingDate);
      if (ymd) postingDateById.set(row.id, ymd);
    }
  }
  return postingDateById;
}
