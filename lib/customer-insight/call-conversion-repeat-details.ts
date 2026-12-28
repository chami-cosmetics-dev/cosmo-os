/**
 * Call Conversion — Table 3 breakdown: one row per recurring order counted in
 * "Call Conversion - Repeat Orders". Order columns are read the same way as
 * the Orders dump report (app/api/admin/reports/orders/route.ts): invoice no,
 * ERP invoice, source, POS sale, merchant coupon, merchant, company, POS
 * profile / warehouse, grand total.
 */

import {
  bucketForDays,
  CALL_CONVERSION_BUCKETS,
  daysBetweenYmd,
  firstOrderOf,
  recurringOrdersOf,
} from "@/lib/customer-insight/call-conversion-calc";
import {
  CALL_CONVERSION_NOT_ALLOCATED_LABEL,
  loadCallConversion,
  type CallConversionRange,
} from "@/lib/customer-insight/call-conversion";
import { buildCouponToMerchantMap, getMerchantGroupUserMap } from "@/lib/merchant-groups";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { attachSlimOrderRawPayloads } from "@/lib/orders/slim-raw-payload";
import { prisma } from "@/lib/prisma";
import { joinDumpCouponCodes, resolveDumpMerchantName } from "@/lib/reports/order-dump";

const ORDER_CHUNK = 200;

export type RepeatOrderDetailRow = {
  /** Table 3 row: the customer's allocated merchant. */
  allocatedMerchant: string;
  customerName: string;
  phone: string;
  callAt: Date;
  /** "Answered" or "Unanswered": which line of Table 3 the order is counted in. */
  callType: "Answered" | "Unanswered";
  callMerchant: string;
  firstOrderYmd: string;
  firstOrderInvoiceNo: string;
  orderYmd: string;
  daysFromFirstOrder: number;
  bucketLabel: string;
  // Dump columns for the recurring order.
  invoiceNo: string;
  erpInvoiceId: string;
  sourceName: string;
  posSale: "1" | "0";
  merchant: string;
  couponCode: string;
  companyName: string;
  posProfile: string;
  posWarehouse: string;
  grandTotal: number;
};

const SOURCE_LABELS: Record<string, string> = {
  web: "Shopify",
  manual: "Manual",
  erpnext: "ERPNext",
  "erpnext-pos": "ERPNext POS",
};

/** Every recurring order behind Table 3 for the range, grouped by allocated merchant. */
export async function loadRepeatOrderDetails(
  companyId: string,
  range: CallConversionRange
): Promise<RepeatOrderDetailRow[]> {
  const { calls: answeredCalls, unanswered } = await loadCallConversion(companyId, range);
  const kindOf = new Map<string, "Answered" | "Unanswered">();
  for (const c of answeredCalls) kindOf.set(c.callId, "Answered");
  for (const c of unanswered) kindOf.set(c.callId, "Unanswered");
  const calls = [...answeredCalls, ...unanswered];

  const withRepeats = calls.filter((c) => firstOrderOf(c) && recurringOrdersOf(c).length > 0);
  if (withRepeats.length === 0) return [];

  const orderIds = new Set<string>();
  for (const call of withRepeats) {
    orderIds.add(firstOrderOf(call)!.orderId);
    for (const o of recurringOrdersOf(call)) orderIds.add(o.orderId);
  }

  const [orders, contacts, merchantUsers, userToGroup] = await Promise.all([
    loadDumpOrders(companyId, [...orderIds]),
    prisma.contactMaster.findMany({
      where: { companyId, id: { in: [...new Set(withRepeats.map((c) => c.contactId))] } },
      select: { id: true, name: true, phoneNumber: true },
    }),
    prisma.user.findMany({
      where: { companyId, couponCodes: { isEmpty: false } },
      select: { id: true, knownName: true, name: true, email: true, couponCodes: true },
    }),
    getMerchantGroupUserMap(companyId),
  ]);
  const couponToMerchant = buildCouponToMerchantMap(merchantUsers, userToGroup);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  const rows: RepeatOrderDetailRow[] = [];
  for (const call of withRepeats) {
    const first = firstOrderOf(call)!;
    const firstOrder = orderById.get(first.orderId);
    const contact = contactById.get(call.contactId);
    for (const recurring of recurringOrdersOf(call)) {
      const order = orderById.get(recurring.orderId);
      if (!order) continue;
      const days = daysBetweenYmd(first.ymd, recurring.ymd);
      const bucket = bucketForDays(days);

      const merchantCouponCode = getMerchantCouponCode({
        sourceName: order.sourceName,
        discountCodes: order.discountCodes,
        rawPayload: order.rawPayload,
        assignedMerchantCouponCodes: order.assignedMerchant?.couponCodes ?? null,
        joinAllDiscountCodes: true,
      });
      const discountCoupon = getOrderDiscountCouponCode({
        sourceName: order.sourceName,
        discountCodes: order.discountCodes,
        rawPayload: order.rawPayload,
      });
      const assigned = order.assignedMerchant;

      rows.push({
        allocatedMerchant: call.allocatedLabel ?? CALL_CONVERSION_NOT_ALLOCATED_LABEL,
        customerName: contact?.name ?? "",
        phone: contact?.phoneNumber ?? "",
        callAt: call.callAt,
        callType: kindOf.get(call.callId) ?? "Answered",
        callMerchant: call.merchantLabel,
        firstOrderYmd: first.ymd,
        firstOrderInvoiceNo: firstOrder ? invoiceNoOf(firstOrder) : "",
        orderYmd: recurring.ymd,
        daysFromFirstOrder: days,
        bucketLabel: CALL_CONVERSION_BUCKETS.find((b) => b.key === bucket)?.label ?? "",
        invoiceNo: invoiceNoOf(order),
        erpInvoiceId: order.erpnextInvoiceId ?? "",
        sourceName: SOURCE_LABELS[order.sourceName] ?? order.sourceName,
        posSale: order.sourceName === "pos" || order.sourceName === "erpnext-pos" ? "1" : "0",
        merchant: resolveDumpMerchantName({
          merchantCouponCode,
          discountCouponCode: discountCoupon,
          couponToMerchant,
          assignedMerchantId: assigned?.id ?? null,
          assignedMerchantName:
            assigned?.knownName?.trim() || assigned?.name?.trim() || assigned?.email?.trim() || "",
          userToGroup,
        }),
        couponCode: joinDumpCouponCodes(merchantCouponCode, discountCoupon),
        companyName: order.companyLocation.erpnextCompany ?? order.companyLocation.name,
        posProfile: order.posProfile ?? "",
        posWarehouse: order.erpnextWarehouse ?? "",
        grandTotal: Number(order.totalPrice),
      });
    }
  }

  return rows.sort(
    (a, b) =>
      a.allocatedMerchant.localeCompare(b.allocatedMerchant, undefined, { sensitivity: "base" }) ||
      a.customerName.localeCompare(b.customerName, undefined, { sensitivity: "base" }) ||
      a.firstOrderYmd.localeCompare(b.firstOrderYmd) ||
      a.orderYmd.localeCompare(b.orderYmd)
  );
}

type DumpOrder = Awaited<ReturnType<typeof loadDumpOrders>>[number];

/** Same invoice number as the Orders dump. */
function invoiceNoOf(order: Pick<DumpOrder, "name" | "orderNumber" | "shopifyOrderId">): string {
  return order.name ?? order.orderNumber ?? order.shopifyOrderId;
}

async function loadDumpOrders(companyId: string, ids: string[]) {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ORDER_CHUNK) chunks.push(ids.slice(i, i + ORDER_CHUNK));
  // One chunk at a time: rawPayload is large.
  const results = [];
  for (const chunk of chunks) {
    results.push(
      await prisma.order.findMany({
        where: { companyId, id: { in: chunk } },
        select: {
          id: true,
          name: true,
          orderNumber: true,
          shopifyOrderId: true,
          erpnextInvoiceId: true,
          sourceName: true,
          discountCodes: true,
          posProfile: true,
          erpnextWarehouse: true,
          totalPrice: true,
          companyLocation: { select: { name: true, erpnextCompany: true } },
          assignedMerchant: {
            select: { id: true, knownName: true, name: true, email: true, couponCodes: true },
          },
        },
      })
    );
  }
  return attachSlimOrderRawPayloads(results.flat());
}
