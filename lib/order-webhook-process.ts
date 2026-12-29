import { Prisma } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";

import type { ShopifyOrderWebhookPayload } from "@/lib/validation/shopify-order";
import { prisma } from "@/lib/prisma";
import { syncContactMasterFromShopifyOrder } from "@/lib/contact-master-sync";
import { LIMITS } from "@/lib/validation";
import { ensureCustomerAndLink } from "@/lib/order-customers";
import { resolveAssignedMerchant } from "@/lib/order-assignment";
import { applyBirthdayCouponMerchant } from "@/lib/birthday-coupon/attribution";
import { ensureProductItemAndCreateLineItem } from "@/lib/order-line-items";
import { sendOrderSms } from "@/lib/order-sms";
import { resolveCustomerPhone } from "@/lib/order-sms-resolvers";
import { syncOrderToERPNext, cancelErpnextSalesInvoice, isUsableErpSalesInvoiceId, type LocationWithErpInstance } from "@/lib/erpnext-sync";
import { markOrderErpSyncFailed } from "@/lib/failed-erp-sync-auto-retry";
import { isOrderPaymentRequiresApproval, createOrGetOrderPaymentApproval, cancelPendingApprovalsForOrder } from "@/lib/approval-workflow";
import { needsKokoLinkTimeConfirm } from "@/lib/koko-order";
import { isShopifyOrderBeforeImportCutoff } from "@/lib/order-import-cutoff";
import { resolveShopifyShippingLineTotal } from "@/lib/order-shipping-display";
import { orderHasFreeShippingCoupon } from "@/lib/shopify-discount-codes";
import { shouldSkipShopifyOrderErpSync } from "@/lib/erp-shopify-sync-eligibility";
import { shouldSkipShopifyOrderWebhookForMissingOrder } from "@/lib/shopify-order-webhook-topic";
import { normalizeOrderCustomerPhone } from "@/lib/phone-lookup";
import { storedDistrictFromAddress } from "@/lib/address-district";
import {
  isShopifyOrderFullyRefunded,
  resolveShopifyWebhookFinancialStatus,
  shouldVoidShopifyOrder,
} from "@/lib/shopify-order-financial-status";

function parseDecimal(value: string | null | undefined): Decimal | null {
  if (value == null || value === "") return null;
  const num = parseFloat(value);
  return Number.isNaN(num) ? null : new Decimal(value);
}

function normalizePaymentGateways(raw: string[] | undefined): {
  names: string[];
  primary: string | null;
} {
  const maxLen = LIMITS.paymentGatewayName.max;
  const maxItems = 20;
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of raw ?? []) {
    if (typeof item !== "string") continue;
    const s = item.trim().slice(0, maxLen);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    names.push(s);
    if (names.length >= maxItems) break;
  }
  return { names, primary: names[0] ?? null };
}

function getShopifyOrderCreatedAt(order: ShopifyOrderWebhookPayload) {
  const parsed = order.created_at ? new Date(order.created_at) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date();
}

function parseShopifyCancelledAt(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function processOrderWebhook(
  data: ShopifyOrderWebhookPayload,
  location: LocationWithErpInstance,
  rawPayload: unknown,
  shopifyTopic?: string | null
): Promise<void> {
  if (isShopifyOrderBeforeImportCutoff(data.created_at)) {
    console.warn("[Order webhook] Skipping processOrderWebhook for pre-cutoff order", {
      shopifyOrderId: String(data.id),
      shopifyCreatedAt: data.created_at,
    });
    return;
  }

  const existingOrder = await prisma.order.findUnique({
    where: { shopifyOrderId: String(data.id) },
    select: {
      id: true,
      invoiceCompleteAt: true,
      companyLocationId: true,
      erpnextInvoiceId: true,
      financialStatus: true,
      cancelledAt: true,
      cancelReason: true,
    },
  });

  if (shouldSkipShopifyOrderWebhookForMissingOrder(shopifyTopic, !!existingOrder)) {
    console.warn("[Order webhook] Skipping update webhook for order not in Vault OS", {
      shopifyOrderId: String(data.id),
      shopifyTopic: shopifyTopic ?? null,
    });
    return;
  }

  let effectiveLocation: LocationWithErpInstance = location;
  if (existingOrder && existingOrder.companyLocationId !== location.id) {
    const persistedLocation = await prisma.companyLocation.findUnique({
      where: { id: existingOrder.companyLocationId },
      include: { erpnextInstance: true },
    });
    if (persistedLocation) {
      effectiveLocation = persistedLocation;
      console.warn("[Order webhook] Preserving original order location", {
        shopifyOrderId: String(data.id),
        incomingLocationId: location.id,
        preservedLocationId: persistedLocation.id,
        incomingShopifyLocationId: location.shopifyLocationId,
        preservedShopifyLocationId: persistedLocation.shopifyLocationId,
      });
    }
  }

  const companyId = effectiveLocation.companyId;
  const isNewOrder = !existingOrder;

  const customerId = await ensureCustomerAndLink(data, companyId, isNewOrder);
  const birthdayCoupon = await applyBirthdayCouponMerchant(companyId, data.discount_codes);
  const discountCodes = birthdayCoupon?.discountCodes ?? data.discount_codes;
  const assignedMerchantId =
    birthdayCoupon?.merchantId ??
    (await resolveAssignedMerchant({ ...data, discount_codes: discountCodes }, effectiveLocation));

  const sourceName = (data.source_name ?? "web").trim().slice(0, 20) || "web";
  const totalPrice = parseDecimal(data.total_price) ?? new Decimal(0);
  const subtotalPrice = parseDecimal(
    data.subtotal_price ?? data.current_subtotal_price
  );
  const totalDiscounts = parseDecimal(
    data.total_discounts ?? data.current_total_discounts
  );
  const totalTax = parseDecimal(data.total_tax ?? data.current_total_tax);
  const orderCreatedAt = getShopifyOrderCreatedAt(data);

  let totalShipping: Decimal | null = null;
  if (data.shipping_lines && data.shipping_lines.length > 0 && !orderHasFreeShippingCoupon(data.discount_codes)) {
    const sum = resolveShopifyShippingLineTotal(data.shipping_lines);
    if (sum > 0) totalShipping = new Decimal(sum.toFixed(2));
  }

  const customerEmail =
    data.contact_email ?? data.email ?? data.customer?.email ?? null;
  const customerPhone =
    data.phone ??
    data.billing_address?.phone ??
    data.shipping_address?.phone ??
    data.customer?.phone ??
    null;
  const paymentGateways = normalizePaymentGateways(data.payment_gateway_names);
  const cancelledAtFromShopify = parseShopifyCancelledAt(data.cancelled_at);
  const shouldVoidFromShopify = shouldVoidShopifyOrder({
    financialStatus: data.financial_status,
    cancelledAt: data.cancelled_at,
    totalPriceIsNegative: totalPrice.lessThan(0),
  });
  const isFullyRefundedFromShopify = isShopifyOrderFullyRefunded(data.financial_status);
  const shopifyCancelReason =
    typeof data.cancel_reason === "string" && data.cancel_reason.trim()
      ? data.cancel_reason.trim().slice(0, 500)
      : isFullyRefundedFromShopify
        ? "Refunded in Shopify"
        : null;

  const orderData = {
    companyId,
    companyLocationId: effectiveLocation.id,
    assignedMerchantId,
    customerId,
    shopifyOrderId: String(data.id),
    sourceName,
    shopifyUserId: data.user_id != null ? String(data.user_id) : null,
    orderNumber: data.order_number != null ? String(data.order_number) : null,
    name: data.name?.slice(0, 100) ?? null,
    totalPrice,
    subtotalPrice,
    totalDiscounts,
    totalTax,
    totalShipping,
    currency: data.currency?.slice(0, 10) ?? null,
    financialStatus: resolveShopifyWebhookFinancialStatus({
      existingStatus: existingOrder?.financialStatus,
      incomingStatus: data.financial_status,
      invoiceCompleteAt: existingOrder?.invoiceCompleteAt,
      shouldVoid: shouldVoidFromShopify,
    }),
    fulfillmentStatus: data.fulfillment_status?.slice(0, 50) ?? null,
    paymentGatewayNames: paymentGateways.names,
    paymentGatewayPrimary: paymentGateways.primary,
    createdAt: orderCreatedAt,
    customerEmail: customerEmail?.slice(0, LIMITS.email.max) ?? null,
    customerPhone: normalizeOrderCustomerPhone(customerPhone),
    district: storedDistrictFromAddress(data.shipping_address),
    shippingAddress: data.shipping_address
      ? (data.shipping_address as Prisma.InputJsonValue)
      : Prisma.JsonNull,
    billingAddress: data.billing_address
      ? (data.billing_address as Prisma.InputJsonValue)
      : Prisma.JsonNull,
    discountCodes:
      discountCodes && discountCodes.length > 0
        ? (discountCodes as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    discountApplications:
      data.discount_applications && data.discount_applications.length > 0
        ? (data.discount_applications as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    shippingLines:
      data.shipping_lines && data.shipping_lines.length > 0
        ? (data.shipping_lines as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    rawPayload: rawPayload as Prisma.InputJsonValue,
    ...(shouldVoidFromShopify
      ? {
          cancelledAt:
            existingOrder?.cancelledAt ?? cancelledAtFromShopify ?? new Date(),
          cancelReason:
            existingOrder?.cancelReason ?? shopifyCancelReason ?? "Cancelled in Shopify",
        }
      : {}),
  };

  const requiresApproval = isOrderPaymentRequiresApproval({
    paymentGatewayPrimary: paymentGateways.primary,
    paymentGatewayNames: paymentGateways.names,
  });

  // Don't let Shopify webhooks un-cancel an order we've already voided.
  // When we cancel via the API we set financialStatus="voided"; Shopify may then
  // fire an orders/updated webhook still carrying financial_status="paid", which
  // would silently overwrite our voided status and make the order reappear.
  const isAlreadyVoided = existingOrder?.financialStatus?.toLowerCase() === "voided";
  const order = await prisma.order.upsert({
    where: { shopifyOrderId: String(data.id) },
    create: orderData,
    update: isAlreadyVoided
      ? {
          ...orderData,
          financialStatus: "voided",
          cancelledAt: existingOrder?.cancelledAt ?? orderData.cancelledAt ?? new Date(),
          cancelReason: existingOrder?.cancelReason ?? orderData.cancelReason ?? null,
        }
      : orderData,
  });
  if (isNewOrder && requiresApproval && !isAlreadyVoided) {
    // Shopify KOKO: defer finance approval until merchant confirms portal link generated time.
    const deferKokoApproval = needsKokoLinkTimeConfirm({
      sourceName: order.sourceName,
      paymentGatewayPrimary: paymentGateways.primary,
      paymentGatewayNames: paymentGateways.names,
      kokoLinkTimeConfirmedAt: null,
      financialStatus: order.financialStatus,
      createdAt: order.createdAt,
    });
    if (!deferKokoApproval) {
      // Create the pending approval first so fulfillment stays gated while the unpaid SI is created.
      try {
        await createOrGetOrderPaymentApproval({
          companyId,
          orderId: order.id,
          requestedById: null,
          invoiceLabel: order.name ?? order.orderNumber ?? order.shopifyOrderId,
          paymentType: paymentGateways.primary ?? paymentGateways.names[0] ?? "bank/koko",
          amount: totalPrice.toString(),
          companyLocationId: effectiveLocation.id,
        });
      } catch (err) {
        console.error("[Finance approval] webhook trigger failed:", err);
      }
    }
  }

  const assignedMerchant = assignedMerchantId
    ? await prisma.user.findUnique({
        where: { id: assignedMerchantId },
        select: { name: true, email: true },
      })
    : null;

  await syncContactMasterFromShopifyOrder({
    companyId,
    shopifyOrderId: String(data.id),
    orderNumber: data.order_number != null ? String(data.order_number) : data.name?.slice(0, 100) ?? null,
    orderCreatedAt,
    order: data,
    recentMerchant: assignedMerchant?.name ?? assignedMerchant?.email ?? null,
  });

  const incomingLineItemIds = Array.from(
    new Set(data.line_items.map((lineItem) => String(lineItem.id)))
  );
  for (const lineItem of data.line_items) {
    await ensureProductItemAndCreateLineItem(order, lineItem, effectiveLocation);
  }
  await prisma.orderLineItem.deleteMany({
    where: {
      orderId: order.id,
      ...(incomingLineItemIds.length > 0
        ? { shopifyLineItemId: { notIn: incomingLineItemIds } }
        : {}),
    },
  });

  if (isNewOrder) {
    const addr = data.shipping_address as { name?: string; first_name?: string; last_name?: string } | undefined;
    const parts = [addr?.first_name, addr?.last_name].filter(Boolean).join(" ").trim();
    const customerName = (addr?.name ?? parts) || undefined;
    sendOrderSms(companyId, order.id, "order_received", {
      orderNumber: order.orderNumber ?? order.name ?? order.shopifyOrderId,
      orderName: order.name ?? undefined,
      customerName: customerName || undefined,
      customerPhone: resolveCustomerPhone(order) ?? customerPhone ?? undefined,
      locationName: effectiveLocation.name,
    }).catch((err) => console.error("[Order SMS] order_received failed:", err));
  }

  const isVoided = order.financialStatus?.toLowerCase() === "voided";

  if (isVoided) {
    await cancelPendingApprovalsForOrder(order.id);
  }

  // Finance-approval (KOKO/bank) orders now create an unpaid SI at arrival (same path as COD).
  // Fulfillment remains gated by the pending ORDER_PAYMENT_APPROVAL, not by SI absence.
  if (!isVoided && (isNewOrder || !existingOrder?.erpnextInvoiceId)) {
    const skipErpSync = shouldSkipShopifyOrderErpSync(order.createdAt, effectiveLocation);
    if (!skipErpSync) {
      // Atomically claim the sync slot to prevent duplicate SI on concurrent webhooks
      const leaseUntil = new Date(Date.now() + 2 * 60_000);
      const claimed = await prisma.order.updateMany({
        where: { id: order.id, erpnextInvoiceId: null },
        data: {
          erpnextInvoiceId: "pending",
          erpnextSyncStartedAt: new Date(),
          erpnextSyncRetryLeaseExpiresAt: leaseUntil,
        },
      });
      if (claimed.count > 0) {
        try {
          await syncOrderToERPNext(order, effectiveLocation, data);
        } catch (err) {
          console.error("[ERPNext] sync failed:", err);
          const errMsg = err instanceof Error ? err.message : String(err);
          await prisma.order.update({
            where: { id: order.id },
            data: { erpnextInvoiceId: null, erpnextSyncRetryLeaseExpiresAt: null },
          });
          await markOrderErpSyncFailed(order.id, errMsg);
        }
      }
    }
  }

  if (shouldVoidFromShopify) {
    try {
      await cancelErpnextSalesInvoice(
        order.name ?? order.shopifyOrderId,
        effectiveLocation,
        {
          directInvoiceName: isUsableErpSalesInvoiceId(order.erpnextInvoiceId)
            ? order.erpnextInvoiceId ?? undefined
            : undefined,
        },
      );
    } catch (err) {
      console.error("[ERPNext] cancel sales invoice failed:", err);
    }
  }

  // Vault abandoned-checkout recovery: close matching checkout when order is created/updated.
  try {
    const { markAbandonedCheckoutRecoveredFromOrder } = await import(
      "@/lib/shopify-abandoned-checkout-webhook"
    );
    await markAbandonedCheckoutRecoveredFromOrder({
      companyId,
      checkoutId: data.checkout_id,
      checkoutToken: data.checkout_token,
      customerEmail: data.email ?? data.contact_email ?? data.customer?.email ?? null,
    });
  } catch (err) {
    console.error("[Abandoned checkout] recovery from order webhook failed:", err);
  }
}
