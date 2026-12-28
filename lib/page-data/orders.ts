import { findOrderIdsByKokoReferenceSearch } from "@/lib/approval-koko-list";
import { Prisma } from "@prisma/client";
import type { FulfillmentStage } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { getOrderPaymentGatewayColumnState } from "@/lib/order-payment-gateway-compat";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { prisma } from "@/lib/prisma";
import { eligibleMerchantUserWhere } from "@/lib/merchant-eligibility";
import { loadMerchantOrderScope, merchantScopeOwnsOrder } from "@/lib/merchant-order-scope";
import { cuidSchema, orderPaymentGatewayFilterSchema, type OrderStatusFilter } from "@/lib/validation";
import { DELIVERY_PAYMENT_APPROVAL, DELIVERY_PAYMENT_FINANCE_UI_ENABLED, FINANCE_PENDING_FULFILLMENT_EXCLUSION, FINANCE_PENDING_SPLIT_PAYMENT_QUEUE, ORDER_PAYMENT_APPROVAL, PAYMENT_METHOD_CHANGE_APPROVAL, reconcilePendingOrderPaymentApprovalsForCardOnDelivery } from "@/lib/approval-workflow";
import { maybeLogSlowDbRequest } from "@/lib/dbObservability";
import { resolveStoredOrderCustomerName } from "@/lib/erpnext-customer-display-name";
import { isValidCustomerDisplayName } from "@/lib/reports/csv";
import { isErpOutOfStockFulfillmentBlocked } from "@/lib/erp-fulfillment-block";
import {
  deliveryPipelineWhere,
  deliveryStageOrWhere,
  dispatchPipelineWhere,
  dispatchStageOrWhere,
  excludePosOrdersWhere,
  fulfillableOrderPipelineWhere,
  isDeliveryFulfillmentStages,
  isDispatchFulfillmentStages,
  sampleQueueWhere,
  printFulfillmentPipelineWhere,
} from "@/lib/fulfillment-queue-filters";
import { getLegacyAccSinvFulfillmentWhere } from "@/lib/legacy-acc-sinv";
import { enrichOrdersWithReplaceLinks } from "@/lib/order-replace-link-enrich";
import { resolveSplitPaymentDisplay } from "@/lib/approval-payment-split";

function pickOrderListCustomerName(order: {
  customer?: { firstName: string | null; lastName: string | null } | null;
  shippingAddress: unknown;
  billingAddress: unknown;
  rawPayload?: unknown;
}): string | null {
  const fromAddress = resolveStoredOrderCustomerName({
    shippingAddress: order.shippingAddress,
    billingAddress: order.billingAddress,
    rawPayload: order.rawPayload,
  });
  if (fromAddress) return fromAddress;
  if (order.customer?.firstName || order.customer?.lastName) {
    const name = [order.customer.firstName, order.customer.lastName].filter(Boolean).join(" ").trim();
    if (name) return name;
  }
  return null;
}

export type OrdersPageParams = {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  locationId?: string | null;
  sourceFilter?: string | null;
  merchantId?: string | null;
  search?: string | null;
  fulfillmentStages?: string | null;
  /** Inclusive bounds on `Order.createdAt` (typically from dashboard date filters). */
  createdFrom?: Date;
  createdTo?: Date;
  /** Match orders whose `paymentGatewayNames` contains this string (Shopify gateway name). */
  paymentGateway?: string | null;
  /** Financial or return-stage filter for the main orders list. */
  orderStatusFilter?: OrderStatusFilter;
  sampleSendLater?: "available" | "future" | "all";
  /** Alternate Sample/Free Issue queue showing ERP KOKO/Bank orders pending split setup. */
  includeSplitPaymentQueue?: boolean;
  returnFilter?: "normal" | "rearrange";
  /** Filter orders by MER coupon code (checks discountCodes JSON and ERP rawPayload). */
  merCode?: string | null;
  /** Dispatch search mode: Shopify at ready_to_dispatch only; ERP at order_received or ready_to_dispatch */
  dispatchMode?: boolean;
  /** Dispatched orders awaiting delivery complete (bulk delivery combobox) */
  deliveryMode?: boolean;
  /** Delivered orders awaiting finance invoice complete (bulk invoice combobox) */
  invoiceCompleteMode?: boolean;
  /** Print queue mode: Shopify at print stage (unprinted); ERP at order_received/ready_to_dispatch/print (unprinted) */
  printMode?: boolean;
  /** Generic unprinted-only filter (printCount === 0) */
  unprintedOnly?: boolean;
  /** Print history mode: orders with printCount > 0, optionally filtered by lastPrintedAt range */
  printHistoryMode?: boolean;
  /** Inclusive bounds on `Order.lastPrintedAt` (used by printHistoryMode). */
  lastPrintedFrom?: Date;
  lastPrintedTo?: Date;
  /** Signed-in viewer; merchants only see their own orders in the sample queue. */
  viewer?: { userId: string; roleNames: readonly string[] };
};

function startOfTomorrowUtc() {
  const now = new Date();
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  ));
}

function applyFulfillmentQueueBaseFilters(where: Prisma.OrderWhereInput) {
  where.financialStatus = { not: "voided" };
  where.totalPrice = { gte: 0 };
  where.AND = [
    ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
    FINANCE_PENDING_FULFILLMENT_EXCLUSION,
  ];
}

async function fetchDistinctPaymentGatewayNames(companyId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>(
    Prisma.sql`
      SELECT DISTINCT trim(u) AS name
      FROM "Order", unnest("paymentGatewayNames") AS u
      WHERE "companyId" = ${companyId}
      ORDER BY 1
    `
  );
  return rows.map((r) => r.name).filter((n) => n.length > 0);
}

const getOrdersPageLookups = unstable_cache(
  async (companyId: string) => {
    const gatewayColumns = await getOrderPaymentGatewayColumnState();
    // Sequential: Prisma pool is small; parallel lookups plus a DISTINCT on Order
    // starve other requests (P2024). This cache revalidates in the background.
    const locations = await prisma.companyLocation.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    const merchants = await prisma.user.findMany({
      where: {
        AND: [
          eligibleMerchantUserWhere(companyId),
          {
            OR: [
              { shopifyUserIds: { isEmpty: false } },
              { couponCodes: { isEmpty: false } },
            ],
          },
        ],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    });
    const paymentGatewayOptions = gatewayColumns.hasPaymentGatewayNames
      ? await fetchDistinctPaymentGatewayNames(companyId)
      : [];

    return {
      locations,
      merchants,
      paymentGatewayOptions,
    };
  },
  ["orders-page-lookups"],
  { revalidate: 60 }
);

/** Avoid running Card-on-Delivery reconcile on every paginated list hit. */
const cardOnDeliveryReconcileAt = new Map<string, number>();
const CARD_ON_DELIVERY_RECONCILE_TTL_MS = 60_000;

async function maybeReconcileCardOnDeliveryApprovals(companyId: string) {
  const now = Date.now();
  const last = cardOnDeliveryReconcileAt.get(companyId) ?? 0;
  if (now - last < CARD_ON_DELIVERY_RECONCILE_TTL_MS) return;
  cardOnDeliveryReconcileAt.set(companyId, now);
  try {
    await reconcilePendingOrderPaymentApprovalsForCardOnDelivery(companyId);
  } catch (error) {
    cardOnDeliveryReconcileAt.delete(companyId);
    console.error("[orders.page_data] card-on-delivery reconcile failed", error);
  }
}

export async function fetchOrdersPageData(companyId: string, params: OrdersPageParams = {}) {
  const startedAt = Date.now();
  // Unblock Card on Delivery stuck behind legacy intake ORDER_PAYMENT finance.
  // Throttled: concurrent page fetches were each scanning/updating approvals.
  await maybeReconcileCardOnDeliveryApprovals(companyId);
  const gatewayColumns = await getOrderPaymentGatewayColumnState();
  const page = params.page ?? 1;
  const limit = params.limit ?? 10;
  const sortOrder = params.sortOrder ?? "desc";
  const sortBy = params.sortBy?.trim();
  const skip = (page - 1) * limit;

  const SORT_FIELDS: Record<string, Prisma.OrderOrderByWithRelationInput> = {
    created: { createdAt: sortOrder },
    updated: { updatedAt: sortOrder },
    last_printed: { lastPrintedAt: sortOrder },
    dispatched: { dispatchedAt: sortOrder },
    delivery_complete: { deliveryCompleteAt: sortOrder },
    total: { totalPrice: sortOrder },
    order_number: { orderNumber: sortOrder },
    name: { name: sortOrder },
    source: { sourceName: sortOrder },
    location: { companyLocation: { name: sortOrder } },
    merchant: { assignedMerchant: { name: sortOrder } },
  };
  const orderBy: Prisma.OrderOrderByWithRelationInput =
    sortBy && sortBy in SORT_FIELDS ? SORT_FIELDS[sortBy]! : { createdAt: "desc" };

  const where: Prisma.OrderWhereInput = { companyId };

  if (params.locationId) {
    const idResult = cuidSchema.safeParse(params.locationId);
    if (idResult.success) {
      where.companyLocationId = idResult.data;
    }
  }

  if (params.sourceFilter === "pos" || params.sourceFilter === "web" || params.sourceFilter === "erpnext-pos") {
    where.sourceName = params.sourceFilter;
  }

  if (params.merchantId) {
    const idResult = cuidSchema.safeParse(params.merchantId);
    if (idResult.success) {
      where.assignedMerchantId = idResult.data;
    }
  }

  const gatewayParsed = orderPaymentGatewayFilterSchema.safeParse(params.paymentGateway ?? undefined);
  if (
    gatewayColumns.hasPaymentGatewayNames &&
    gatewayParsed.success &&
    gatewayParsed.data
  ) {
    where.paymentGatewayNames = { has: gatewayParsed.data };
  }

  if (params.orderStatusFilter === "order_received") {
    where.fulfillmentStage = "order_received";
  } else if (params.orderStatusFilter === "pending") {
    where.financialStatus = "pending";
  } else if (params.orderStatusFilter === "paid") {
    where.financialStatus = "paid";
  } else if (params.orderStatusFilter === "voided") {
    where.financialStatus = "voided";
  } else if (params.orderStatusFilter === "returned") {
    where.fulfillmentStage = "returned";
  } else if (params.orderStatusFilter === "returned_to_store") {
    where.fulfillmentStage = "returned_to_store";
  }

  if (params.search?.trim()) {
    const searchTerm = params.search.trim();
    const returnSiPattern = `%${searchTerm}`;
    const returnSiMatches = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM "Order"
      WHERE "companyId" = ${companyId}
        AND cardinality("erpReturnSalesInvoiceIds") > 0
        AND EXISTS (
          SELECT 1
          FROM unnest("erpReturnSalesInvoiceIds") AS si
          WHERE si ILIKE ${returnSiPattern}
        )
    `);
    const returnSiIds = returnSiMatches.map((r) => r.id);
    const kokoRefOrderIds = await findOrderIdsByKokoReferenceSearch(companyId, searchTerm);
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      {
        OR: [
          // suffix match: typing last digits finds orders ending with those digits
          { orderNumber: { endsWith: searchTerm, mode: "insensitive" } },
          { name: { endsWith: searchTerm, mode: "insensitive" } },
          { erpnextInvoiceId: { endsWith: searchTerm, mode: "insensitive" } },
          // substring match for contact fields
          { customerEmail: { contains: searchTerm, mode: "insensitive" } },
          { customerPhone: { contains: searchTerm, mode: "insensitive" } },
          // SKU on any line item (partial, case-insensitive)
          {
            lineItems: {
              some: {
                productItem: {
                  companyId,
                  sku: { contains: searchTerm, mode: "insensitive" },
                },
              },
            },
          },
          ...(returnSiIds.length > 0 ? [{ id: { in: returnSiIds } }] : []),
          ...(kokoRefOrderIds.length > 0 ? [{ id: { in: kokoRefOrderIds } }] : []),
        ],
      },
    ];
  }

  if (params.merCode?.trim()) {
    const pattern = `%${params.merCode.trim()}%`;
    const merMatches = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM "Order"
      WHERE "companyId" = ${companyId}
      AND (
        (
          "discountCodes" IS NOT NULL
          AND jsonb_typeof("discountCodes") = 'array'
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements("discountCodes") AS elem
            WHERE elem->>'code' ILIKE ${pattern}
          )
        )
        OR "rawPayload"->>'merchant_coupon_code' ILIKE ${pattern}
        OR "rawPayload"->'data'->>'merchant_coupon_code' ILIKE ${pattern}
        OR "rawPayload"->>'custom_merchant_coupon_code' ILIKE ${pattern}
        OR "rawPayload"->'data'->>'custom_merchant_coupon_code' ILIKE ${pattern}
      )
    `);
    where.id = { in: merMatches.map((r) => r.id) };
  }

  let isSampleQueueRequest = false;
  const VALID_STAGES = [
    "order_received",
    "sample_free_issue",
    "print",
    "returned_to_store",
    "returned",
    "ready_to_dispatch",
    "dispatched",
    "invoice_complete",
    "delivery_complete",
  ] as const;

  if (params.printMode) {
    // Shopify/manual: advance to print after samples; ERP: import marks sample done + print.
    where.OR = [
      { sourceName: { in: ["web", "manual"] }, fulfillmentStage: "print", printCount: 0 },
      { sourceName: "erpnext", fulfillmentStage: "print", printCount: 0 },
    ];
    where.financialStatus = { not: "voided" };
    where.totalPrice = { gte: 0 };
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      FINANCE_PENDING_FULFILLMENT_EXCLUSION,
    ];
  } else if (params.dispatchMode) {
    where.OR = dispatchStageOrWhere.OR;
    applyFulfillmentQueueBaseFilters(where);
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      dispatchPipelineWhere,
    ];
  } else if (params.deliveryMode) {
    where.fulfillmentStage = "dispatched";
    where.financialStatus = { not: "voided" };
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      FINANCE_PENDING_FULFILLMENT_EXCLUSION,
      deliveryPipelineWhere,
    ];
  } else if (params.invoiceCompleteMode) {
    // Manual invoice-complete queue only (Flow 2). Finance-approved prepaid already set
    // invoiceCompleteAt at approval and should not appear here.
    // POS / ERP POS are completed at the counter — never queue them for invoice complete.
    where.fulfillmentStage = "delivery_complete";
    where.financialStatus = { not: "voided" };
    where.invoiceCompleteAt = null;
    where.sourceName = excludePosOrdersWhere.sourceName;
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      deliveryPipelineWhere,
    ];
  } else if (params.fulfillmentStages?.trim()) {
    const stages = params.fulfillmentStages
      .trim()
      .split(",")
      .map((s) => s.trim())
      .filter((s) => VALID_STAGES.includes(s as (typeof VALID_STAGES)[number]));
    if (stages.length > 0) {
      if (isDispatchFulfillmentStages(stages)) {
        where.OR = dispatchStageOrWhere.OR;
        applyFulfillmentQueueBaseFilters(where);
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          dispatchPipelineWhere,
        ];
      } else if (isDeliveryFulfillmentStages(stages)) {
        where.OR = deliveryStageOrWhere.OR;
        where.financialStatus = { not: "voided" };
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
          FINANCE_PENDING_FULFILLMENT_EXCLUSION,
        ];
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          deliveryPipelineWhere,
        ];
      } else {
      where.fulfillmentStage = { in: stages as FulfillmentStage[] };
      where.sourceName = { in: ["web", "manual", "erpnext"] };
      where.financialStatus = { not: "voided" };
      const isSampleQueue =
        stages.includes("order_received") || stages.includes("sample_free_issue");
      // Sample queue keeps finance-pending prepaid orders visible so merchants can
      // open Split Payment next to payment type (no separate Split Payments tab).
      // Other early stages still hide finance-pending rows.
      const financeQueueFilter = params.includeSplitPaymentQueue
        ? FINANCE_PENDING_SPLIT_PAYMENT_QUEUE
        : isSampleQueue
          ? null
          : FINANCE_PENDING_FULFILLMENT_EXCLUSION;
      if (financeQueueFilter) {
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
          financeQueueFilter,
        ];
      }
      if (isSampleQueue) {
        isSampleQueueRequest = true;
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          sampleQueueWhere,
        ];
        const sampleSendLater = params.sampleSendLater ?? "available";
        const sendLaterFilter =
          sampleSendLater === "future"
            ? { sampleFreeIssueSendLaterDate: { gte: startOfTomorrowUtc() } }
            : sampleSendLater === "all"
              ? null
              : {
                  OR: [
                    { sampleFreeIssueSendLaterDate: null },
                    { sampleFreeIssueSendLaterDate: { lt: startOfTomorrowUtc() } },
                  ],
                };
        if (sendLaterFilter) {
          where.AND = [
            ...(Array.isArray(where.AND) ? where.AND : []),
            sendLaterFilter,
          ];
        }
      }
      }
    }
  }

  if (params.unprintedOnly) {
    where.printCount = 0;
  }

  // Exclude orders from locations that have been temporarily blocked from fulfillment
  if (params.printMode || params.dispatchMode || params.deliveryMode || params.invoiceCompleteMode || params.fulfillmentStages?.trim()) {
    where.companyLocation = { fulfillmentBlocked: false };
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      getLegacyAccSinvFulfillmentWhere(),
    ];
    const stages = params.fulfillmentStages
      ?.trim()
      .split(",")
      .map((s) => s.trim()) ?? [];
    const isDispatchQueue = params.dispatchMode || isDispatchFulfillmentStages(stages);
    const isDeliveryQueue = params.deliveryMode || isDeliveryFulfillmentStages(stages);
    const isInvoiceCompleteQueue = params.invoiceCompleteMode;

    if (isDispatchQueue) {
      where.approvalRequests = {
        none: { type: "order_cancel_approval", status: "pending" },
      };
    }

    const hasSampleQueueStage = stages.some(
      (s) => s === "order_received" || s === "sample_free_issue",
    );

    if (params.printMode) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        printFulfillmentPipelineWhere,
      ];
    } else if (!isDispatchQueue && !isDeliveryQueue && !isInvoiceCompleteQueue && !hasSampleQueueStage) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        fulfillableOrderPipelineWhere,
      ];
    }
  }

  if (params.printHistoryMode) {
    where.printCount = { gt: 0 };
    where.sourceName = { in: ["web", "manual", "erpnext"] };
    where.financialStatus = { not: "voided" };
    if (params.lastPrintedFrom || params.lastPrintedTo) {
      where.lastPrintedAt = {
        ...(params.lastPrintedFrom ? { gte: params.lastPrintedFrom } : {}),
        ...(params.lastPrintedTo ? { lte: params.lastPrintedTo } : {}),
      };
    }
  }

  if (params.createdFrom || params.createdTo) {
    where.createdAt = {
      ...(params.createdFrom ? { gte: params.createdFrom } : {}),
      ...(params.createdTo ? { lte: params.createdTo } : {}),
    };
  }

  if (params.returnFilter === "rearrange") {
    where.returns = { some: { actionType: "rearrange" } };
  } else if (params.returnFilter === "normal") {
    // Keep non-rearrange return history (invoice revert, etc.) visible on Ready to Dispatch.
    where.returns = { none: { actionType: "rearrange" } };
  }

  if (isSampleQueueRequest && params.viewer) {
    const scope = await loadMerchantOrderScope(
      companyId,
      params.viewer.userId,
      params.viewer.roleNames,
    );
    if (scope) {
      const candidates = await prisma.order.findMany({
        where,
        select: { id: true, discountCodes: true },
      });
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        {
          id: {
            in: candidates
              .filter((order) => merchantScopeOwnsOrder(scope, order.discountCodes))
              .map((order) => order.id),
          },
        },
      ];
    }
  }

  const orderSelect = {
    id: true,
    shopifyOrderId: true,
    orderNumber: true,
    name: true,
    erpnextInvoiceId: true,
    erpReturnSalesInvoiceIds: true,
    erpnextSyncError: true,
    sourceName: true,
    discountCodes: true,
    totalPrice: true,
    totalShipping: true,
    currency: true,
    financialStatus: true,
    fulfillmentStatus: true,
    customerEmail: true,
    customerPhone: true,
    shippingAddress: true,
    billingAddress: true,
    // Omit rawPayload on the list query — payloads are large and were triggering
    // live ERP name enrichment (HTTP) per missing name under pagination load.
    createdAt: true,
    customer: { select: { firstName: true, lastName: true } },
    fulfillmentStage: true,
    sampleFreeIssueCompleteAt: true,
    printCount: true,
    lastPrintedAt: true,
    packageOnHoldAt: true,
    packageReadyAt: true,
    dispatchedAt: true,
    revertedFromInvoiceCompleteAt: true,
    sampleFreeIssueSendLaterDate: true,
    companyLocation: { select: { id: true, name: true } },
    assignedMerchant: { select: { id: true, name: true, email: true, couponCodes: true } },
    packageHoldReason: { select: { id: true, name: true } },
    _count: { select: { lineItems: true } },
    replacedByOrderId: true,
    approvalRequests: {
      where: {
        status: "pending",
        type: { in: [ORDER_PAYMENT_APPROVAL, DELIVERY_PAYMENT_APPROVAL, PAYMENT_METHOD_CHANGE_APPROVAL] },
      },
      select: { id: true, type: true },
    },
    ...(gatewayColumns.hasPaymentGatewayNames ? { paymentGatewayNames: true } : {}),
    ...(gatewayColumns.hasPaymentGatewayPrimary ? { paymentGatewayPrimary: true } : {}),
  } satisfies Prisma.OrderSelect;

  const [total, orders, lookups] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      select: orderSelect,
    }),
    getOrdersPageLookups(companyId),
  ]);

  const storedCustomerNames = new Map(
    orders.map((o) => [o.id, pickOrderListCustomerName(o)] as const),
  );

  const orderIds = orders.map((o) => o.id);
  const [replaceLinks, splitApprovals] = await Promise.all([
    enrichOrdersWithReplaceLinks(
      companyId,
      orders.map((o) => ({ id: o.id, replacedByOrderId: o.replacedByOrderId })),
    ),
    orderIds.length === 0
      ? Promise.resolve([])
      : prisma.approvalRequest.findMany({
          where: {
            companyId,
            orderId: { in: orderIds },
            type: ORDER_PAYMENT_APPROVAL,
            status: { in: ["pending", "approved"] },
          },
          orderBy: { createdAt: "desc" },
          select: {
            orderId: true,
            status: true,
            requestNote: true,
            paymentLines: { select: { paymentMethod: true, amount: true } },
          },
        }),
  ]);
  const replaceByOrderId = new Map(replaceLinks.map((row) => [row.id, row]));

  const splitLabelByOrderId = new Map<string, string>();
  for (const approval of splitApprovals) {
    if (!approval.orderId || splitLabelByOrderId.has(approval.orderId)) continue;
    const split = resolveSplitPaymentDisplay(approval);
    if (split) splitLabelByOrderId.set(approval.orderId, split.pairLabel);
  }

  const ordersData = orders.map((o) => {
    const link = replaceByOrderId.get(o.id);
    const storedName = storedCustomerNames.get(o.id);
    return {
    id: o.id,
    shopifyOrderId: o.shopifyOrderId,
    orderNumber: o.orderNumber,
    name: o.name,
    erpnextInvoiceId: o.erpnextInvoiceId,
    erpReturnSalesInvoiceIds: o.erpReturnSalesInvoiceIds ?? [],
    sourceName: o.sourceName,
    totalPrice: o.totalPrice.toString(),
    totalShipping: o.totalShipping?.toString() ?? null,
    currency: o.currency,
    financialStatus: o.financialStatus,
    fulfillmentStatus: o.fulfillmentStatus,
    customerEmail: o.customerEmail,
    customerPhone: o.customerPhone,
    customerName:
      storedName && isValidCustomerDisplayName(storedName) ? storedName : null,
    createdAt: o.createdAt.toISOString(),
    companyLocation: o.companyLocation,
    assignedMerchant: o.assignedMerchant,
    discountCodes: o.discountCodes,
    lineItemCount: o._count.lineItems,
    printCount: o.printCount,
    lastPrintedAt: o.lastPrintedAt?.toISOString() ?? null,
    packageReadyAt: o.packageReadyAt?.toISOString() ?? null,
    dispatchedAt: o.dispatchedAt?.toISOString() ?? null,
    revertedFromInvoiceCompleteAt: o.revertedFromInvoiceCompleteAt?.toISOString() ?? null,
    packageOnHoldAt: o.packageOnHoldAt?.toISOString() ?? null,
    sampleFreeIssueSendLaterDate: o.sampleFreeIssueSendLaterDate?.toISOString() ?? null,
    packageHoldReason: o.packageHoldReason,
    fulfillmentStage: o.fulfillmentStage,
    sampleFreeIssueCompleteAt: o.sampleFreeIssueCompleteAt?.toISOString() ?? null,
    paymentGatewayNames: "paymentGatewayNames" in o ? o.paymentGatewayNames : [],
    paymentGatewayPrimary: "paymentGatewayPrimary" in o ? o.paymentGatewayPrimary : null,
    splitPaymentLabel: splitLabelByOrderId.get(o.id) ?? null,
    pendingPaymentApproval: o.approvalRequests.some((a) => a.type === ORDER_PAYMENT_APPROVAL),
    pendingMethodChangeApproval: o.approvalRequests.some((a) => a.type === PAYMENT_METHOD_CHANGE_APPROVAL),
    pendingDeliveryPaymentApproval:
      DELIVERY_PAYMENT_FINANCE_UI_ENABLED &&
      o.approvalRequests.some((a) => a.type === DELIVERY_PAYMENT_APPROVAL),
    erpOutOfStockBlocked: isErpOutOfStockFulfillmentBlocked({
      erpnextSyncError: o.erpnextSyncError,
      erpnextInvoiceId: o.erpnextInvoiceId,
    }),
    merchantCouponCode: getMerchantCouponCode({
      sourceName: o.sourceName,
      discountCodes: o.discountCodes,
      rawPayload: null,
      assignedMerchantCouponCodes: o.assignedMerchant?.couponCodes ?? null,
    }),
    discountCouponCode: getOrderDiscountCouponCode({
      sourceName: o.sourceName,
      discountCodes: o.discountCodes,
      rawPayload: null,
    }),
    replacedByOrder: link?.replacedByOrder
      ? { id: link.replacedByOrder.id, orderLabel: link.replacedByOrder.orderLabel }
      : null,
    replacedFromOrders: (link?.replacedFromOrders ?? []).map((row) => ({
      id: row.id,
      orderLabel: row.orderLabel,
    })),
  };
  });

  maybeLogSlowDbRequest("orders.page_data", startedAt, {
    companyId,
    page,
    limit,
    total,
  });

  return {
    orders: ordersData,
    total,
    page,
    limit,
    locations: lookups.locations,
    merchants: lookups.merchants,
    paymentGatewayOptions: lookups.paymentGatewayOptions,
  };
}
