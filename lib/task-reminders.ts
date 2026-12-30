import { Prisma } from "@prisma/client";
import { unstable_cache } from "next/cache";
import {
  loadSlimWaybillPayloads,
  WAYBILL_STATUS_KEYS,
} from "@/lib/citypak-waybill-slim-payload";

import {
  DELIVERY_PAYMENT_APPROVAL,
  DELIVERY_PAYMENT_FINANCE_UI_ENABLED,
  FINANCE_APPROVAL_TYPES,
  ORDER_PAYMENT_APPROVAL,
  resolveViewerFinanceLocationIds,
} from "@/lib/approval-workflow";
import {
  deliveryPipelineWhere,
  excludePosOrdersWhere,
  fulfillableOrderPipelineWhere,
  printFulfillmentPipelineWhere,
  sampleQueueWhere,
} from "@/lib/fulfillment-queue-filters";
import { getLegacyAccSinvFulfillmentWhere } from "@/lib/legacy-acc-sinv";
import { getHeadMerchantUserIds } from "@/lib/merchant-intern";
import { loadMerchantOrderScope, merchantScopeOwnsOrder } from "@/lib/merchant-order-scope";
import {
  CITYPAK_WAYBILL_SOURCE,
  readCitypakWaybillStatus,
} from "@/lib/citypak-api";
import { CITYPAK_OVERDUE_PATH, CITYPAK_OVERDUE_PERMISSION } from "@/lib/citypak-overdue/actions";
import {
  isDmCouponCode,
  isDmOnlyMerchantTracking,
  isMerchantTrackingCode,
  parseOrderCouponList,
} from "@/lib/merchant-dm-sales";
import { trackingCodesMatch } from "@/lib/merchant-wholesale";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { resolveOrderStageEnteredAt, waitingHoursSince } from "@/lib/order-stage-timing";
import { prisma } from "@/lib/prisma";
import {
  canSeeTaskReminderCategory,
  listVisibleTaskReminderCategories,
  resolveTaskReminderAudiences,
  shouldScopeSampleRemindersToMerchant,
  type TaskReminderAccessContext,
} from "@/lib/task-reminder-access";
import { taskReminderHref } from "@/lib/task-reminder-links";
import { TASK_REMINDER_SLA_MS } from "@/lib/task-reminder-sla";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { listUnresolvedCallFollowUpFailures } from "@/lib/call-follow-up-mail/failures";

export { TASK_REMINDER_SLA_HOURS, TASK_REMINDER_SLA_MS } from "@/lib/task-reminder-sla";
const REMINDER_LIMIT_PER_CATEGORY = 20;

export type TaskReminderCategory =
  | "erp_sync_warning"
  | "finance_approval"
  | "merchant_payment_approval"
  | "merchant_dispatch_pending"
  | "add_samples"
  | "print"
  | "rearrange_dispatch"
  | "ready_dispatch"
  | "return_action"
  | "delivery_pending"
  | "invoice_complete"
  | "purchasing_rop_threshold"
  | "stock_request_restocked"
  | "item_creation"
  | "shop_to_main"
  | "citypak_delivery_failed"
  | "discontinued_pending"
  | "discontinued_shopify_draft"
  | "call_follow_up_mail_failed"
  | "grn_storage_cleanup";

export type TaskReminder = {
  id: string;
  category: TaskReminderCategory;
  title: string;
  body: string;
  href: string;
  waitingHours: number;
  /** Human duration since the order was placed. Dispatch-pending tab only. */
  placedAgeLabel?: string;
  orderId?: string;
  invoiceLabel: string;
};

export type TaskRemindersResult = {
  reminders: TaskReminder[];
  totalCount: number;
  /** Full match counts per category (list may be capped, e.g. delivery_pending shows 20). */
  categoryCounts: Partial<Record<TaskReminderCategory, number>>;
  /** Categories this user may monitor (shown in HUD even when count is 0). */
  visibleCategories: TaskReminderCategory[];
};

type PermissionContext = TaskReminderAccessContext;

function startOfTomorrowUtc() {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
}

export function hasReminderPermission(
  context: PermissionContext,
  permission: string,
): boolean {
  const { permissionKeys, roleNames } = context;
  return (
    roleNames.includes("super_admin") ||
    roleNames.includes("admin") ||
    permissionKeys.includes(permission)
  );
}

export function isTaskReminderOverdue(since: Date | null | undefined, now: Date = new Date()): boolean {
  if (!since) return false;
  return now.getTime() - since.getTime() >= TASK_REMINDER_SLA_MS;
}

export function slaCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - TASK_REMINDER_SLA_MS);
}

/** Duration since the order was placed: `45m`, `3h 12m`, `2d 5h`. */
export function formatPlacedAge(since: Date, now: Date): string {
  const totalMinutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

function orderInvoiceLabel(order: {
  name: string | null;
  orderNumber: string | null;
  shopifyOrderId: string | null;
  id: string;
}) {
  return order.name ?? order.orderNumber ?? order.shopifyOrderId ?? order.id;
}

const baseFulfillmentOrderWhere = {
  ...fulfillableOrderPipelineWhere,
  financialStatus: { not: "voided" },
  packageOnHoldAt: null,
  companyLocation: { fulfillmentBlocked: false },
  AND: [getLegacyAccSinvFulfillmentWhere()],
  NOT: {
    approvalRequests: {
      some: { type: ORDER_PAYMENT_APPROVAL, status: "pending" },
    },
  },
} satisfies Prisma.OrderWhereInput;

function compactReminders(items: Array<TaskReminder | null>): TaskReminder[] {
  return items.filter((item): item is TaskReminder => item !== null);
}

type CappedReminders = { reminders: TaskReminder[]; totalCount: number };

function toCappedReminders(reminders: TaskReminder[]): CappedReminders {
  const sorted = [...reminders].sort((a, b) => b.waitingHours - a.waitingHours);
  return {
    totalCount: sorted.length,
    reminders: sorted.slice(0, REMINDER_LIMIT_PER_CATEGORY),
  };
}

async function fetchFinanceApprovalReminders(
  companyId: string,
  now: Date,
  financeLocationIds: string[] | null,
): Promise<CappedReminders> {
  if (financeLocationIds !== null && financeLocationIds.length === 0) {
    return { reminders: [], totalCount: 0 };
  }

  const approvalTypes = DELIVERY_PAYMENT_FINANCE_UI_ENABLED
    ? [...FINANCE_APPROVAL_TYPES]
    : FINANCE_APPROVAL_TYPES.filter((type) => type !== DELIVERY_PAYMENT_APPROVAL);

  const locationScope: Prisma.ApprovalRequestWhereInput | undefined =
    financeLocationIds === null
      ? undefined
      : {
          OR: [
            { order: { companyLocationId: { in: financeLocationIds } } },
            {
              orderReturn: {
                order: { companyLocationId: { in: financeLocationIds } },
              },
            },
          ],
        };

  const where: Prisma.ApprovalRequestWhereInput = {
    companyId,
    status: "pending",
    type: { in: approvalTypes },
    createdAt: { lte: slaCutoff(now) },
    ...(locationScope ?? {}),
    NOT: {
      OR: [
        { order: { financialStatus: "voided" } },
        {
          orderReturn: {
            order: { financialStatus: "voided" },
          },
        },
      ],
    },
  };

  const totalCount = await prisma.approvalRequest.count({ where });
  const approvals = await prisma.approvalRequest.findMany({
    where,
    orderBy: { createdAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
    select: {
      id: true,
      type: true,
      createdAt: true,
      order: {
        select: {
          id: true,
          name: true,
          orderNumber: true,
          shopifyOrderId: true,
        },
      },
      orderReturn: {
        select: {
          order: {
            select: {
              id: true,
              name: true,
              orderNumber: true,
              shopifyOrderId: true,
            },
          },
        },
      },
    },
  });

  const reminders = approvals.map((approval) => {
    const order = approval.order ?? approval.orderReturn?.order;
    const invoiceLabel = order ? orderInvoiceLabel(order) : approval.id;
    const waitingHours = waitingHoursSince(approval.createdAt, now);
    return {
      id: `finance_approval:${approval.id}`,
      category: "finance_approval" as const,
      title: "Finance approval overdue",
      body: `${invoiceLabel} has been waiting for your approval. Don't keep the customer waiting.`,
      href: taskReminderHref("/dashboard/approvals", { orderId: order?.id }),
      waitingHours,
      orderId: order?.id,
      invoiceLabel,
    };
  });

  return { reminders, totalCount };
}

function uniqueCouponCodes(codes: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const code of codes ?? []) {
    const trimmed = code.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function merchantOrderOwnershipOr(
  merchantUserId: string,
  merchantCouponCodes: string[],
): Prisma.OrderWhereInput[] {
  return [
    { assignedMerchantId: merchantUserId },
    ...uniqueCouponCodes(merchantCouponCodes).map((code) => ({
      discountCodes: { string_contains: code },
    })),
  ];
}

type ReminderMerchant = { id: string; codes: string[] };

/** The viewer, plus their head merchants when the viewer is an intern. Each keeps their own MER codes. */
async function loadReminderMerchants(
  companyId: string,
  userId: string,
): Promise<ReminderMerchant[]> {
  const headIds = await getHeadMerchantUserIds(userId, companyId);
  const merchants: ReminderMerchant[] = [];
  for (const id of [userId, ...headIds]) {
    const user = await prisma.user.findFirst({
      where: { id, companyId },
      select: { couponCodes: true, wholesaleCouponCodes: true },
    });
    merchants.push({
      id,
      codes: [...(user?.couponCodes ?? []), ...(user?.wholesaleCouponCodes ?? [])],
    });
  }
  return merchants;
}

/**
 * MER/WH code on the order wins: that order belongs to the merchant who owns
 * that code. assignedMerchantId is only a fallback when the order has no
 * merchant tracking code.
 */
export function merchantOwnsReminderOrder(
  order: {
    assignedMerchantId?: string | null;
    sourceName?: string | null;
    discountCodes?: unknown;
    rawPayload?: unknown;
  },
  merchantUserId: string,
  merchantCouponCodes: string[],
): boolean {
  const savedCodes = uniqueCouponCodes(merchantCouponCodes);
  const keys = new Set(savedCodes.map((code) => code.toLowerCase()));
  const orderCoupons = parseOrderCouponList(
    getMerchantCouponCode({
      sourceName: order.sourceName,
      discountCodes: order.discountCodes,
      rawPayload: order.rawPayload,
      joinAllDiscountCodes: true,
    }),
  );
  const tracking = orderCoupons.filter((code) => isMerchantTrackingCode(code));
  if (tracking.length > 0) {
    return tracking.some(
      (code) =>
        keys.has(code) || savedCodes.some((saved) => trackingCodesMatch(saved, code)),
    );
  }
  return order.assignedMerchantId === merchantUserId;
}

export function buildMerchantPaymentApprovalWhere(
  companyId: string,
  merchantUserId: string,
  merchantCouponCodes: string[] = [],
): Prisma.ApprovalRequestWhereInput {
  return {
    companyId,
    type: ORDER_PAYMENT_APPROVAL,
    status: "pending",
    order: {
      NOT: { financialStatus: "voided" },
      OR: merchantOrderOwnershipOr(merchantUserId, merchantCouponCodes),
    },
  };
}

export function mapMerchantPaymentApprovalReminder(
  approval: {
    id: string;
    createdAt: Date;
    order: {
      id: string;
      name: string | null;
      orderNumber: string | null;
      shopifyOrderId: string | null;
    } | null;
  },
  now: Date,
): TaskReminder {
  const invoiceLabel = approval.order
    ? orderInvoiceLabel(approval.order)
    : approval.id;
  const waitingHours = waitingHoursSince(approval.createdAt, now);
  return {
    id: `merchant_payment_approval:${approval.id}`,
    category: "merchant_payment_approval",
    title: "Payment approval pending",
    body: `${invoiceLabel} is waiting for finance payment approval (${waitingHours}h).`,
    href: taskReminderHref("/dashboard/merchant", { orderId: approval.order?.id }),
    waitingHours,
    orderId: approval.order?.id,
    invoiceLabel,
  };
}

async function fetchMerchantPaymentApprovalReminders(
  companyId: string,
  context: PermissionContext,
  now: Date,
): Promise<CappedReminders> {
  if (!context.userId) {
    return { reminders: [], totalCount: 0 };
  }

  const merchants = await loadReminderMerchants(companyId, context.userId);
  const where = {
    OR: merchants.map((m) => buildMerchantPaymentApprovalWhere(companyId, m.id, m.codes)),
  };
  const approvals = await prisma.approvalRequest.findMany({
    where,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      order: {
        select: {
          id: true,
          name: true,
          orderNumber: true,
          shopifyOrderId: true,
          assignedMerchantId: true,
          sourceName: true,
          discountCodes: true,
        },
      },
    },
  });
  const owned = approvals.filter(
    (approval) =>
      approval.order != null &&
      merchants.some((m) => merchantOwnsReminderOrder(approval.order!, m.id, m.codes)),
  );

  return {
    totalCount: owned.length,
    reminders: owned
      .slice(0, REMINDER_LIMIT_PER_CATEGORY)
      .map((approval) => mapMerchantPaymentApprovalReminder(approval, now)),
  };
}

const MERCHANT_DISPATCH_PENDING_STAGES = [
  "order_received",
  "sample_free_issue",
  "print",
  "ready_to_dispatch",
] as const;

export function buildMerchantDispatchPendingWhere(
  companyId: string,
  merchantUserId: string,
  merchantCouponCodes: string[] = [],
): Prisma.OrderWhereInput {
  return {
    companyId,
    cancelledAt: null,
    dispatchedAt: null,
    fulfillmentStage: { in: [...MERCHANT_DISPATCH_PENDING_STAGES] },
    ...excludePosOrdersWhere,
    NOT: { financialStatus: "voided" },
    OR: merchantOrderOwnershipOr(merchantUserId, merchantCouponCodes),
  };
}

export function mapMerchantDispatchPendingReminder(
  order: {
    id: string;
    name: string | null;
    orderNumber: string | null;
    shopifyOrderId: string | null;
    createdAt: Date;
  },
  now: Date,
): TaskReminder {
  const invoiceLabel = orderInvoiceLabel(order);
  const waitingHours = waitingHoursSince(order.createdAt, now);
  const placedAgeLabel = formatPlacedAge(order.createdAt, now);
  return {
    id: `merchant_dispatch_pending:${order.id}`,
    category: "merchant_dispatch_pending",
    title: "Dispatch pending",
    body: `${invoiceLabel} placed ${placedAgeLabel} ago. Still pending dispatch.`,
    href: taskReminderHref("/dashboard/merchant", { orderId: order.id }),
    waitingHours,
    placedAgeLabel,
    orderId: order.id,
    invoiceLabel,
  };
}

async function fetchMerchantDispatchPendingReminders(
  companyId: string,
  context: PermissionContext,
  now: Date,
): Promise<CappedReminders> {
  if (!context.userId) {
    return { reminders: [], totalCount: 0 };
  }

  const merchants = await loadReminderMerchants(companyId, context.userId);
  const where = {
    OR: merchants.map((m) => buildMerchantDispatchPendingWhere(companyId, m.id, m.codes)),
  };
  const orders = await prisma.order.findMany({
    where,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      createdAt: true,
      assignedMerchantId: true,
      sourceName: true,
      discountCodes: true,
    },
  });
  const owned = orders.filter((order) =>
    merchants.some((m) => merchantOwnsReminderOrder(order, m.id, m.codes)),
  );

  return {
    totalCount: owned.length,
    reminders: owned
      .slice(0, REMINDER_LIMIT_PER_CATEGORY)
      .map((order) => mapMerchantDispatchPendingReminder(order, now)),
  };
}

async function fetchSampleReminders(
  companyId: string,
  now: Date,
  context: PermissionContext,
): Promise<CappedReminders> {
  const tomorrow = startOfTomorrowUtc();
  const merchantScope = context.userId
    ? await loadMerchantOrderScope(companyId, context.userId, context.roleNames)
    : null;
  const scopedUserId =
    !merchantScope && shouldScopeSampleRemindersToMerchant(context) ? context.userId : undefined;
  const headIds = scopedUserId ? await getHeadMerchantUserIds(scopedUserId, companyId) : [];
  const orders = await prisma.order.findMany({
    where: {
      companyId,
      financialStatus: { not: "voided" },
      packageOnHoldAt: null,
      companyLocation: { fulfillmentBlocked: false },
      sourceName: { in: ["web", "manual"] },
      fulfillmentStage: { in: ["order_received", "sample_free_issue"] },
      ...(scopedUserId
        ? { assignedMerchantId: { in: [scopedUserId, ...headIds] } }
        : {}),
      AND: [
        getLegacyAccSinvFulfillmentWhere(),
        sampleQueueWhere,
        {
          NOT: {
            approvalRequests: {
              some: { type: ORDER_PAYMENT_APPROVAL, status: "pending" },
            },
          },
        },
      ],
      OR: [
        { sampleFreeIssueSendLaterDate: null },
        { sampleFreeIssueSendLaterDate: { lt: tomorrow } },
      ],
    },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      createdAt: true,
      updatedAt: true,
      fulfillmentStage: true,
      fulfillmentStageEnteredAt: true,
      sampleFreeIssueCompleteAt: true,
      packageReadyAt: true,
      dispatchedAt: true,
      deliveryCompleteAt: true,
      invoiceCompleteAt: true,
      discountCodes: merchantScope !== null,
    },
    orderBy: { createdAt: "asc" },
  });

  const reminders = compactReminders(
    orders.map((order) => {
      if (merchantScope && !merchantScopeOwnsOrder(merchantScope, order.discountCodes)) return null;
      const since = resolveOrderStageEnteredAt(order);
      if (!isTaskReminderOverdue(since, now)) return null;
      const invoiceLabel = orderInvoiceLabel(order);
      const waitingHours = waitingHoursSince(since, now);
      return {
        id: `add_samples:${order.id}`,
        category: "add_samples" as const,
        title: "Samples needed",
        body: `${invoiceLabel} is waiting for samples (${waitingHours}h). Add samples so fulfillment can continue.`,
        href: taskReminderHref("/dashboard/fulfillment/sample-free-issue", { orderId: order.id }),
        waitingHours,
        orderId: order.id,
        invoiceLabel,
      };
    }),
  );

  return toCappedReminders(reminders);
}

async function fetchPrintReminders(companyId: string, now: Date): Promise<CappedReminders> {
  const orders = await prisma.order.findMany({
    where: {
      companyId,
      financialStatus: { not: "voided" },
      packageOnHoldAt: null,
      companyLocation: { fulfillmentBlocked: false },
      printCount: 0,
      totalPrice: { gte: 0 },
      AND: [
        getLegacyAccSinvFulfillmentWhere(),
        printFulfillmentPipelineWhere,
        {
          NOT: {
            approvalRequests: {
              some: { type: ORDER_PAYMENT_APPROVAL, status: "pending" },
            },
          },
        },
      ],
      OR: [
        { sourceName: { in: ["web", "manual"] }, fulfillmentStage: "print" },
        {
          sourceName: "erpnext",
          fulfillmentStage: { in: ["order_received", "ready_to_dispatch", "print"] },
        },
      ],
    },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      fulfillmentStage: true,
      fulfillmentStageEnteredAt: true,
      createdAt: true,
      updatedAt: true,
      sampleFreeIssueCompleteAt: true,
      packageReadyAt: true,
      dispatchedAt: true,
      deliveryCompleteAt: true,
      invoiceCompleteAt: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const reminders = compactReminders(
    orders.map((order) => {
      const since = resolveOrderStageEnteredAt(order);
      if (!isTaskReminderOverdue(since, now)) return null;
      const invoiceLabel = orderInvoiceLabel(order);
      const waitingHours = waitingHoursSince(since, now);
      return {
        id: `print:${order.id}`,
        category: "print" as const,
        title: "Waiting to print",
        body: `${invoiceLabel} has been waiting to print for ${waitingHours}h.`,
        href: taskReminderHref("/dashboard/fulfillment/print", { orderId: order.id }),
        waitingHours,
        orderId: order.id,
        invoiceLabel,
      };
    }),
  );

  return toCappedReminders(reminders);
}

/** Pre-dispatch stages where a printed order can still sit before shipping. */
const DISPATCH_REMINDER_STAGES = [
  "order_received",
  "sample_free_issue",
  "print",
  "ready_to_dispatch",
] as const;

/**
 * Clock for Dispatch / Rearrange bubbles: time since last print.
 * Package ready is ignored — package ready and dispatch often happen together.
 */
export function resolveDispatchReminderSince(order: {
  lastPrintedAt?: Date | null;
}): Date | null {
  return order.lastPrintedAt ?? null;
}

async function fetchDispatchReminders(
  companyId: string,
  now: Date,
  rearrange: boolean,
): Promise<CappedReminders> {
  const category: TaskReminderCategory = rearrange ? "rearrange_dispatch" : "ready_dispatch";
  // Printed, not yet dispatched — SLA from lastPrintedAt (not packageReadyAt).
  // POS / counter sales skip warehouse dispatch and are excluded.
  const where: Prisma.OrderWhereInput = {
    companyId,
    ...baseFulfillmentOrderWhere,
    printCount: { gt: 0 },
    lastPrintedAt: { not: null, lte: slaCutoff(now) },
    dispatchedAt: null,
    fulfillmentStage: { in: [...DISPATCH_REMINDER_STAGES] },
    ...excludePosOrdersWhere,
    totalPrice: { gte: 0 },
    returns: rearrange ? { some: { actionType: "rearrange" } } : { none: {} },
  };

  const totalCount = await prisma.order.count({ where });
  const orders = await prisma.order.findMany({
    where,
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      lastPrintedAt: true,
    },
    orderBy: { lastPrintedAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
  });

  const reminders = orders.map((order) => {
    const since = resolveDispatchReminderSince(order)!;
    const invoiceLabel = orderInvoiceLabel(order);
    const waitingHours = waitingHoursSince(since, now);
    return {
      id: `${category}:${order.id}`,
      category,
      title: rearrange ? "Rearrange dispatch overdue" : "Ready to dispatch overdue",
      body: rearrange
        ? `${invoiceLabel} rearrange has been waiting for dispatch (${waitingHours}h). Don't keep the customer waiting.`
        : `${invoiceLabel} was printed ${waitingHours}h ago and is still waiting to dispatch.`,
      href: taskReminderHref("/dashboard/fulfillment/dispatch", {
        orderId: order.id,
        queue: rearrange ? "rearrange" : undefined,
      }),
      waitingHours,
      orderId: order.id,
      invoiceLabel,
    };
  });

  return { reminders, totalCount };
}

async function fetchReturnActionReminders(
  companyId: string,
  context: PermissionContext,
  now: Date,
): Promise<TaskReminder[]> {
  const merchantScope = context.userId
    ? await loadMerchantOrderScope(companyId, context.userId, context.roleNames)
    : null;
  const returns = await prisma.orderReturn.findMany({
    where: {
      companyId,
      actionStatus: "pending",
      returnDate: { lte: slaCutoff(now) },
    },
    orderBy: { returnDate: "asc" },
    take: merchantScope ? undefined : REMINDER_LIMIT_PER_CATEGORY,
    select: {
      id: true,
      returnDate: true,
      order: {
        select: {
          id: true,
          name: true,
          orderNumber: true,
          shopifyOrderId: true,
          discountCodes: merchantScope !== null,
        },
      },
    },
  });

  const visible = merchantScope
    ? returns
        .filter((item) => merchantScopeOwnsOrder(merchantScope, item.order.discountCodes))
        .slice(0, REMINDER_LIMIT_PER_CATEGORY)
    : returns;

  return visible.map((item) => {
    const invoiceLabel = orderInvoiceLabel(item.order);
    const waitingHours = waitingHoursSince(item.returnDate, now);
    return {
      id: `return_action:${item.id}`,
      category: "return_action" as const,
      title: "Return needs action",
      body: `${invoiceLabel} return has been waiting for action (${waitingHours}h). Rearrange or resolve it.`,
      href: taskReminderHref("/dashboard/returns", { orderId: item.order.id }),
      waitingHours,
      orderId: item.order.id,
      invoiceLabel,
    };
  });
}

async function fetchErpSyncWarnings(companyId: string, userId: string, now: Date): Promise<TaskReminder[]> {
  const alerts = await prisma.$queryRaw<
    Array<{
      id: string;
      title: string;
      body: string | null;
      createdAt: Date;
      entityId: string | null;
    }>
  >(
    Prisma.sql`
      SELECT "id", "title", "body", "createdAt", "entityId"
      FROM "Notification"
      WHERE "companyId" = ${companyId}
        AND "userId" = ${userId}
        AND "type" = 'erp_sync_failure'
        AND "readAt" IS NULL
      ORDER BY "createdAt" DESC
      LIMIT 20
    `
  );

  return alerts.map((alert) => {
    const invoiceLabel = alert.entityId?.trim() || "ERP sync";
    return {
      id: `erp_sync_warning:${alert.id}`,
      category: "erp_sync_warning" as const,
      title: alert.title,
      body: alert.body ?? "ERP sync failed. Dismiss when reviewed.",
      href: "/dashboard/orders",
      waitingHours: waitingHoursSince(alert.createdAt, now),
      invoiceLabel,
    };
  });
}

async function fetchDeliveryPendingReminders(
  companyId: string,
  now: Date,
): Promise<{ reminders: TaskReminder[]; totalCount: number }> {
  const where: Prisma.OrderWhereInput = {
    companyId,
    ...deliveryPipelineWhere,
    financialStatus: { not: "voided" },
    fulfillmentStage: "dispatched",
    deliveryCompleteAt: null,
    dispatchedAt: { not: null, lte: slaCutoff(now) },
    AND: [getLegacyAccSinvFulfillmentWhere()],
  };

  const totalCount = await prisma.order.count({ where });
  const orders = await prisma.order.findMany({
    where,
    // Most overdue first (oldest dispatch); list capped — badge uses totalCount.
    orderBy: { dispatchedAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      dispatchedAt: true,
    },
  });

  const reminders = orders.map((order) => {
    const since = order.dispatchedAt!;
    const invoiceLabel = orderInvoiceLabel(order);
    const waitingHours = waitingHoursSince(since, now);
    return {
      id: `delivery_pending:${order.id}`,
      category: "delivery_pending" as const,
      title: "Delivery not completed",
      body: `${invoiceLabel} was dispatched ${waitingHours}h ago and delivery is not marked complete.`,
      href: taskReminderHref("/dashboard/fulfillment/delivery-invoice", { orderId: order.id }),
      waitingHours,
      orderId: order.id,
      invoiceLabel,
    };
  });

  return { reminders, totalCount };
}

async function fetchInvoiceCompleteReminders(
  companyId: string,
  now: Date,
  financeLocationIds: string[] | null,
): Promise<{ reminders: TaskReminder[]; totalCount: number }> {
  if (financeLocationIds !== null && financeLocationIds.length === 0) {
    return { reminders: [], totalCount: 0 };
  }

  const where: Prisma.OrderWhereInput = {
    companyId,
    ...deliveryPipelineWhere,
    financialStatus: { not: "voided" },
    fulfillmentStage: "delivery_complete",
    invoiceCompleteAt: null,
    // POS / ERP POS are completed at the counter — no invoice-complete reminder.
    ...excludePosOrdersWhere,
    deliveryCompleteAt: { not: null, lte: slaCutoff(now) },
    AND: [getLegacyAccSinvFulfillmentWhere()],
    ...(financeLocationIds !== null
      ? { companyLocationId: { in: financeLocationIds } }
      : {}),
  };

  const totalCount = await prisma.order.count({ where });
  const orders = await prisma.order.findMany({
    where,
    // Most overdue first (oldest delivery); list capped — badge uses totalCount.
    orderBy: { deliveryCompleteAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      deliveryCompleteAt: true,
    },
  });

  const reminders = orders.map((order) => {
    const since = order.deliveryCompleteAt!;
    const invoiceLabel = orderInvoiceLabel(order);
    const waitingHours = waitingHoursSince(since, now);
    return {
      id: `invoice_complete:${order.id}`,
      category: "invoice_complete" as const,
      title: "Invoice not completed",
      body: `${invoiceLabel} was delivered ${waitingHours}h ago and invoice is not marked complete.`,
      href: taskReminderHref("/dashboard/fulfillment/invoice-complete", { orderId: order.id }),
      waitingHours,
      orderId: order.id,
      invoiceLabel,
    };
  });

  return { reminders, totalCount };
}

const loadPurchasingRopThresholdSkus = unstable_cache(
  async (companyId: string) => {
    const { listBelowThresholdSkus } = await import("@/lib/osf/below-threshold-skus");
    return listBelowThresholdSkus(companyId, {
      limit: REMINDER_LIMIT_PER_CATEGORY,
    });
  },
  ["task-reminders-purchasing-rop-threshold"],
  { revalidate: 300 },
);

async function fetchPurchasingRopThresholdReminders(companyId: string) {
  try {
    const items = await loadPurchasingRopThresholdSkus(companyId);
    const reminders = items.map((item) => ({
      id: `purchasing_rop_threshold:${item.sku}`,
      category: "purchasing_rop_threshold" as const,
      title: `${item.sku} below ROP threshold`,
      body: `${item.productTitle}: stock ${item.stockPctOfRop}% of ROP (threshold ${item.thresholdPercent}%).`,
      href: "/dashboard/purchasing/osf",
      waitingHours: 0,
      invoiceLabel: item.sku,
    }));
    return { reminders, totalCount: items.length };
  } catch (err) {
    console.error("[reminders] purchasing_rop_threshold", err);
    return { reminders: [] as TaskReminder[], totalCount: 0 };
  }
}

/** Creator's staff stock requests whose item is back in stock and still marked New. */
async function fetchStockRequestRestockedReminders(
  companyId: string,
  userId: string,
  now: Date,
): Promise<CappedReminders> {
  const { listRestockedRequestsForCreator } = await import("@/lib/wishlist-buddy/requests");
  try {
    const { rows, totalCount } = await listRestockedRequestsForCreator({
      companyId,
      userId,
      limit: REMINDER_LIMIT_PER_CATEGORY,
    });
    const reminders = rows.map((row) => ({
      id: `stock_request_restocked:${row.id}`,
      category: "stock_request_restocked" as const,
      title: `${row.sku ?? row.productTitle} is back in stock`,
      body: `${row.productTitle} for ${row.customerName}${row.restockedWarehouse ? ` (in ${row.restockedWarehouse})` : ""}. Contact the customer and update the request.`,
      href: "/dashboard/orders/stock-requests?tab=mine",
      waitingHours: row.restockedAt ? waitingHoursSince(row.restockedAt, now) : 0,
      invoiceLabel: row.sku ?? row.productTitle,
    }));
    return { reminders, totalCount };
  } catch (err) {
    console.error("[reminders] stock_request_restocked", err);
    return { reminders: [], totalCount: 0 };
  }
}

async function fetchItemCreationReminders(companyId: string, context: PermissionContext, now: Date): Promise<CappedReminders> {
  const isItemAdmin = context.permissionKeys.includes("item_creation.admin.manage_all") || context.roleNames.some((role) => role === "admin" || role === "super_admin" || role === "manager");
  const canDigitalAdmin = isItemAdmin || context.permissionKeys.includes("item_creation.digital_marketing.admin");
  const canSeo = isItemAdmin || context.permissionKeys.includes("item_creation.seo.manage");
  const canDigital = canDigitalAdmin ||
    context.permissionKeys.includes("item_creation.digital_marketing.manage") ||
    context.permissionKeys.includes("item_creation.digital_marketing.admin");
  const canPurchasing = isItemAdmin || context.permissionKeys.includes("item_creation.purchasing.manage");
  const canStores = isItemAdmin || context.permissionKeys.includes("item_creation.stores.manage");
  if (!canSeo && !canDigital && !canPurchasing && !canStores) return { reminders: [], totalCount: 0 };

  const requests = await prisma.itemCreationRequest.findMany({
    where: { companyId, overallStatus: "IN_PROGRESS" },
    orderBy: { createdAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
    select: {
      id: true, sku: true, createdAt: true, itemCreatedAt: true,
      digitalMarketingAssigneeId: true,
      seoSetupStatus: true, digitalMarketingStatus: true, purchasingStatus: true,
      storeTransferStatus: true, storeStockStatus: true,
    },
  });
  const reminders: TaskReminder[] = [];
  for (const request of requests) {
    let stage: string | null = null;
    let since = request.createdAt;
    let relevant = isItemAdmin;
    if (request.seoSetupStatus === "PENDING") {
      stage = "SEO item creation";
      relevant ||= canSeo;
    } else if (request.seoSetupStatus === "ITEM_CREATED" && request.digitalMarketingStatus === "PENDING") {
      stage = "Digital Marketing image";
      since = request.itemCreatedAt ?? request.createdAt;
      relevant ||= canDigital && (
        isVaultOsDeployment() ||
        canDigitalAdmin ||
        !request.digitalMarketingAssigneeId ||
        request.digitalMarketingAssigneeId === context.userId
      );
    } else if (request.purchasingStatus === "WAITING_FOR_PRICES") {
      stage = "Purchasing prices";
      relevant ||= canPurchasing;
    } else if (request.storeTransferStatus === "PENDING") {
      stage = "Stores transfer";
      relevant ||= canStores;
    } else if (request.storeStockStatus !== "STOCK_ADDED") {
      stage = "Stores stock";
      relevant ||= canStores;
    }
    if (!stage || !relevant) continue;
    const waitingHours = waitingHoursSince(since, now);
    reminders.push({
      id: `item_creation:${request.id}:${stage}`,
      category: "item_creation",
      title: `${request.sku} needs ${stage}`,
      body: waitingHours >= 10 ? `${stage} has been waiting for ${waitingHours}h.` : `${request.sku} is ready for ${stage}.`,
      href: "/dashboard/products/item-creation",
      waitingHours,
      invoiceLabel: request.sku,
    });
  }
  return { reminders, totalCount: reminders.length };
}

async function fetchShopToMainReminders(companyId: string, now: Date): Promise<CappedReminders> {
  const where = {
    companyId,
    direction: "shop_to_main" as const,
    status: "requested" as const,
  };
  const totalCount = await prisma.materialTransfer.count({ where });
  const rows = await prisma.materialTransfer.findMany({
    where,
    orderBy: { createdAt: "asc" },
    take: REMINDER_LIMIT_PER_CATEGORY,
    include: { lines: { select: { sentQty: true } } },
  });
  const reminders = rows.map((row) => {
    const units = row.lines.reduce((sum, line) => sum + line.sentQty, 0);
    return {
      id: `shop_to_main:${row.id}`,
      category: "shop_to_main" as const,
      title: `Shop return from ${row.sourceWarehouse}`,
      body: `${units} units waiting for a stores count.`,
      href: "/dashboard/store/material-transfer?tab=returns",
      waitingHours: waitingHoursSince(row.createdAt, now),
      invoiceLabel: row.sourceWarehouse,
    };
  });
  return { reminders, totalCount };
}

/** CityPak agreed to deliver within this many calendar days of dispatch. */
export const CITYPAK_DELIVERY_SLA_DAYS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
const COLOMBO_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function colomboDayNumber(date: Date): number {
  return Math.floor((date.getTime() + COLOMBO_OFFSET_MS) / DAY_MS);
}

export type CitypakOverdueOrder = {
  orderId: string;
  waybillId: string;
  waybillNo: string;
  invoiceLabel: string;
  dispatchedAt: string;
  daysSinceDispatch: number;
  statusLabel: string;
  href: string;
};

/** Null unless the order is past the CityPak delivery window and still open. */
export function toCitypakOverdueOrder(
  order: {
    id: string;
    name: string | null;
    orderNumber: string | null;
    shopifyOrderId: string | null;
    dispatchedAt: Date | null;
    returns: Array<{ createdAt: Date }>;
    /** CityPak waybills, newest first. */
    waybills: Array<{ id: string; waybillNo: string; rawPayload: unknown }>;
  },
  now: Date,
): CitypakOverdueOrder | null {
  const { dispatchedAt } = order;
  const waybill = order.waybills[0];
  if (!dispatchedAt || !waybill) return null;
  const daysSinceDispatch = colomboDayNumber(now) - colomboDayNumber(dispatchedAt);
  if (daysSinceDispatch <= CITYPAK_DELIVERY_SLA_DAYS) return null;
  // A return recorded before this dispatch belongs to an earlier attempt.
  if (order.returns.some((r) => r.createdAt >= dispatchedAt)) return null;
  const latest = readCitypakWaybillStatus(waybill.rawPayload);
  if (latest.status === "returned") return null;
  const delivered = order.waybills.some(
    (w) => readCitypakWaybillStatus(w.rawPayload).status === "delivered",
  );
  if (delivered) return null;
  return {
    orderId: order.id,
    waybillId: waybill.id,
    waybillNo: waybill.waybillNo,
    invoiceLabel: orderInvoiceLabel(order),
    dispatchedAt: dispatchedAt.toISOString(),
    daysSinceDispatch,
    statusLabel: latest.statusLabel ?? "Not checked",
    href: taskReminderHref("/dashboard/fulfillment/waybill-lookup", {
      waybillId: waybill.id,
      orderId: order.id,
    }),
  };
}

/** Coupon strings on the order for DM/MER ownership (ERP may omit DM_General from MER-only extract). */
export function collectOrderCouponCodesForReminder(order: {
  sourceName?: string | null;
  discountCodes?: unknown;
  rawPayload?: unknown;
}): string[] {
  const codes = new Set<string>();
  const joined = getMerchantCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload,
    joinAllDiscountCodes: true,
  });
  for (const code of parseOrderCouponList(joined)) {
    codes.add(code);
  }
  if (Array.isArray(order.discountCodes)) {
    for (const entry of order.discountCodes) {
      if (entry == null || typeof entry !== "object") continue;
      const code = (entry as Record<string, unknown>).code;
      if (typeof code !== "string" || !code.trim()) continue;
      codes.add(code.trim().toLowerCase());
    }
  }
  return [...codes];
}

/**
 * Personal MER ownership, or DM-only orders for viewers who hold DM coupon codes
 * (Sandali / MER115 family — no hardcoded user id).
 */
export function merchantOwnsCitypakDeliveryFailedOrder(
  order: {
    assignedMerchantId?: string | null;
    sourceName?: string | null;
    discountCodes?: unknown;
    rawPayload?: unknown;
  },
  merchantUserId: string,
  merchantCouponCodes: string[],
): boolean {
  if (merchantOwnsReminderOrder(order, merchantUserId, merchantCouponCodes)) {
    return true;
  }
  const orderCoupons = collectOrderCouponCodesForReminder(order);
  if (!isDmOnlyMerchantTracking(orderCoupons)) return false;
  return merchantCouponCodes.some((code) => isDmCouponCode(code));
}

/** Overdue CityPak orders, oldest first. Pass a merchant to limit to the orders they own. */
export async function listCitypakOverdueOrders(
  companyId: string,
  merchantUserId: string | null,
  now: Date = new Date(),
): Promise<CitypakOverdueOrder[]> {
  const merchants = merchantUserId
    ? await loadReminderMerchants(companyId, merchantUserId)
    : [];

  const orders = await prisma.order.findMany({
    where: {
      companyId,
      dispatchedAt: { lt: new Date(now.getTime() - CITYPAK_DELIVERY_SLA_DAYS * DAY_MS) },
      deliveryCompleteAt: null,
      cancelledAt: null,
      dispatchedByRiderId: null,
      waybills: { some: { source: CITYPAK_WAYBILL_SOURCE } },
    },
    orderBy: { dispatchedAt: "asc" },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      shopifyOrderId: true,
      assignedMerchantId: true,
      sourceName: true,
      discountCodes: true,
      dispatchedAt: true,
      returns: { select: { createdAt: true } },
      waybills: {
        where: { source: CITYPAK_WAYBILL_SOURCE },
        orderBy: { createdAt: "desc" },
        select: { id: true, waybillNo: true },
      },
    },
  });
  const waybillPayloads = await loadSlimWaybillPayloads(
    orders.flatMap((order) => order.waybills.map((waybill) => waybill.id)),
    WAYBILL_STATUS_KEYS,
  );

  return orders
    .filter(
      (order) =>
        !merchantUserId ||
        merchants.some((m) => merchantOwnsCitypakDeliveryFailedOrder(order, m.id, m.codes)),
    )
    .map((order) => toCitypakOverdueOrder({
      ...order,
      waybills: order.waybills.map((waybill) => ({
        ...waybill,
        rawPayload: waybillPayloads.get(waybill.id) ?? null,
      })),
    }, now))
    .filter((row): row is CitypakOverdueOrder => row !== null);
}

async function fetchCitypakDeliveryFailedReminders(
  companyId: string,
  context: PermissionContext,
  now: Date,
): Promise<CappedReminders> {
  const audiences = resolveTaskReminderAudiences(context);
  const scopeToMerchant =
    audiences.has("merchant") && !audiences.has("admin");
  if (scopeToMerchant && !context.userId) {
    return { reminders: [], totalCount: 0 };
  }

  const rows = await listCitypakOverdueOrders(
    companyId,
    scopeToMerchant ? (context.userId ?? null) : null,
    now,
  );
  return toCappedReminders(
    rows.map((row) => ({
      id: `citypak_delivery_failed:${row.waybillId}`,
      category: "citypak_delivery_failed",
      title: "City Pack not delivered",
      body: `${row.invoiceLabel} · ${row.waybillNo} — ${row.daysSinceDispatch} days since dispatch (${row.statusLabel}).`,
      // Without the page permission the bubble keeps opening the waybill lookup.
      href: hasReminderPermission(context, CITYPAK_OVERDUE_PERMISSION) ? CITYPAK_OVERDUE_PATH : row.href,
      waitingHours: waitingHoursSince(new Date(row.dispatchedAt), now),
      orderId: row.orderId,
      invoiceLabel: row.invoiceLabel,
    })),
  );
}

/**
 * Discontinued Items bubbles, from the saved Purchasing Approval status:
 * - discontinued_pending: in both ERPs, only one disabled (Inoka);
 * - discontinued_shopify_draft: approved for Shopify draft, not drafted yet (Nipun). That status
 *   only exists for ERP 1 only / both, so ERP 2 only items never count.
 */
async function fetchDiscontinuedItemReminders(
  category: "discontinued_pending" | "discontinued_shopify_draft",
  now: Date,
): Promise<CappedReminders> {
  const { discontinuedReminderWhere, ITEM_DRAFTING_HREF } = await import(
    "@/lib/discontinued-items/notifications"
  );
  try {
    const { clearTestDataIfLive } = await import("@/lib/discontinued-items/purchasing-approval.server");
    await clearTestDataIfLive();
    const where = discontinuedReminderWhere(category);
    const pending = category === "discontinued_pending";
    const [totalCount, rows] = await Promise.all([
      prisma.discontinuedItem.count({ where }),
      prisma.discontinuedItem.findMany({
        where,
        orderBy: pending ? { updatedAt: "asc" } : { approvedDate: "asc" },
        take: REMINDER_LIMIT_PER_CATEGORY,
        select: {
          sku: true,
          productTitle: true,
          erp1DisabledDate: true,
          erp2DisabledDate: true,
          approvedDate: true,
          updatedAt: true,
          verification: true,
          verifiedAt: true,
        },
      }),
    ]);
    const reminders = rows.map((row) => {
      const since = pending
        ? (row.erp1DisabledDate ?? row.erp2DisabledDate ?? row.updatedAt)
        : (row.approvedDate ?? row.updatedAt);
      const missing = row.erp1DisabledDate ? "ERP 2" : "ERP 1";
      // Marked drafted but the Shopify check found it not Draft: pending work again.
      const mismatch = !pending && row.verification === "FAIL";
      return {
        id: `${category}:${row.sku}`,
        category,
        title: pending
          ? `${row.sku} pending in ${missing}`
          : mismatch
            ? `${row.sku} still active in Shopify (mismatch)`
            : `${row.sku} approved for Shopify draft`,
        body: pending
          ? `${row.productTitle ?? row.sku}: disabled in one ERP, still to disable in ${missing}.`
          : mismatch
            ? `${row.productTitle ?? row.sku} was marked as drafted, but Shopify still shows it as not Draft. Draft it again.`
            : `${row.productTitle ?? row.sku} is approved and not drafted on Shopify yet.`,
        href: `${ITEM_DRAFTING_HREF}?tab=${pending ? "purchasing_approval" : "shopify_draft"}`,
        waitingHours: waitingHoursSince(since, now),
        invoiceLabel: row.sku,
      };
    });
    return { reminders, totalCount };
  } catch (err) {
    console.error(`[reminders] ${category}`, err);
    return { reminders: [], totalCount: 0 };
  }
}

/**
 * Call Follow-up Mails whose latest attempt failed (cleared by a successful cron retry or Resend).
 * Users who can open the logs (settings.manage / logs.call_follow_up_mail) go to the Call Follow-up Mail log tab to Resend;
 * others go to the card on Email Templates.
 */
async function fetchCallFollowUpMailFailedReminders(
  companyId: string,
  context: PermissionContext,
  now: Date,
): Promise<CappedReminders> {
  try {
    const failures = await listUnresolvedCallFollowUpFailures(companyId, now);
    const href =
      context.permissionKeys.includes("settings.manage") ||
      context.permissionKeys.includes("logs.call_follow_up_mail")
      ? "/dashboard/email-logs?tab=call-follow-up"
      : "/dashboard/settings/email-templates";
    const reminders = failures.slice(0, REMINDER_LIMIT_PER_CATEGORY).map((failure) => ({
      id: `call_follow_up_mail_failed:${failure.logId}`,
      category: "call_follow_up_mail_failed" as const,
      title: `Call Follow-up Mail failed: ${failure.merchantName}`,
      body: `${failure.purchaseMonth} mail (sending date ${failure.sendingDate}) was not sent${
        failure.errorSummary ? `: ${failure.errorSummary}` : "."
      } Resend it from Email Logs → Call Follow-up Mail.`,
      href,
      waitingHours: waitingHoursSince(failure.failedAt, now),
      invoiceLabel: failure.merchantName,
    }));
    return { reminders, totalCount: failures.length };
  } catch (err) {
    console.error("[reminders] call_follow_up_mail_failed", err);
    return { reminders: [], totalCount: 0 };
  }
}

export async function fetchTaskReminders(
  companyId: string,
  context: PermissionContext,
  now: Date = new Date(),
): Promise<TaskRemindersResult> {
  // Run sequentially — Neon pooler often has connection_limit=1; parallel queries exhaust the pool.
  const reminders: TaskReminder[] = [];
  const categoryCounts: Partial<Record<TaskReminderCategory, number>> = {};

  if (canSeeTaskReminderCategory(context, "erp_sync_warning") && context.userId) {
    reminders.push(...(await fetchErpSyncWarnings(companyId, context.userId, now)));
  }

  const needsFinanceLocationScope =
    canSeeTaskReminderCategory(context, "finance_approval") ||
    canSeeTaskReminderCategory(context, "invoice_complete");
  const financeLocationIds =
    needsFinanceLocationScope && context.userId
      ? await resolveViewerFinanceLocationIds(context.userId, companyId, context.roleNames)
      : null;

  if (canSeeTaskReminderCategory(context, "finance_approval")) {
    const finance = await fetchFinanceApprovalReminders(companyId, now, financeLocationIds);
    reminders.push(...finance.reminders);
    categoryCounts.finance_approval = finance.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "merchant_payment_approval")) {
    const merchantPayment = await fetchMerchantPaymentApprovalReminders(
      companyId,
      context,
      now,
    );
    reminders.push(...merchantPayment.reminders);
    categoryCounts.merchant_payment_approval = merchantPayment.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "merchant_dispatch_pending")) {
    const merchantDispatch = await fetchMerchantDispatchPendingReminders(
      companyId,
      context,
      now,
    );
    reminders.push(...merchantDispatch.reminders);
    categoryCounts.merchant_dispatch_pending = merchantDispatch.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "add_samples")) {
    const samples = await fetchSampleReminders(companyId, now, context);
    reminders.push(...samples.reminders);
    categoryCounts.add_samples = samples.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "print")) {
    const print = await fetchPrintReminders(companyId, now);
    reminders.push(...print.reminders);
    categoryCounts.print = print.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "ready_dispatch")) {
    const dispatch = await fetchDispatchReminders(companyId, now, false);
    reminders.push(...dispatch.reminders);
    categoryCounts.ready_dispatch = dispatch.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "rearrange_dispatch")) {
    const rearrange = await fetchDispatchReminders(companyId, now, true);
    reminders.push(...rearrange.reminders);
    categoryCounts.rearrange_dispatch = rearrange.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "return_action")) {
    reminders.push(...(await fetchReturnActionReminders(companyId, context, now)));
  }
  if (canSeeTaskReminderCategory(context, "delivery_pending")) {
    const deliveryPending = await fetchDeliveryPendingReminders(companyId, now);
    reminders.push(...deliveryPending.reminders);
    categoryCounts.delivery_pending = deliveryPending.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "invoice_complete")) {
    const invoiceComplete = await fetchInvoiceCompleteReminders(
      companyId,
      now,
      financeLocationIds,
    );
    reminders.push(...invoiceComplete.reminders);
    categoryCounts.invoice_complete = invoiceComplete.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "purchasing_rop_threshold")) {
    const purchasing = await fetchPurchasingRopThresholdReminders(companyId);
    reminders.push(...purchasing.reminders);
    categoryCounts.purchasing_rop_threshold = purchasing.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "shop_to_main")) {
    const shopReturns = await fetchShopToMainReminders(companyId, now);
    reminders.push(...shopReturns.reminders);
    categoryCounts.shop_to_main = shopReturns.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "stock_request_restocked") && context.userId) {
    const restocked = await fetchStockRequestRestockedReminders(companyId, context.userId, now);
    reminders.push(...restocked.reminders);
    categoryCounts.stock_request_restocked = restocked.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "item_creation")) {
    const itemCreation = await fetchItemCreationReminders(companyId, context, now);
    reminders.push(...itemCreation.reminders);
    categoryCounts.item_creation = itemCreation.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "citypak_delivery_failed")) {
    const citypakFailed = await fetchCitypakDeliveryFailedReminders(companyId, context, now);
    reminders.push(...citypakFailed.reminders);
    categoryCounts.citypak_delivery_failed = citypakFailed.totalCount;
  }
  for (const category of ["discontinued_pending", "discontinued_shopify_draft"] as const) {
    if (!canSeeTaskReminderCategory(context, category)) continue;
    const discontinued = await fetchDiscontinuedItemReminders(category, now);
    reminders.push(...discontinued.reminders);
    categoryCounts[category] = discontinued.totalCount;
  }
  if (canSeeTaskReminderCategory(context, "call_follow_up_mail_failed")) {
    const callFollowUp = await fetchCallFollowUpMailFailedReminders(companyId, context, now);
    reminders.push(...callFollowUp.reminders);
    categoryCounts.call_follow_up_mail_failed = callFollowUp.totalCount;
  }

  if (canSeeTaskReminderCategory(context, "grn_storage_cleanup") && context.userId &&
      (context.permissionKeys.some((key) => key.startsWith("purchasing.grn_storage.")) ||
       context.roleNames.includes("admin") || context.roleNames.includes("super_admin"))) {
    const scope = await prisma.userFinanceScope.findMany({
      where: { userId: context.userId, companyId }, select: { locationId: true },
    });
    const folders = await prisma.grnStorageFolder.findMany({ where: {
      type: "PI", status: "ACTIVE", scheduledDeleteAt: { gt: now, lte: new Date(now.getTime() + 7 * 86400000) },
      company: { companyId },
      ...(scope.length && !context.permissionKeys.includes("purchasing.grn_storage.read_all") &&
        !context.permissionKeys.includes("purchasing.grn_storage.manage") ?
        { companyId: { in: scope.map((row) => row.locationId) } } : {}),
    }, select: { id: true, companyId: true, scheduledDeleteAt: true,
      company: { select: { erpnextCompany: true } },
      files: { select: { sizeBytes: true } } }, take: 10000 });
    const batches = new Map<string, { companyId: string; companyName: string; deletion: Date; count: number; files: number; bytes: bigint }>();
    for (const folder of folders) {
      if (!folder.scheduledDeleteAt) continue;
      const key = `${folder.companyId}:${folder.scheduledDeleteAt.toISOString()}`;
      const batch = batches.get(key) ?? { companyId: folder.companyId, companyName: folder.company.erpnextCompany ?? "Company",
        deletion: folder.scheduledDeleteAt, count: 0, files: 0, bytes: BigInt(0) };
      batch.count++;
      batch.files += folder.files.length;
      batch.bytes += folder.files.reduce((sum, file) => sum + file.sizeBytes, BigInt(0));
      batches.set(key, batch);
    }
    const roots = await prisma.grnStorageFolder.findMany({ where: {
      type: "COMPANY", companyId: { in: [...new Set([...batches.values()].map((row) => row.companyId))] },
    }, select: { id: true, companyId: true } });
    const rootIds = new Map(roots.map((root) => [root.companyId, root.id]));
    for (const batch of batches.values()) {
      const deletionMonth = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" }).formatToParts(batch.deletion);
      const year = Number(deletionMonth.find((part) => part.type === "year")?.value);
      const month = Number(deletionMonth.find((part) => part.type === "month")?.value);
      const creationStart = new Date(Date.UTC(year, month - 4, 1));
      const creationEnd = new Date(Date.UTC(year, month - 3, 0));
      const href = new URLSearchParams({ from: creationStart.toISOString().slice(0, 10),
        to: creationEnd.toISOString().slice(0, 10) });
      if (rootIds.get(batch.companyId)) href.set("folderId", rootIds.get(batch.companyId)!);
      reminders.push({ id: `grn-storage-${batch.companyId}-${batch.deletion.toISOString()}`,
        category: "grn_storage_cleanup", title: `GRN Storage cleanup: ${batch.companyName}`,
        body: `${batch.count} PI folders, ${batch.files} files (${Math.round(Number(batch.bytes) / 1048576)} MB) scheduled for deletion on ${batch.deletion.toLocaleDateString("en-GB", { timeZone: "Asia/Colombo" })}. Download required documents.`,
        href: `/dashboard/purchasing/grn-storage?${href}`, invoiceLabel: batch.companyName,
        waitingHours: Math.max(0, (now.getTime() - (batch.deletion.getTime() - 7 * 86400000)) / 3600000),
      });
    }
    categoryCounts.grn_storage_cleanup = batches.size;
  }

  reminders.sort((a, b) => b.waitingHours - a.waitingHours);

  const cappedCountCategories = new Set<TaskReminderCategory>([
    "finance_approval",
    "merchant_payment_approval",
    "merchant_dispatch_pending",
    "add_samples",
    "print",
    "ready_dispatch",
    "rearrange_dispatch",
    "delivery_pending",
    "invoice_complete",
    "stock_request_restocked",
    "shop_to_main",
    "item_creation",
    "citypak_delivery_failed",
    "discontinued_pending",
    "discontinued_shopify_draft",
    "call_follow_up_mail_failed",
  ]);

  for (const reminder of reminders) {
    if (cappedCountCategories.has(reminder.category)) continue;
    categoryCounts[reminder.category] = (categoryCounts[reminder.category] ?? 0) + 1;
  }

  const hideEmptyAdminCategories = context.roleNames.some(
    (role) => role === "admin" || role === "super_admin",
  );
  const visibleCategories = listVisibleTaskReminderCategories(context).filter(
    (category) =>
      !hideEmptyAdminCategories || (categoryCounts[category] ?? 0) > 0,
  );
  const totalCount = Object.values(categoryCounts).reduce((sum, n) => sum + (n ?? 0), 0);

  return {
    reminders,
    totalCount,
    categoryCounts,
    visibleCategories,
  };
}
