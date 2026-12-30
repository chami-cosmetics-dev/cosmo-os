import { Decimal } from "@prisma/client/runtime/library";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import type { ErpnextSalesInvoiceWebhookPayload } from "@/lib/validation/erpnext-sales-invoice";
import {
  isOrderPaymentRequiresApproval,
  createOrGetOrderPaymentApproval,
  cancelPendingApprovalsForOrder,
  ERP_RESOLVED_APPROVAL_CANCEL_OPTIONS,
  ORDER_PAYMENT_APPROVAL,
} from "@/lib/approval-workflow";
import { needsKokoLinkTimeConfirm } from "@/lib/koko-order";
import { resolveErpWebhookCustomerName } from "@/lib/erpnext-customer-display-name";
import { findBarcodeForSku } from "@/lib/product-item-barcode.server";
import { erpInvoiceReferenceLookupValues } from "@/lib/erp-invoice-reference";
import { shouldVoidOrderForCancelledSalesInvoice } from "@/lib/erp-duplicate-sales-invoice";
import {
  ERP_CANCEL_REASON_CANCEL,
  ERP_CANCEL_REASON_CREDIT_NOTE,
  erpDrivenCancelFields,
  handleErpSalesInvoiceCreditNoteEvent,
  isErpReturnSalesInvoice,
  isErpSalesInvoiceCreditNoted,
  orderMatchesErpPoNo,
} from "@/lib/erp-credit-note-order-sync";
import { buildErpOrderShippingFields } from "@/lib/order-shipping-display";
import { buildErpOrderDiscountCodes } from "@/lib/order-discount-coupon";
import {
  isDmOnlyMerchantTracking,
  parseOrderCouponList,
} from "@/lib/merchant-dm-sales";
import { orderStageUpdate } from "@/lib/order-stage-timing";
import { isLegacyAccSinvRef } from "@/lib/legacy-acc-sinv";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { syncContactMasterSafely } from "@/lib/contact-master-sync";
import { erpSlotSourceFromLabel } from "@/lib/erpnext-contact-sync";
import { normalizeMerCodeKey } from "@/lib/merchant-allocation";
import { orderUsesWholesaleCoupon } from "@/lib/contacts/wholesale-order-allocation";
import { isWholesaleTrackingCode } from "@/lib/merchant-wholesale";
import { parseErpShippingAddress, storedDistrictFromAddress } from "@/lib/address-district";
import { linkedVaultOrderSubmittedInvoicePatch } from "@/lib/erp-fulfillment-block";
import {
  linkedVaultOrderErpPaymentStatusPatch,
  resolveErpSalesInvoiceFinancialStatus,
} from "@/lib/erp-sales-invoice-financial-status";

export type ErpSalesInvoiceIngestCreds = {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  label: string | null;
};

export type ErpSalesInvoiceIngestResult =
  | { ok: true; skipped: true; reason?: string }
  | { ok: true; returned: true; orderId?: string | null }
  | { ok: true; voided: true; orderId: string }
  | { ok: true; orderId: string; orderName: string | null; financialStatus: string }
  | { ok: false; status: number; error: string };

/** Vault order linked to this ERP SI via po_no or erpnextInvoiceId (Shopify/web/manual — not erpnext-native rows). */
async function findLinkedVaultOrderForErpInvoice(data: {
  name: string;
  po_no?: string | null;
}) {
  const poNo = data.po_no?.trim();
  const invoiceRef = data.name.trim();
  const invoiceRefs = erpInvoiceReferenceLookupValues(invoiceRef);

  return prisma.order.findFirst({
    where: {
      OR: [
        ...orderMatchesErpPoNo(poNo),
        { erpnextInvoiceId: invoiceRef },
        ...invoiceRefs.map((ref) => ({ erpnextInvoiceId: ref })),
      ],
      sourceName: { notIn: ["erpnext", "erpnext-pos"] },
    },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      companyId: true,
      financialStatus: true,
      cancelledAt: true,
      cancelReason: true,
      erpnextInvoiceId: true,
      assignedMerchant: { select: { name: true } },
      sourceName: true,
      discountCodes: true,
      rawPayload: true,
    },
  });
}

// Fetches pos_profile and first-item warehouse from the Sales Invoice via ERPNext API.
// Used as a fallback when the webhook payload doesn't include these fields (e.g. Cosmetics.lk
// sends set_warehouse="None" and omits pos_profile from the webhook body).
async function fetchPosDetailsFromSalesInvoice(
  invoiceName: string,
  baseUrl: string,
  apiKey: string,
  apiSecret: string,
): Promise<{ posProfile: string | null; warehouse: string | null }> {
  if (!baseUrl || !apiKey || !apiSecret) return { posProfile: null, warehouse: null };
  try {
    const fields = encodeURIComponent(JSON.stringify(["pos_profile", "items.warehouse"]));
    const res = await fetch(
      `${baseUrl}/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}?fields=${fields}`,
      { headers: { Authorization: `token ${apiKey}:${apiSecret}` } },
    );
    if (!res.ok) return { posProfile: null, warehouse: null };
    const json = (await res.json()) as {
      data: { pos_profile?: string; items?: { warehouse?: string }[] };
    };
    const posProfile = json.data?.pos_profile?.trim() || null;
    const warehouse = json.data?.items?.[0]?.warehouse?.trim() || null;
    return { posProfile, warehouse };
  } catch {
    return { posProfile: null, warehouse: null };
  }
}

type ErpAddressDoc = {
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  pincode?: string | null;
  country?: string | null;
  phone?: string | null;
};

async function fetchErpAddressDoc(
  addressName: string | null | undefined,
  creds: ErpSalesInvoiceIngestCreds,
): Promise<ErpAddressDoc | null> {
  const name = addressName?.trim();
  if (!name) return null;

  const fields = encodeURIComponent(
    JSON.stringify(["address_line1", "address_line2", "city", "pincode", "country", "phone"]),
  );

  try {
    const res = await fetch(
      `${creds.baseUrl}/api/resource/Address/${encodeURIComponent(name)}?fields=${fields}`,
      {
        headers: {
          Authorization: `token ${creds.apiKey}:${creds.apiSecret}`,
        },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: ErpAddressDoc };
    return json.data ?? null;
  } catch {
    return null;
  }
}

function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.toLowerCase() !== "none" ? trimmed : null;
}

function erpAddressDocToShippingAddress(
  address: ErpAddressDoc,
  customerName: string,
  fallbackPhone: string | null,
  fallbackAddress?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const fallbackText = (field: string) => {
    const value = fallbackAddress?.[field];
    return typeof value === "string" ? textOrNull(value) : null;
  };

  const address1 = textOrNull(address.address_line1) ?? fallbackText("address1");
  const address2 = textOrNull(address.address_line2) ?? fallbackText("address2");
  const city = textOrNull(address.city) ?? fallbackText("city");
  const zip = textOrNull(address.pincode) ?? fallbackText("zip");
  const country = textOrNull(address.country) ?? fallbackText("country");
  const phone = textOrNull(address.phone) ?? fallbackPhone ?? fallbackText("phone");

  if (!address1 && !address2 && !city && !zip && !country && !phone) return null;

  return {
    name: customerName,
    address1,
    address2,
    city,
    zip,
    country,
    ...(phone ? { phone } : {}),
  };
}

type InvoicePaymentSnapshot = {
  status: string | null;
  outstandingAmount: number | null;
  paidAmount: number | null;
  grandTotal: number | null;
};

async function fetchInvoicePaymentSnapshot(
  invoiceName: string,
  baseUrl: string,
  apiKey: string,
  apiSecret: string,
): Promise<InvoicePaymentSnapshot | null> {
  if (!baseUrl || !apiKey || !apiSecret) return null;
  try {
    const fields = encodeURIComponent(
      JSON.stringify(["status", "outstanding_amount", "paid_amount", "grand_total"]),
    );
    const res = await fetch(
      `${baseUrl}/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}?fields=${fields}`,
      { headers: { Authorization: `token ${apiKey}:${apiSecret}` } },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        status?: string | null;
        outstanding_amount?: number | null;
        paid_amount?: number | null;
        grand_total?: number | null;
      };
    };
    const row = json.data;
    if (!row) return null;
    return {
      status: typeof row.status === "string" ? row.status : null,
      outstandingAmount:
        typeof row.outstanding_amount === "number" ? row.outstanding_amount : null,
      paidAmount: typeof row.paid_amount === "number" ? row.paid_amount : null,
      grandTotal: typeof row.grand_total === "number" ? row.grand_total : null,
    };
  } catch {
    return null;
  }
}

function parseOccurredAt(postingDate: string | null | undefined): Date {
  const raw = postingDate?.trim();
  if (!raw) return new Date();
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function syncContactFromErpInvoice(input: {
  companyId: string;
  invoiceName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  customerName: string | null;
  postingDate: string | null | undefined;
  instanceLabel: string | null;
  recentMerchant?: string | null;
  assignedMerchantMer?: string | null;
  wholesaleOrder?: boolean;
}) {
  if (!input.customerEmail && !input.customerPhone) return;
  try {
    const result = await syncContactMasterSafely({
      companyId: input.companyId,
      sourceLabel: input.instanceLabel?.trim() || "ERPNext sales invoice",
      sourceType: "erpnext_si",
      source: erpSlotSourceFromLabel(input.instanceLabel),
      sourceId: input.invoiceName,
      orderNumber: input.invoiceName,
      occurredAt: parseOccurredAt(input.postingDate),
      email: input.customerEmail,
      phoneNumber: input.customerPhone,
      name: input.customerName,
      recentMerchant: input.recentMerchant ?? null,
      assignedMerchantMer: input.assignedMerchantMer,
      wholesaleOrder: input.wholesaleOrder,
      auditBehavior: "summary_only",
    });
    console.log(
      `[ERPNext webhook] Contact sync for ${input.invoiceName}: ${result.status}` +
        ("contactId" in result ? ` (${result.contactId})` : ""),
    );
  } catch (error) {
    console.error(`[ERPNext webhook] Contact sync failed for ${input.invoiceName}:`, error);
  }
}

export async function ingestParsedErpSalesInvoice(input: {
  data: ErpnextSalesInvoiceWebhookPayload;
  rawPayload: unknown;
  instanceCreds: ErpSalesInvoiceIngestCreds;
}): Promise<ErpSalesInvoiceIngestResult> {
  const { data, rawPayload, instanceCreds } = input;

  // Only process submitted (1) or cancelled (2) — ignore drafts
  if (!data.docstatus || data.docstatus === 0) {
    return { ok: true, skipped: true, reason: "draft" };
  }

  const erpInvoiceId = `erp-${data.name}`;

  // Credit notes (return invoices) reverse a Sales Invoice. When ERP issues a credit note
  // against an existing invoice, void the original order and move it to "returned".
  const creditNoteResult = await handleErpSalesInvoiceCreditNoteEvent(data);
  if (creditNoteResult.handled) {
    console.log(
      `[ERPNext webhook] Credit note event for ${data.name} — marked order as returned`,
      { orderId: creditNoteResult.orderId },
    );
    return {
      ok: true,
      returned: true,
      orderId: creditNoteResult.orderId,
    };
  }

  if (
    data.is_return === 1 ||
    (data.grand_total != null && data.grand_total < 0) ||
    data.return_against?.trim()
  ) {
    // Return SI without a matching Vault order — void a stray credit-note row if present.
    const existing = await prisma.order.findUnique({
      where: { shopifyOrderId: erpInvoiceId },
      select: { id: true, cancelledAt: true, cancelReason: true },
    });
    if (existing) {
      await prisma.order.update({
        where: { id: existing.id },
        data: {
          financialStatus: "voided",
          ...erpDrivenCancelFields({
            cancelledAt: existing.cancelledAt,
            cancelReason: existing.cancelReason,
            reason: ERP_CANCEL_REASON_CREDIT_NOTE,
          }),
        },
      });
      await cancelPendingApprovalsForOrder(existing.id, ERP_RESOLVED_APPROVAL_CANCEL_OPTIONS);
      console.log(
        `[ERPNext webhook] Credit note ${data.name} — voided existing order ${existing.id}`,
      );
    } else {
      console.log(
        `[ERPNext webhook] Credit note ${data.name} — skipped (no matching order)`,
      );
    }
    return { ok: true, skipped: true, reason: "credit_note" };
  }

  const isPOS =
    data.is_pos === 1 ||
    (!!data.posa_pos_opening_shift && data.posa_pos_opening_shift !== "None");
  const livePayment = await fetchInvoicePaymentSnapshot(
    data.name,
    instanceCreds.baseUrl,
    instanceCreds.apiKey,
    instanceCreds.apiSecret,
  );
  const financialStatus = resolveErpSalesInvoiceFinancialStatus({
    docstatus: data.docstatus,
    isPos: isPOS,
    status: livePayment?.status ?? data.status,
    outstandingAmount: livePayment?.outstandingAmount ?? data.outstanding_amount,
    grandTotal: livePayment?.grandTotal ?? data.grand_total,
    paidAmount: livePayment?.paidAmount ?? data.paid_amount,
    payments: data.payments,
  });

  // Shopify/web orders already live in Vault — skip ERP-native upsert, but honour cancellations.
  const linkedVaultOrder = await findLinkedVaultOrderForErpInvoice(data);
  if (linkedVaultOrder) {
    if (data.docstatus === 2) {
      if (
        !shouldVoidOrderForCancelledSalesInvoice({
          cancelledInvoiceName: data.name,
          linkedInvoiceId: linkedVaultOrder.erpnextInvoiceId,
        })
      ) {
        console.log(
          `[ERPNext webhook] Cancelled duplicate invoice ${data.name} — order ${linkedVaultOrder.name ?? linkedVaultOrder.orderNumber ?? linkedVaultOrder.id} stays on ${linkedVaultOrder.erpnextInvoiceId}`,
        );
        return { ok: true, skipped: true, reason: "duplicate_invoice_cancel" };
      }

      await prisma.order.update({
        where: { id: linkedVaultOrder.id },
        data: {
          financialStatus: "voided",
          ...erpDrivenCancelFields({
            cancelledAt: linkedVaultOrder.cancelledAt,
            cancelReason: linkedVaultOrder.cancelReason,
            reason: ERP_CANCEL_REASON_CANCEL,
          }),
        },
      });
      await cancelPendingApprovalsForOrder(
        linkedVaultOrder.id,
        ERP_RESOLVED_APPROVAL_CANCEL_OPTIONS,
      );
      console.log(
        `[ERPNext webhook] Cancelled invoice ${data.name} — voided Vault order ${linkedVaultOrder.name ?? linkedVaultOrder.orderNumber ?? linkedVaultOrder.id}`,
      );
      return {
        ok: true,
        voided: true,
        orderId: linkedVaultOrder.id,
      };
    }

    const linkedEmail =
      typeof data.contact_email === "string" &&
      data.contact_email.trim() &&
      data.contact_email.trim().toLowerCase() !== "none"
        ? data.contact_email.trim()
        : null;
    const linkedPhone =
      typeof data.contact_mobile === "string" &&
      data.contact_mobile.trim() &&
      data.contact_mobile.trim().toLowerCase() !== "none"
        ? data.contact_mobile.trim()
        : null;

    await prisma.order.update({
      where: { id: linkedVaultOrder.id },
      data: {
        ...linkedVaultOrderSubmittedInvoicePatch({
          invoiceName: data.name,
          customer: data.customer,
        }),
        ...linkedVaultOrderErpPaymentStatusPatch({
          currentStatus: linkedVaultOrder.financialStatus,
          erpFinancialStatus: financialStatus,
        }),
      },
    });

    if (linkedEmail || linkedPhone) {
      const linkedNameResolution = await resolveErpWebhookCustomerName(data, {
        baseUrl: instanceCreds.baseUrl,
        apiKey: instanceCreds.apiKey,
        apiSecret: instanceCreds.apiSecret,
      });

      const merCouponCode =
        data.custom_merchant_coupon_code?.trim() ||
        data.merchant_coupon_code?.trim() ||
        null;
      const assignedMerchantMer = merCouponCode
        ? normalizeMerCodeKey(merCouponCode)
        : null;
      const wholesaleOrder =
        isWholesaleTrackingCode(merCouponCode) ||
        orderUsesWholesaleCoupon({
          sourceName: linkedVaultOrder.sourceName,
          discountCodes: linkedVaultOrder.discountCodes,
          rawPayload: linkedVaultOrder.rawPayload,
          merchantCouponCode: merCouponCode,
        });
      await syncContactFromErpInvoice({
        companyId: linkedVaultOrder.companyId,
        invoiceName: data.name,
        customerEmail: linkedEmail,
        customerPhone: linkedPhone,
        customerName: linkedNameResolution.name,
        postingDate: data.posting_date,
        instanceLabel: instanceCreds.label,
        recentMerchant: linkedVaultOrder.assignedMerchant?.name ?? null,
        assignedMerchantMer: wholesaleOrder ? null : assignedMerchantMer,
        wholesaleOrder,
      });
    }

    console.log(
      `[ERPNext webhook] Invoice ${data.name} matches Vault order (po_no=${data.po_no ?? "—"}) — skipping ERP upsert`,
    );
    return { ok: true, skipped: true, reason: "linked_vault_order" };
  }

  if (isVaultOsDeployment() && isLegacyAccSinvRef(data.name)) {
    console.log(
      `[ERPNext webhook] Skipping legacy ACC-SINV invoice ${data.name}`,
    );
    return {
      ok: true,
      skipped: true,
      reason: "legacy_acc_sinv",
    };
  }

  // Find location — match by warehouse field, then warehouse list, then company fallback
  const locationSelect = {
    id: true,
    name: true,
    companyId: true,
    defaultMerchantUserId: true,
    shadowParentLocationId: true,
    shopifyLocationId: true,
  } as const;
  const location = await (async () => {
    if (data.set_warehouse) {
      // 1. Primary field match (single-warehouse locations)
      const byField = await prisma.companyLocation.findFirst({
        where: { erpnextWarehouse: data.set_warehouse, erpnextCompany: data.company },
        select: locationSelect,
      });
      if (byField) return byField;
      // 2. Warehouse list match (multi-warehouse locations)
      const byList = await prisma.companyLocation.findFirst({
        where: {
          erpnextCompany: data.company,
          erpWarehouses: { some: { warehouse: data.set_warehouse } },
        },
        select: locationSelect,
      });
      if (byList) return byList;
    }
    // 3. Company-only fallback
    return prisma.companyLocation.findFirst({
      where: { erpnextCompany: data.company },
      select: locationSelect,
    });
  })();
  if (!location) {
    console.error(
      `[ERPNext webhook] No location found for company="${data.company}" warehouse="${data.set_warehouse ?? ""}"`,
    );
    return {
      ok: false,
      status: 422,
      error: `No vault os location mapped to ERPNext company "${data.company}"`,
    };
  }

  const grandTotal = new Decimal(data.grand_total ?? 0);
  const isReturnCreditNote = isErpReturnSalesInvoice(
    data.is_return,
    data.grand_total ?? null,
    data.return_against,
  );
  const nullIfNone = (v: string | null | undefined) => {
    const s = v?.trim();
    return !s || s.toLowerCase() === "none" ? null : s;
  };
  const customerEmail = nullIfNone(data.contact_email);
  const customerPhone = nullIfNone(data.contact_mobile);
  const erpnextCustomerId = data.customer?.trim() || null;

  // Prefer ERPNext's display name (customer_name); fall back to the customer ID
  // (which is often just a phone number when customers are keyed by mobile).
  const customerNameResolution = await resolveErpWebhookCustomerName(data, {
    baseUrl: instanceCreds.baseUrl,
    apiKey: instanceCreds.apiKey,
    apiSecret: instanceCreds.apiSecret,
  });
  const erpCustomerName = customerNameResolution.name;
  console.log(
    `[ERPNext webhook] customer_name in payload: ${customerNameResolution.webhookCustomerName ?? "(missing)"}; ` +
      `resolved display name: ${erpCustomerName} (source: ${customerNameResolution.source})`,
  );

  const structuredAddress =
    (await fetchErpAddressDoc(data.shipping_address_name, instanceCreds)) ??
    (await fetchErpAddressDoc(data.customer_address, instanceCreds));
  const parsedAddress = parseErpShippingAddress(
    nullIfNone(data.shipping_address) ?? nullIfNone(data.address_display),
    erpCustomerName,
    customerPhone,
  );
  const shippingAddressObj =
    (structuredAddress
      ? erpAddressDocToShippingAddress(structuredAddress, erpCustomerName, customerPhone, parsedAddress)
      : null) ??
    parsedAddress;
  const district = storedDistrictFromAddress(shippingAddressObj);

  // Read merchant coupon code directly from ERP invoice — stored as-is for display
  const merCouponCode =
    data.custom_merchant_coupon_code?.trim() ||
    data.merchant_coupon_code?.trim() ||
    null;
  const erpDiscountCodes = buildErpOrderDiscountCodes({
    coupon_code: data.coupon_code,
    custom_coupon_code: data.custom_coupon_code,
    custom_merchant_coupon_code: data.custom_merchant_coupon_code,
    merchant_coupon_code: data.merchant_coupon_code,
  });
  const ingestCouponCodes = [
    ...parseOrderCouponList(merCouponCode),
    ...(erpDiscountCodes ?? []).flatMap((row) => parseOrderCouponList(row.code)),
  ];
  const leaveDmUnassigned = isDmOnlyMerchantTracking(ingestCouponCodes);

  // Try to match the owner (cashier for POS, merchant for non-POS) to a vault os user
  // Fall back to location default merchant.
  // DM_General / MER115 stay unassigned — no person owns that bucket.
  let assignedMerchantId: string | undefined =
    location.defaultMerchantUserId ?? undefined;
  if (leaveDmUnassigned) {
    assignedMerchantId = undefined;
  } else if (data.owner?.trim()) {
    const owner = data.owner.trim();
    const erpUser = await prisma.user.findFirst({
      where: {
        companyId: location.companyId,
        OR: [
          { erpnextUsername: owner },
          { email: { equals: owner, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (erpUser) assignedMerchantId = erpUser.id;
  }

  // For non-POS ERP orders: if a coupon code is present, assign the merchant via coupon.
  // Do not require Digital Marketing / Sales Marketing department — Cosmo ERP merchants
  // often have a merchant role + MER code with department unset (assignedMerchantId
  // would otherwise stay null and merchant reminder bubbles would skip the order).
  if (!leaveDmUnassigned && !isPOS && merCouponCode) {
    const couponLower = merCouponCode.toLowerCase();
    const merchants = await prisma.user.findMany({
      where: {
        companyId: location.companyId,
        couponCodes: { isEmpty: false },
      },
      select: { id: true, couponCodes: true },
    });
    const match = merchants.find((m) =>
      m.couponCodes.some((c) => c.toLowerCase().trim() === couponLower)
    );
    if (match) assignedMerchantId = match.id;
  }

  const assignedMerchantWrite = leaveDmUnassigned
    ? { assignedMerchantId: null }
    : assignedMerchantId
      ? { assignedMerchantId }
      : {};

  const posPaymentMethods = isPOS
    ? data.payments.map((p) => p.mode_of_payment).filter(Boolean)
    : [];

  // Resolve payment gateway: POS uses payments[] array; non-POS uses custom_payment_type (falls back to payment_type)
  // Filter out ERPNext's literal "None" default value
  const cleanPaymentType =
    (data.custom_payment_type?.trim() || data.payment_type?.trim()) ?? "";
  const resolvedPaymentMethods =
    posPaymentMethods.length > 0
      ? posPaymentMethods
      : cleanPaymentType && cleanPaymentType.toLowerCase() !== "none"
        ? [cleanPaymentType]
        : [];

  // For POS orders: resolve pos_profile and warehouse.
  // 1. Use pos_profile from payload if present (once ERPNext webhook is updated to send it).
  // 2. Use set_warehouse from payload if it's not "None".
  // 3. Fall back to first item's warehouse (items.warehouse in the payload, if webhook sends it).
  // 4. If still missing, fetch from ERPNext API (Cosmetics.lk sends set_warehouse="None" and
  //    omits pos_profile from the webhook body, but the Sales Invoice API returns both).
  let resolvedPosProfile: string | null = data.pos_profile ?? null;
  let resolvedPosWarehouse: string | null =
    data.set_warehouse && data.set_warehouse.toLowerCase() !== "none" && data.set_warehouse.trim()
      ? data.set_warehouse.trim()
      : null;

  // Check item-level warehouse as first fallback (populated if webhook sends items.warehouse)
  if (!resolvedPosWarehouse && data.items.length > 0) {
    const firstItemWarehouse = data.items[0].warehouse?.trim();
    if (firstItemWarehouse && firstItemWarehouse.toLowerCase() !== "none") {
      resolvedPosWarehouse = firstItemWarehouse;
    }
  }

  if (isPOS && (!resolvedPosProfile || !resolvedPosWarehouse)) {
    const fromSI = await fetchPosDetailsFromSalesInvoice(
      data.name,
      instanceCreds.baseUrl,
      instanceCreds.apiKey,
      instanceCreds.apiSecret,
    );
    if (!resolvedPosProfile && fromSI.posProfile) {
      resolvedPosProfile = fromSI.posProfile;
      console.log(`[ERPNext webhook] Fetched pos_profile="${resolvedPosProfile}" from ERP API for ${data.name}`);
    }
    if (!resolvedPosWarehouse && fromSI.warehouse) {
      resolvedPosWarehouse = fromSI.warehouse;
      console.log(`[ERPNext webhook] Fetched warehouse="${resolvedPosWarehouse}" from ERP API for ${data.name}`);
    }
  }

  const isCreditNoted =
    isErpSalesInvoiceCreditNoted(data.status, data.docstatus) || isReturnCreditNote || grandTotal.lt(0);

  const erpShipping = buildErpOrderShippingFields({
    shipping_rule: data.shipping_rule,
    taxes: data.taxes,
    total_taxes_and_charges: data.total_taxes_and_charges,
  });

  const lineDiscountSum = data.items.reduce(
    (acc, item) => acc + (item.discount_amount ?? 0),
    0,
  );
  const totalDiscountsValue =
    lineDiscountSum > 0
      ? lineDiscountSum
      : data.discount_amount != null && data.discount_amount > 0
        ? data.discount_amount
        : null;
  const subtotalPriceValue =
    data.net_total != null && data.net_total > 0 ? data.net_total : null;
  const pricingFields = {
    ...(subtotalPriceValue != null
      ? { subtotalPrice: new Decimal(subtotalPriceValue) }
      : {}),
    ...(totalDiscountsValue != null
      ? { totalDiscounts: new Decimal(totalDiscountsValue) }
      : {}),
  };

  // POS orders are completed at the counter (paid + delivered) — close fulfillment so they
  // never appear on the manual invoice-complete queue. Regular ERP orders start at
  // order_received so staff can add samples before advancing to print.
  const posCompletedAt = isPOS ? new Date() : undefined;
  const posCounterSaleCompletion =
    isPOS && !isCreditNoted && posCompletedAt
      ? {
          ...orderStageUpdate("invoice_complete", posCompletedAt),
          fulfillmentStatus: "fulfilled" as const,
          deliveryOutcome: "delivered" as const,
          deliveryCompleteAt: posCompletedAt,
          invoiceCompleteAt: posCompletedAt,
          sampleFreeIssueCompleteAt: posCompletedAt,
        }
      : null;

  const order = await prisma.order.upsert({
    where: { shopifyOrderId: erpInvoiceId },
    create: {
      companyId: location.companyId,
      companyLocationId: location.id,
      shopifyOrderId: erpInvoiceId,
      sourceName: isPOS ? "erpnext-pos" : "erpnext",
      name: data.name,
      erpnextInvoiceId: data.name,
      erpnextCustomerId,
      erpnextWarehouse: resolvedPosWarehouse ?? data.set_warehouse ?? null,
      posProfile: resolvedPosProfile,
      totalPrice: grandTotal,
      ...pricingFields,
      ...(erpShipping.totalShipping
        ? { totalShipping: new Decimal(erpShipping.totalShipping) }
        : {}),
      ...(erpShipping.shippingLines ? { shippingLines: erpShipping.shippingLines } : {}),
      currency: data.currency ?? "LKR",
      financialStatus: isCreditNoted ? "voided" : financialStatus,
      ...(isCreditNoted
        ? {
            ...orderStageUpdate("returned", posCompletedAt ?? new Date()),
            ...erpDrivenCancelFields({
              cancelledAt: null,
              cancelReason: null,
              reason: ERP_CANCEL_REASON_CREDIT_NOTE,
            }),
          }
        : {
            ...(posCounterSaleCompletion
              ? posCounterSaleCompletion
              : orderStageUpdate("order_received", new Date())),
            ...(financialStatus === "voided"
              ? erpDrivenCancelFields({
                  cancelledAt: null,
                  cancelReason: null,
                  reason: ERP_CANCEL_REASON_CANCEL,
                })
              : {}),
          }),
      customerEmail,
      customerPhone,
      district,
      shippingAddress: shippingAddressObj as Prisma.InputJsonValue,
      rawPayload: rawPayload as object,
      ...(erpDiscountCodes ? { discountCodes: erpDiscountCodes } : {}),
      ...(resolvedPaymentMethods.length > 0
        ? {
            paymentGatewayNames: resolvedPaymentMethods,
            paymentGatewayPrimary: resolvedPaymentMethods[0],
          }
        : {}),
      ...assignedMerchantWrite,
    },
    update: {
      totalPrice: grandTotal,
      ...pricingFields,
      ...(erpShipping.totalShipping
        ? { totalShipping: new Decimal(erpShipping.totalShipping) }
        : {}),
      ...(erpShipping.shippingLines ? { shippingLines: erpShipping.shippingLines } : {}),
      financialStatus: isCreditNoted ? "voided" : financialStatus,
      erpnextInvoiceId: data.name,
      erpnextCustomerId,
      erpnextWarehouse: resolvedPosWarehouse ?? data.set_warehouse ?? null,
      posProfile: resolvedPosProfile,
      erpnextSyncError: null,
      sourceName: isPOS ? "erpnext-pos" : "erpnext",
      ...(isCreditNoted ? orderStageUpdate("returned", new Date()) : {}),
      customerEmail,
      customerPhone,
      district,
      shippingAddress: shippingAddressObj as Prisma.InputJsonValue,
      rawPayload: rawPayload as object,
      ...(erpDiscountCodes ? { discountCodes: erpDiscountCodes } : {}),
      ...(resolvedPaymentMethods.length > 0
        ? {
            paymentGatewayNames: resolvedPaymentMethods,
            paymentGatewayPrimary: resolvedPaymentMethods[0],
          }
        : {}),
      ...assignedMerchantWrite,
    },
    select: {
      id: true,
      name: true,
      sourceName: true,
      createdAt: true,
      paymentGatewayPrimary: true,
      paymentGatewayNames: true,
      financialStatus: true,
      kokoLinkTimeConfirmedAt: true,
      assignedMerchant: { select: { name: true } },
    },
  });

  // Backfill counter-sale completion for existing ERP POS rows that landed at
  // delivery_complete without invoiceCompleteAt (they used to clog invoice-complete).
  if (posCounterSaleCompletion) {
    await prisma.order.updateMany({
      where: { id: order.id, invoiceCompleteAt: null },
      data: posCounterSaleCompletion,
    });
  }

  const wholesaleOrder =
    isWholesaleTrackingCode(merCouponCode) ||
    orderUsesWholesaleCoupon({
      sourceName: order.sourceName,
      discountCodes: erpDiscountCodes,
      rawPayload: data,
      merchantCouponCode: merCouponCode,
    }) ||
    ingestCouponCodes.some((code) => isWholesaleTrackingCode(code));

  await syncContactFromErpInvoice({
    companyId: location.companyId,
    invoiceName: data.name,
    customerEmail,
    customerPhone,
    customerName: erpCustomerName,
    postingDate: data.posting_date,
    instanceLabel: instanceCreds.label,
    recentMerchant: order.assignedMerchant?.name ?? null,
    assignedMerchantMer: wholesaleOrder
      ? null
      : merCouponCode
        ? normalizeMerCodeKey(merCouponCode)
        : null,
    wholesaleOrder,
  });

  if (financialStatus === "voided" || isCreditNoted) {
    await cancelPendingApprovalsForOrder(order.id, ERP_RESOLVED_APPROVAL_CANCEL_OPTIONS);
  }

  // For non-POS ERP orders: if payment requires approval and is unpaid, create an approval
  // request. The print/dispatch queue filters already exclude orders with pending approvals,
  // so no stage change is needed — the order is blocked automatically until finance approves.
  // Use the stored order payment gateway (post-upsert) rather than resolvedPaymentMethods from
  // the current ERP payload — the ERP invoice may omit custom_payment_type (sending "None") on
  // subsequent webhook fires (e.g. after cancel/resubmit), but the OS order already has the
  // correct payment gateway from the first webhook fire that set it.
  if (!isPOS && financialStatus !== "paid" && financialStatus !== "voided") {
    const needsApproval = isOrderPaymentRequiresApproval({
      paymentGatewayPrimary: order.paymentGatewayPrimary,
      paymentGatewayNames: order.paymentGatewayNames,
    });
    // Skip if the OS order is already paid — payment was confirmed via finance approval or
    // payment method change; the ERP invoice may still be "Unpaid" until a PE is posted.
    const osOrderAlreadyPaid = order.financialStatus === "paid";
    // ERP KOKO: defer finance approval until merchant confirms portal link generated time.
    const deferKokoApproval =
      needsKokoLinkTimeConfirm({
        sourceName: order.sourceName,
        paymentGatewayPrimary: order.paymentGatewayPrimary,
        paymentGatewayNames: order.paymentGatewayNames,
        kokoLinkTimeConfirmedAt: order.kokoLinkTimeConfirmedAt,
        financialStatus: order.financialStatus,
        createdAt: order.createdAt,
      });
    if (needsApproval && !osOrderAlreadyPaid && !deferKokoApproval) {
      const existingApproval = await prisma.approvalRequest.findFirst({
        where: {
          orderId: order.id,
          type: ORDER_PAYMENT_APPROVAL,
          status: "pending",
        },
        select: { id: true },
      });
      if (!existingApproval) {
        await createOrGetOrderPaymentApproval({
          companyId: location.companyId,
          orderId: order.id,
          requestedById: null,
          invoiceLabel: order.name ?? data.name,
          paymentType: order.paymentGatewayPrimary ?? resolvedPaymentMethods[0] ?? "bank transfer",
          amount: grandTotal.toString(),
          companyLocationId: location.id,
        }).catch((err) =>
          console.error("[ERP webhook] approval creation failed:", err),
        );
      }
    }
  }

  // Rebuild line items on every save
  if (data.items.length > 0) {
    await prisma.orderLineItem.deleteMany({ where: { orderId: order.id } });

    for (const [idx, item] of data.items.entries()) {
      if (!item.item_code) continue;

      const erpBarcodeConfig = {
        baseUrl: instanceCreds.baseUrl,
        apiKey: instanceCreds.apiKey,
        apiSecret: instanceCreds.apiSecret,
      };

      let productItem = await prisma.productItem.findFirst({
        where: { companyLocationId: location.id, sku: item.item_code },
        select: { id: true, barcode: true },
      });

      let barcode: string | null = productItem?.barcode ?? null;
      if (!barcode) {
        barcode = await findBarcodeForSku(location.companyId, item.item_code, {
          erpConfig: erpBarcodeConfig,
        });
      }

      if (!productItem) {
        const category = await prisma.category.upsert({
          where: {
            companyId_name: {
              companyId: location.companyId,
              name: "Uncategorized",
            },
          },
          create: { companyId: location.companyId, name: "Uncategorized" },
          update: {},
        });
        const syntheticVariantId = `erp-${item.item_code}`;
        productItem = await prisma.productItem.upsert({
          where: {
            companyLocationId_shopifyVariantId: {
              companyLocationId: location.id,
              shopifyVariantId: syntheticVariantId,
            },
          },
          create: {
            companyId: location.companyId,
            companyLocationId: location.id,
            shopifyLocationId: location.shopifyLocationId ?? location.id,
            shopifyProductId: syntheticVariantId,
            shopifyVariantId: syntheticVariantId,
            productTitle: (item.item_name ?? item.item_code).slice(0, 255),
            sku: item.item_code,
            barcode: barcode?.slice(0, 100) ?? null,
            price: new Decimal(item.rate),
            categoryId: category.id,
            itemStatusCategory: "NEWLY_ADDED",
            itemStatusLabel: "Newly Added",
            inventoryQuantity: 0,
          },
          update: {
            ...(barcode ? { barcode: barcode.slice(0, 100) } : {}),
          },
        });
      } else if (barcode && !productItem.barcode) {
        await prisma.productItem.update({
          where: { id: productItem.id },
          data: { barcode: barcode.slice(0, 100) },
        });
      }

      await prisma.orderLineItem.create({
        data: {
          orderId: order.id,
          productItemId: productItem.id,
          shopifyLineItemId: `erp-${data.name}-${idx}`,
          quantity: Math.round(item.qty),
          price: new Decimal(item.rate),
        },
      });
    }
  }

  console.log(
    `[ERPNext webhook] Upserted vault os order ${order.name} (${financialStatus}) from ERPNext invoice ${data.name}`,
  );
  return {
    ok: true,
    orderId: order.id,
    orderName: order.name,
    financialStatus,
  };
}
