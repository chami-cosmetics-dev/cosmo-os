import { randomBytes } from "crypto";
import type { Order, CompanyLocation, ErpnextInstance } from "@prisma/client";
import type { ShopifyOrderWebhookPayload } from "@/lib/validation/shopify-order";
import { prisma } from "@/lib/prisma";
import { ERP_SYNC_SUCCESS_CLEAR } from "@/lib/failed-erp-sync-auto-retry";
import { buildPhoneLookupVariants, canonicalPhoneForErpCustomerId } from "@/lib/phone-lookup";
import {
  erpShopifySyncSkipLogMessage,
  getErpShopifySyncSkipReason,
} from "@/lib/erp-shopify-sync-eligibility";
import { LIMITS } from "@/lib/validation";
import { resolveErpSalesInvoiceCouponFields } from "@/lib/erp-coupon-resolve";
import { applyBirthdayCouponMerchant } from "@/lib/birthday-coupon/attribution";
import {
  buildCreditNoteReturnItems,
  buildCreditNoteReturnTaxes,
} from "@/lib/erp-credit-note-items";
import { mergeErpReturnSalesInvoiceIds } from "@/lib/erp-return-si";
import {
  couponFieldsForInvoiceCreate,
  resolveCouponInvoiceItemRates,
} from "@/lib/erp-best-discount-erp";
import {
  applyOrderDiscountToErpItemRates,
  buildErpItemsFromShopifyLineItems,
  sumErpInvoiceItemsTotal,
  type ErpSalesInvoiceItem,
} from "@/lib/erp-shopify-invoice-items";
import { resolveShopifyShippingLineTotal } from "@/lib/order-shipping-display";
import { orderHasFreeShippingCoupon } from "@/lib/shopify-discount-codes";
import { isOrderPaymentRequiresApproval } from "@/lib/approval-workflow";
import {
  isCcCheckoutGateway,
  orderHasEarlyFinancialInvoiceCompleteGateway,
} from "@/lib/delivery-payment-approval";
import {
  isAmexGateway,
  isMintpayGateway,
  resolveBankTransferMopName,
  resolveMintpayMopName,
} from "@/lib/payment-gateway-match";
import { markOrderFinanciallyInvoiceComplete } from "@/lib/financial-invoice-complete";
import { formatAppIsoDate } from "@/lib/format-datetime";
import {
  clearOrderErpPeSyncFailure,
  ERP_PE_SYNC_MOP_ORDER_AUTO,
  markOrderErpPeSyncFailed,
} from "@/lib/failed-erp-pe-sync";
import { retryTransientErpOperation } from "@/lib/erpnext-transient-retry";
import {
  buildOwnedPaymentEntryCall,
  buildResourcePaymentEntryBody,
  paymentEntryNameFromSaveDoc,
  shouldFallbackPaymentEntryOwner,
  type DeliveryPaymentEntryFields,
} from "@/lib/erp-payment-entry-owner";
import {
  selectCanonicalSalesInvoice,
  unpaidDuplicateSalesInvoices,
  type SalesInvoicePoCandidate,
} from "@/lib/erp-duplicate-sales-invoice";
import {
  ERP_WHOLESALE_CUSTOMER_GROUP,
  isWholesaleTrackingCode,
} from "@/lib/merchant-wholesale";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { isCitypakCourier } from "@/lib/courier";
import {
  APPROVAL_SPLIT_BANK_TRANSFER,
  APPROVAL_SPLIT_CARD,
  APPROVAL_SPLIT_CASH,
  APPROVAL_SPLIT_KOKO,
  APPROVAL_SPLIT_MINTPAY,
  isDoorCollectionSplitPair,
  approvalSplitLineLabel,
  isApprovalSplitPaymentMethod,
  sortApprovalSplitLines,
  splitIncludesCash,
  splitIncludesKoko,
  validateApprovalSplitAmounts,
} from "@/lib/approval-payment-split";

/**
 * Pre-fill ERP custom field used by the Hutch Auto-SMS Server Script.
 * That script calls frappe.generate_hash() when sms_ebill_token is empty, which
 * crashes in the Server Script sandbox and blocks Sales Invoice insert/submit.
 */
function generateSmsEbillToken(length = 24): string {
  return randomBytes(Math.ceil(length / 2))
    .toString("hex")
    .slice(0, length);
}

function resolveOrderShippingAmountForErp(input: {
  discountCodes?: unknown;
  shippingLines?: unknown;
  totalShipping?: { toString(): string } | string | number | null;
}): number {
  if (orderHasFreeShippingCoupon(input.discountCodes)) return 0;
  const fromLines = resolveShopifyShippingLineTotal(input.shippingLines);
  if (fromLines > 0) return fromLines;
  const stored = input.totalShipping != null ? parseFloat(String(input.totalShipping)) : 0;
  return Number.isFinite(stored) && stored > 0 ? stored : 0;
}

export type LocationWithErpInstance = CompanyLocation & {
  erpnextInstance: ErpnextInstance | null;
};

type ErpConfig = {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  cashMop: string;
  codMop: string;
  cardDeliveryMop: string;
  bankTransferMop: string;
  kokoMop: string;
  webxpayMop: string;
  mintpayMop: string;
  citypakMop: string;
  amexMop: string;
  taxesAndCharges: string;
  shippingRule: string;
  shippingItem: string;
  shippingChargeAccount: string;
};

export function getErpConfig(instance: ErpnextInstance | null): ErpConfig {
  return {
    baseUrl: (instance?.baseUrl ?? process.env.ERPNEXT_BASE_URL ?? "").replace(/\/$/, ""),
    apiKey: instance?.apiKey ?? process.env.ERPNEXT_API_KEY ?? "",
    apiSecret: instance?.apiSecret ?? process.env.ERPNEXT_API_SECRET ?? "",
    cashMop: instance?.cashMop ?? process.env.ERPNEXT_CASH_MOP ?? "Cash",
    codMop: instance?.codMop ?? process.env.ERPNEXT_COD_MOP ?? "Cash On Delivery",
    cardDeliveryMop: instance?.cardDeliveryMop ?? process.env.ERPNEXT_CARD_DELIVERY_MOP ?? "Credit Card",
    bankTransferMop: resolveBankTransferMopName(instance?.bankTransferMop),
    kokoMop: instance?.kokoMop ?? process.env.ERPNEXT_KOKO_MOP ?? "Koko",
    webxpayMop: instance?.webxpayMop ?? process.env.ERPNEXT_WEBXPAY_MOP ?? "",
    mintpayMop: resolveMintpayMopName(instance?.mintpayMop),
    citypakMop: instance?.citypakMop ?? process.env.ERPNEXT_CITYPAK_MOP ?? "",
    amexMop: instance?.amexMop ?? process.env.ERPNEXT_AMEX_MOP ?? "AMEX",
    taxesAndCharges: instance?.taxesAndCharges ?? process.env.ERPNEXT_TAXES_AND_CHARGES ?? "",
    shippingRule: instance?.shippingRule ?? process.env.ERPNEXT_SHIPPING_RULE ?? "",
    shippingItem: instance?.shippingItem ?? process.env.ERPNEXT_SHIPPING_ITEM ?? "",
    shippingChargeAccount: instance?.shippingChargeAccount ?? process.env.ERPNEXT_SHIPPING_CHARGE_ACCOUNT ?? "",
  };
}

function authHeaders(cfg: ErpConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
  };
}

function toDateStr(d: Date): string {
  return formatAppIsoDate(d);
}

// ERPNext stores posting_date/posting_time as naive datetimes in Asia/Colombo timezone.
// Sending UTC time causes NegativeStockError when stock was added earlier the same day
// (ERPNext sees the SI as posted before the stock entry).
function toColomboDT(): { date: string; time: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

type ShopifyAddress = {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  zip?: string | null;
  phone?: string | null;
} | null | undefined;

function formatAddressHtml(addr: ShopifyAddress): string | null {
  if (!addr) return null;
  const fullName = addr.name?.trim() || [addr.first_name, addr.last_name].filter(Boolean).join(" ").trim();
  const lines: string[] = [];
  if (fullName) lines.push(fullName);
  if (addr.address1) lines.push(addr.address1);
  if (addr.address2) lines.push(addr.address2);
  const cityLine = [addr.city, addr.province, addr.zip].filter(Boolean).join(", ");
  if (cityLine) lines.push(cityLine);
  if (addr.country) lines.push(addr.country);
  if (addr.phone) lines.push(addr.phone);
  return lines.length > 0 ? lines.join("<br>") : null;
}

function resolveErpPaymentType(cfg: ErpConfig, gateways: string[]): string | null {
  for (const g of gateways) {
    const lower = g.toLowerCase().trim();
    if (lower.includes("koko")) return cfg.kokoMop;
    if (isMintpayGateway(g)) return cfg.mintpayMop;
    if (isAmexGateway(g)) return cfg.amexMop || null;
    if (lower.includes("webxpay") || isCcCheckoutGateway(g)) return cfg.webxpayMop || null;
    if (lower.includes("credit card") || lower.includes("card delivery") || lower.includes("card payment")) return cfg.cardDeliveryMop;
    if (lower.includes("bank transfer") || lower.includes("bank draft") || lower.includes("wire")) return cfg.bankTransferMop;
    if (lower.includes("cash on delivery") || lower === "cod") return cfg.codMop;
    if (lower.includes("cash")) return cfg.cashMop;
  }
  // Return null for unrecognised gateways — passing an unknown value to ERPNext's
  // custom_payment_type Link field causes a LinkValidationError.
  if (gateways.length > 0) {
    console.warn(`[ERPNext] resolveErpPaymentType: no mapping for gateways ${JSON.stringify(gateways)} — custom_payment_type will be omitted`);
  }
  return null;
}

/** Mode of payment for prepaid gateways (Koko, Mintpay, WebXPay, cc checkout, bank transfer). */
function resolvePrepaidMop(cfg: ErpConfig, gateways: string[]): string | null {
  const lower = gateways.map((g) => g.toLowerCase().trim());
  if (lower.some((g) => g.includes("koko"))) return cfg.kokoMop;
  if (gateways.some((g) => isMintpayGateway(g))) return cfg.mintpayMop;
  if (gateways.some((g) => isAmexGateway(g))) return cfg.amexMop || null;
  if (lower.some((g) => g.includes("webxpay") || isCcCheckoutGateway(g))) return cfg.webxpayMop || null;
  if (lower.some((g) => g.includes("bank"))) return cfg.bankTransferMop;
  return null;
}

/**
 * After SI exists: create prepaid PE for paid gateways.
 * CC Checkout / WebXPay also set early `invoiceCompleteAt` so they skip manual invoice-complete.
 * KOKO / bank / mintpay wait for finance approval (PE + invoiceCompleteAt).
 * Cash splits post the prepaid PE at approval; cash PE waits for invoice complete.
 */
async function syncPaidGatewayPeAndMaybeCcInvoiceComplete(input: {
  order: {
    id: string;
    name: string | null;
    shopifyOrderId: string;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    financialStatus: string | null;
    erpnextInvoiceId?: string | null;
  };
  location: LocationWithErpInstance;
  paidAt: Date;
  /** When SI just created — optional direct PE fields to avoid re-fetch. */
  directPe?: {
    invoiceName: string;
    customerName: string;
    debitTo: string;
    /** Shopify charged total (order.totalPrice) — never ERP grand_total alone. */
    amount: number;
    /** ERP SI grand_total after create; PE refused when this ≠ amount. */
    erpGrandTotal: number;
    dateStr: string;
  };
  /** Shopify total for finance PE path when directPe is absent. */
  shopifyTotal?: number | null;
}): Promise<void> {
  if (input.order.financialStatus !== "paid") return;
  // Full Koko/bank PE here would pay the SI before finance confirms split amounts.
  if (isOrderPaymentRequiresApproval(input.order)) return;

  const gateways = (
    [input.order.paymentGatewayPrimary, ...input.order.paymentGatewayNames] as (string | null)[]
  ).filter((g): g is string => typeof g === "string" && g.length > 0);
  const earlyInvoiceComplete = orderHasEarlyFinancialInvoiceCompleteGateway(input.order);
  const cfg = getErpConfig(input.location.erpnextInstance);
  const mopName = resolvePrepaidMop(cfg, gateways);

  if (!mopName) {
    if (earlyInvoiceComplete) {
      const errMsg = "No WebXPay ERP payment mode configured for CC Checkout / WebXPay";
      await markOrderErpPeSyncFailed(input.order.id, errMsg, ERP_PE_SYNC_MOP_ORDER_AUTO, new Date(), {
        scheduleAutoRetry: false,
      });
    }
    return;
  }

  try {
    if (input.directPe) {
      // Check outstanding when possible via finance sync path for idempotency on retries
      await createPrepaidPaymentEntry(
        cfg,
        input.directPe.invoiceName,
        input.location.erpnextCompany!,
        input.directPe.customerName,
        input.directPe.debitTo,
        input.directPe.amount,
        input.directPe.dateStr,
        mopName,
        {
          shopifyTotal: input.directPe.amount,
          erpGrandTotal: input.directPe.erpGrandTotal,
        },
      );
    } else {
      await syncFinanceApprovedPrepaidPaymentToERPNext(
        {
          name: input.order.name,
          shopifyOrderId: input.order.shopifyOrderId,
          erpnextInvoiceId: input.order.erpnextInvoiceId,
          paymentGatewayPrimary: input.order.paymentGatewayPrimary,
          paymentGatewayNames: input.order.paymentGatewayNames,
          financialStatus: input.order.financialStatus,
          totalPrice: input.shopifyTotal ?? undefined,
        },
        input.location,
        input.paidAt,
        { requirePe: earlyInvoiceComplete },
      );
    }

    if (earlyInvoiceComplete) {
      await markOrderFinanciallyInvoiceComplete({ orderId: input.order.id, at: input.paidAt });
      await clearOrderErpPeSyncFailure(input.order.id);
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error("[ERPNext] Payment Entry creation failed after SI sync (SI was created):", err);
    await markOrderErpPeSyncFailed(input.order.id, errMsg, mopName).catch((e) =>
      console.error("[ERPNext] Failed to record PE sync error on order:", e),
    );
  }
}

async function ensureErpAddress(
  cfg: ErpConfig,
  customerName: string,
  addr: ShopifyAddress,
  addrType: "Billing" | "Shipping",
): Promise<string | null> {
  if (!addr) return null;
  const address1 = addr.address1?.trim() ?? null;
  const city = addr.city?.trim() ?? null;
  if (!address1 && !city) return null;

  try {
    // Find existing address by title — link-based child-table filters are not supported in all ERPNext versions
    const filter = encodeURIComponent(
      JSON.stringify([["address_title", "=", `${customerName}-${addrType}`]]),
    );
    const fields = encodeURIComponent(JSON.stringify(["name"]));
    const existing = await erpnextGet<Array<{ name: string }>>(
      cfg,
      `/api/resource/Address?filters=${filter}&fields=${fields}&limit=1`,
    );
    if (existing && existing.length > 0) return existing[0].name;

    // Create new Address document
    const newAddr = await erpnextPost<{ name: string }>(cfg, "/api/resource/Address", {
      doctype: "Address",
      address_title: `${customerName}-${addrType}`,
      address_type: addrType,
      address_line1: address1 ?? "N/A",
      address_line2: addr.address2?.trim() || null,
      city: city ?? "N/A",
      state: addr.province?.trim() || null,
      country: addr.country?.trim() || "Sri Lanka",
      pincode: addr.zip?.trim() || null,
      phone: addr.phone?.trim() || null,
      is_primary_address: addrType === "Billing" ? 1 : 0,
      is_shipping_address: addrType === "Shipping" ? 1 : 0,
      links: [{ link_doctype: "Customer", link_name: customerName }],
    });
    return newAddr.name;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Extract status code from "ERPNext GET ... [STATUS]: body" format
    const statusMatch = msg.match(/\[(\d+)\]:/);
    const summary = statusMatch
      ? `HTTP ${statusMatch[1]} — ${msg.slice(msg.indexOf("]:") + 2).trim().slice(0, 150)}`
      : msg.slice(0, 200);
    console.warn(`[ERPNext] Could not create ${addrType} address for "${customerName}": ${summary}`);
    return null;
  }
}

async function erpnextPost<T>(cfg: ErpConfig, path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: "POST",
      headers: authHeaders(cfg),
      body: JSON.stringify(body),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`ERPNext POST ${path}: ${msg}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ERPNext POST ${path} [${res.status}]: ${text.slice(0, 500)}`);
  }
  const json = (await res.json()) as { data: T };
  return json.data;
}

async function erpnextMethod(cfg: ErpConfig, path: string, body: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: "POST",
      headers: authHeaders(cfg),
      body: JSON.stringify(body),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`ERPNext POST ${path}: ${msg}`);
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new Error(`ERPNext POST ${path} [${res.status}]: ${text.slice(0, 800)}`);
  }
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    throw new Error(`ERPNext POST ${path}: invalid JSON`);
  }
}

async function erpnextGet<T>(cfg: ErpConfig, path: string): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, { headers: authHeaders(cfg) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`ERPNext GET ${path}: ${msg}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ERPNext GET ${path} [${res.status}]: ${text.slice(0, 500)}`);
  }
  const json = (await res.json()) as { data: T };
  return json.data;
}

type ErpSalesInvoiceCreateResult = { name: string; debit_to: string; grand_total: number };

type CreateErpSalesInvoiceOpts = {
  /** Header discount when coupon_code cannot be applied on the SI. */
  discountFallback?: number;
  /** Shopify coupon label to store on custom_coupon_code when coupon_code is stripped. */
  couponLabel?: string | null;
  /** Net-rate line items for coupon retry after ERP rejects list-rate + coupon_code. */
  netRateItems?: ErpSalesInvoiceItem[];
  /** Internal guard: prevents the merchant-coupon retry handler from firing recursively. */
  skipMerchantRetry?: boolean;
  /** Internal guard: prevents the custom_payment_type fallback retry from firing recursively. */
  skipPaymentTypeRetry?: boolean;
  /**
   * Internal guard: after MultiplePricingRuleConflict, first retry keeps coupon_code +
   * ignore_pricing_rule. Second conflict may strip coupon as last resort.
   */
  skipPricingConflictRetry?: boolean;
  /** Re-correct flow may post another SI after the previous one was cancelled. */
  allowAnotherForPo?: boolean;
  /** Submitted SI names already on this PO when this create attempt started. */
  poInvoiceNames?: Set<string>;
};

/**
 * MultiplePricingRuleConflict: keep coupon_code, force ignore_pricing_rule.
 * Cosmo rates already encode max(coupon %, item rule %); ERP script reapplies the same.
 * Do not strip coupon here — that was the hole that left SIs unlabeled.
 */
export function bodyAfterMultiplePricingRuleConflict(
  body: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...body,
    ignore_pricing_rule: 1,
  };
}

function withCouponDiscountFallback(
  body: Record<string, unknown>,
  opts?: CreateErpSalesInvoiceOpts,
  couponLabel?: string | null,
): Record<string, unknown> {
  const retryBody: Record<string, unknown> = { ...body };
  const fallback = opts?.discountFallback ?? 0;
  if (fallback > 0 && retryBody.discount_amount == null) {
    retryBody.discount_amount = fallback;
    retryBody.apply_discount_on = "Net Total";
  }
  const label = couponLabel ?? opts?.couponLabel ?? null;
  if (label && !retryBody.custom_coupon_code) {
    retryBody.custom_coupon_code = label;
  }
  retryBody.ignore_pricing_rule = 1;
  return retryBody;
}

function shopifyLineItemsFromOrderRawPayload(
  rawPayload: unknown,
): ShopifyOrderWebhookPayload["line_items"] | null {
  if (!rawPayload || typeof rawPayload !== "object") return null;
  const row = rawPayload as Record<string, unknown>;
  if (!Array.isArray(row.line_items)) return null;
  return row.line_items as ShopifyOrderWebhookPayload["line_items"];
}

async function erpnextSaveSalesInvoice(
  cfg: ErpConfig,
  name: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const doc = await erpnextGet<Record<string, unknown>>(
    cfg,
    `/api/resource/Sales Invoice/${encodeURIComponent(name)}`,
  );
  if (!doc) throw new Error(`Sales Invoice ${name} not found`);

  const res = await fetch(`${cfg.baseUrl}/api/resource/Sales Invoice/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: authHeaders(cfg),
    body: JSON.stringify({ ...doc, ...patch }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ERPNext PUT Sales Invoice ${name} [${res.status}]: ${text.slice(0, 500)}`);
  }
}

async function erpnextSubmitSalesInvoice(cfg: ErpConfig, name: string): Promise<void> {
  const path = `/api/resource/Sales Invoice/${encodeURIComponent(name)}`;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const doc = await erpnextGet<Record<string, unknown>>(cfg, path);
    if (!doc) throw new Error(`Sales Invoice ${name} not found before submit`);

    const res = await fetch(`${cfg.baseUrl}/api/method/frappe.client.submit`, {
      method: "POST",
      headers: authHeaders(cfg),
      body: JSON.stringify({ doc: { ...doc, doctype: "Sales Invoice" } }),
    });

    if (res.ok) return;

    const text = await res.text().catch(() => "");
    if (text.includes("TimestampMismatchError") && attempt < 3) {
      console.warn(`[ERPNext] SI ${name} submit timestamp mismatch — retry ${attempt}/3`);
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      continue;
    }

    throw new Error(`ERPNext submit Sales Invoice ${name} [${res.status}]: ${text.slice(0, 500)}`);
  }
}

type SubmittedSalesInvoiceForPo = SalesInvoicePoCandidate & {
  debit_to: string;
  customer: string;
};

async function listSubmittedSalesInvoicesForPo(
  cfg: ErpConfig,
  poNo: string,
  company: string,
): Promise<SubmittedSalesInvoiceForPo[]> {
  const filters = encodeURIComponent(
    JSON.stringify([
      ["po_no", "=", poNo],
      ["company", "=", company],
      ["docstatus", "=", 1],
      ["is_return", "=", 0],
    ]),
  );
  const fields = encodeURIComponent(
    JSON.stringify(["name", "outstanding_amount", "grand_total", "debit_to", "customer", "creation"]),
  );
  const list = await erpnextGet<SubmittedSalesInvoiceForPo[]>(
    cfg,
    `/api/resource/Sales Invoice?filters=${filters}&fields=${fields}&limit_page_length=20&order_by=${encodeURIComponent("creation asc")}`,
  );
  return list ?? [];
}

function salesInvoiceCreateResult(
  row: SubmittedSalesInvoiceForPo,
): ErpSalesInvoiceCreateResult {
  return {
    name: row.name,
    debit_to: row.debit_to,
    grand_total: Number(row.grand_total) || 0,
  };
}

async function cancelUnpaidDuplicateSalesInvoice(cfg: ErpConfig, invoiceName: string): Promise<void> {
  const res = await fetch(`${cfg.baseUrl}/api/method/frappe.client.cancel`, {
    method: "POST",
    headers: authHeaders(cfg),
    body: JSON.stringify({ doctype: "Sales Invoice", name: invoiceName }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ERPNext cancel Sales Invoice ${invoiceName} [${res.status}]: ${text.slice(0, 500)}`);
  }
  console.log(`[ERPNext] Cancelled unpaid duplicate Sales Invoice ${invoiceName}`);
}

/** Keep the paid SI for this PO and cancel fully unpaid copies with the same total. */
async function adoptSubmittedSalesInvoiceForPo(
  cfg: ErpConfig,
  poNo: string,
  company: string,
): Promise<SubmittedSalesInvoiceForPo | null> {
  const rows = await listSubmittedSalesInvoicesForPo(cfg, poNo, company);
  const canonical = selectCanonicalSalesInvoice(rows);
  if (!canonical) return null;

  for (const extra of unpaidDuplicateSalesInvoices(rows)) {
    try {
      await cancelUnpaidDuplicateSalesInvoice(cfg, extra.name);
    } catch (err) {
      console.error(
        `[ERPNext] Failed to cancel duplicate Sales Invoice ${extra.name} for po_no=${poNo}`,
        err,
      );
    }
  }

  return rows.find((row) => row.name === canonical.name) ?? null;
}

async function attachPoInvoiceSnapshot(
  cfg: ErpConfig,
  body: Record<string, unknown>,
  opts?: CreateErpSalesInvoiceOpts,
): Promise<CreateErpSalesInvoiceOpts> {
  if (opts?.poInvoiceNames) return opts;
  const poNo = typeof body.po_no === "string" ? body.po_no.trim() : "";
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const names = new Set<string>();
  if (poNo && company && Number(body.is_return) !== 1) {
    const rows = await listSubmittedSalesInvoicesForPo(cfg, poNo, company);
    for (const row of rows) names.add(row.name);
  }
  return { ...opts, poInvoiceNames: names };
}

async function insertSalesInvoiceOrReuse(
  cfg: ErpConfig,
  body: Record<string, unknown>,
  opts: CreateErpSalesInvoiceOpts | undefined,
): Promise<ErpSalesInvoiceCreateResult> {
  const poNo = typeof body.po_no === "string" ? body.po_no.trim() : "";
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const submitting = Number(body.docstatus) === 1 && Number(body.is_return) !== 1;
  if (submitting && poNo && company) {
    const rows = await listSubmittedSalesInvoicesForPo(cfg, poNo, company);
    const known = opts?.poInvoiceNames ?? new Set<string>();
    const fresh = rows.filter((row) => !known.has(row.name));
    if (fresh.length > 0) {
      const picked = selectCanonicalSalesInvoice(fresh);
      if (picked) {
        console.warn(
          `[ERPNext] Sales Invoice ${picked.name} already submitted for po_no=${poNo} during this attempt — not creating another`,
        );
        const row = fresh.find((item) => item.name === picked.name);
        if (row) return salesInvoiceCreateResult(row);
      }
    }
    if (!opts?.allowAnotherForPo && rows.length > 0) {
      const adopted = await adoptSubmittedSalesInvoiceForPo(cfg, poNo, company);
      if (adopted) {
        console.warn(
          `[ERPNext] Sales Invoice ${adopted.name} already submitted for po_no=${poNo} — not creating another`,
        );
        return salesInvoiceCreateResult(adopted);
      }
    }
  }

  return erpnextPost<ErpSalesInvoiceCreateResult>(cfg, "/api/resource/Sales Invoice", body);
}

async function postErpSalesInvoiceCreate(
  cfg: ErpConfig,
  siBody: Record<string, unknown>,
  opts?: CreateErpSalesInvoiceOpts,
): Promise<ErpSalesInvoiceCreateResult> {
  opts = await attachPoInvoiceSnapshot(cfg, siBody, opts);
  // Keep cents on SI total/outstanding so PE matches grand_total (not rounded whole LKR).
  const body: Record<string, unknown> = {
    ...siBody,
    disable_rounded_total: siBody.disable_rounded_total ?? 1,
  };
  try {
    return await insertSalesInvoiceOrReuse(cfg, body, opts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("417") && msg.includes("shipping_rule") && cfg.shippingRule) {
      console.warn("[ERPNext] SI creation failed — mandatory shipping_rule, retrying with rule:", msg.slice(0, 200));
      return insertSalesInvoiceOrReuse(cfg, { ...body, shipping_rule: cfg.shippingRule }, opts);
    }
    if (!opts?.skipPaymentTypeRetry && msg.includes("417") && msg.includes("custom_payment_type") && !body.custom_payment_type) {
      console.warn(`[ERPNext] SI creation failed — custom_payment_type mandatory but unresolved, retrying with codMop fallback: ${msg.slice(0, 200)}`);
      return postErpSalesInvoiceCreate(cfg, { ...body, custom_payment_type: cfg.codMop }, { ...opts, skipPaymentTypeRetry: true });
    }
    if (!opts?.skipMerchantRetry && msg.includes("417") && (msg.includes("Merchant Coupon Code") || msg.includes("custom_merchant_coupon_code"))) {
      const originalMerchant = typeof body.custom_merchant_coupon_code === "string" && body.custom_merchant_coupon_code !== "SHOPIFY"
        ? body.custom_merchant_coupon_code
        : null;
      console.warn("[ERPNext] SI creation failed — Merchant Coupon Code invalid, retrying without it:", msg.slice(0, 200));
      const { custom_merchant_coupon_code: _merchant, ...withoutMerchant } = body;
      const retryOpts = { ...opts, skipMerchantRetry: true };
      try {
        return await postErpSalesInvoiceCreate(cfg, withoutMerchant, retryOpts);
      } catch (retryErr) {
        if (originalMerchant) {
          // Order has a real merchant — don't replace with SHOPIFY, propagate so it appears in failed sync
          console.warn(`[ERPNext] SI retry without merchant failed for real merchant "${originalMerchant}" — not falling back to SHOPIFY`);
          throw retryErr;
        }
        console.warn("[ERPNext] SI retry without merchant failed — falling back to SHOPIFY Sales Person");
        return postErpSalesInvoiceCreate(cfg, {
          ...withoutMerchant,
          custom_merchant_coupon_code: "SHOPIFY",
        }, retryOpts);
      }
    }
    if (msg.includes("417") && /MultiplePricingRuleConflict/i.test(msg)) {
      if (!opts?.skipPricingConflictRetry) {
        console.warn(
          "[ERPNext] SI creation failed — pricing rule conflict, retrying with coupon kept + ignore_pricing_rule:",
          msg.slice(0, 200),
        );
        return postErpSalesInvoiceCreate(
          cfg,
          bodyAfterMultiplePricingRuleConflict(body),
          { ...opts, skipPricingConflictRetry: true },
        );
      }
      // Last resort: strip coupon_code so native rules cannot clash; bake discount into rates/header.
      console.warn(
        "[ERPNext] SI creation failed — pricing rule conflict again, retrying without coupon_code:",
        msg.slice(0, 200),
      );
      const { coupon_code: _coupon, ...withoutCoupon } = body;
      const retryBody = withCouponDiscountFallback(
        { ...withoutCoupon, ignore_pricing_rule: 1 },
        opts,
        opts?.couponLabel ?? null,
      );
      if (opts?.netRateItems?.length) {
        retryBody.items = opts.netRateItems;
      }
      return postErpSalesInvoiceCreate(cfg, retryBody, { ...opts, skipPricingConflictRetry: true });
    }
    if (msg.includes("417") && /coupon/i.test(msg) && "coupon_code" in body) {
      const couponLabel =
        (typeof body.coupon_code === "string" && body.coupon_code) ||
        opts?.couponLabel ||
        null;
      console.warn("[ERPNext] SI creation failed — coupon_code invalid, retrying with discount fallback:", msg.slice(0, 200));
      const { coupon_code: _coupon, ...withoutCoupon } = body;
      const retryBody = withCouponDiscountFallback(withoutCoupon, opts, couponLabel);
      if (opts?.netRateItems?.length) {
        retryBody.items = opts.netRateItems;
      }
      return postErpSalesInvoiceCreate(cfg, retryBody, opts);
    }
    if (msg.includes("417") && /coupon/i.test(msg) && "custom_coupon_code" in body) {
      console.warn("[ERPNext] SI creation failed — custom_coupon_code invalid, retrying without it:", msg.slice(0, 200));
      const { custom_coupon_code: _custom, ...withoutCustom } = body;
      return postErpSalesInvoiceCreate(
        cfg,
        withCouponDiscountFallback(withoutCustom, opts, opts?.couponLabel ?? null),
        opts,
      );
    }
    if (cfg.taxesAndCharges && msg.includes("417")) {
      console.warn("[ERPNext] SI creation failed — retrying without taxes_and_charges:", msg.slice(0, 200));
      const { taxes_and_charges: _t, ...siBodyClean } = body;
      return insertSalesInvoiceOrReuse(cfg, siBodyClean, opts);
    }
    if (msg.includes("payment_terms") && !("payment_terms_template" in body)) {
      console.warn("[ERPNext] SI creation failed — payment_terms error (customer has broken template), retrying with cleared payment_terms_template:", msg.slice(0, 200));
      return postErpSalesInvoiceCreate(cfg, { ...body, payment_terms_template: "" }, opts);
    }
    throw err;
  }
}

async function createErpSalesInvoice(
  cfg: ErpConfig,
  siBody: Record<string, unknown>,
  opts?: CreateErpSalesInvoiceOpts,
): Promise<ErpSalesInvoiceCreateResult> {
  const submitNow = siBody.docstatus === 1;
  const couponCode = typeof siBody.coupon_code === "string" ? siBody.coupon_code.trim() : "";
  const explicitDiscount =
    typeof siBody.discount_amount === "number" && siBody.discount_amount > 0;

  // Shopify discount is carried as header discount_amount + list rates. Draft+submit lets ERP
  // re-run pricing rules (MultiplePricingRuleConflict, 502s) and can drop the header discount.
  if (explicitDiscount) {
    return postErpSalesInvoiceCreate(
      cfg,
      { ...siBody, docstatus: submitNow ? 1 : siBody.docstatus, ignore_pricing_rule: 1 },
      opts,
    );
  }

  if (submitNow && couponCode) {
    console.log(`[ERPNext] Creating draft Sales Invoice with coupon ${couponCode} before submit`);
    try {
      const draft = await postErpSalesInvoiceCreate(
        cfg,
        { ...siBody, docstatus: 0, ignore_pricing_rule: 1 },
        opts,
      );
      const draftCheck = await erpnextGet<{ coupon_code?: string | null; discount_amount?: number | null }>(
        cfg,
        `/api/resource/Sales Invoice/${encodeURIComponent(draft.name)}?fields=${encodeURIComponent(JSON.stringify(["coupon_code", "discount_amount"]))}`,
      );
      console.log(
        `[ERPNext] Draft ${draft.name} before submit: coupon_code=${draftCheck?.coupon_code?.trim() || "(empty)"}, discount_amount=${draftCheck?.discount_amount ?? 0}`,
      );
      await erpnextSubmitSalesInvoice(cfg, draft.name);
      const submitted = await erpnextGet<{
        name: string;
        debit_to: string;
        grand_total: number;
        coupon_code?: string | null;
      }>(
        cfg,
        `/api/resource/Sales Invoice/${encodeURIComponent(draft.name)}?fields=${encodeURIComponent(JSON.stringify(["name", "debit_to", "grand_total", "coupon_code"]))}`,
      );
      if (!submitted) throw new Error(`Sales Invoice ${draft.name} missing after submit`);
      if (!submitted.coupon_code) {
        console.warn(`[ERPNext] SI ${draft.name} submitted but coupon_code is still empty`);
      }
      return {
        name: submitted.name,
        debit_to: submitted.debit_to,
        grand_total: submitted.grand_total,
      };
    } catch (draftErr) {
      const msg = draftErr instanceof Error ? draftErr.message : String(draftErr);
      console.warn(
        `[ERPNext] Draft+submit coupon SI failed — retrying direct create with coupon kept + ignore_pricing_rule:`,
        msg.slice(0, 300),
      );
      try {
        return await postErpSalesInvoiceCreate(
          cfg,
          bodyAfterMultiplePricingRuleConflict({
            ...siBody,
            docstatus: submitNow ? 1 : siBody.docstatus,
          }),
          { ...opts, skipPricingConflictRetry: true },
        );
      } catch (keepCouponErr) {
        const keepMsg = keepCouponErr instanceof Error ? keepCouponErr.message : String(keepCouponErr);
        console.warn(
          `[ERPNext] Keep-coupon create failed — last resort strip coupon_code + discount bake:`,
          keepMsg.slice(0, 300),
        );
        const { coupon_code: _coupon, ...withoutCoupon } = siBody;
        const fallbackBody = withCouponDiscountFallback(
          withoutCoupon,
          opts,
          couponCode || opts?.couponLabel,
        );
        if (opts?.netRateItems?.length) {
          fallbackBody.items = opts.netRateItems;
        }
        if (opts?.discountFallback && opts.discountFallback > 0) {
          fallbackBody.discount_amount = opts.discountFallback;
          fallbackBody.apply_discount_on = "Net Total";
        }
        return postErpSalesInvoiceCreate(cfg, fallbackBody, {
          ...opts,
          skipPricingConflictRetry: true,
        });
      }
    }
  }

  // Non-coupon Shopify nets must also ignore ERP pricing rules — otherwise PRLE
  // (e.g. Final Discount 30%) overwrites sale rates and SI total ≠ Shopify charge.
  return postErpSalesInvoiceCreate(
    cfg,
    { ...siBody, ignore_pricing_rule: 1 },
    opts,
  );
}

async function buildErpSalesInvoiceCouponFields(
  cfg: ErpConfig,
  params: {
    sourceName?: string | null;
    discountCodes: unknown;
    rawPayload?: unknown;
    assignedMerchantCouponCodes?: string[] | null;
    paymentGatewayPrimary?: string | null;
    paymentGatewayNames?: string[] | null;
  },
): Promise<{ fields: Record<string, string>; discountCodeLabel: string | null; pricingRule: string | null }> {
  const resolved = await resolveErpSalesInvoiceCouponFields(cfg, params);
  const fields: Record<string, string> = {};
  if (resolved.couponCode) {
    fields.coupon_code = resolved.couponCode;
  } else if (resolved.discountCodeLabel) {
    fields.custom_coupon_code = resolved.discountCodeLabel;
  }
  if (resolved.merchantSalesPerson) {
    fields.custom_merchant_coupon_code = resolved.merchantSalesPerson;
  }
  return {
    fields,
    discountCodeLabel: resolved.discountCodeLabel,
    pricingRule: resolved.pricingRule,
  };
}

export async function erpnextSetDocumentField(
  cfg: ErpConfig,
  doctype: string,
  name: string,
  fieldname: string,
  value: string,
): Promise<boolean> {
  try {
    const form = new URLSearchParams({ doctype, name, fieldname, value });
    const res = await fetch(`${cfg.baseUrl}/api/method/frappe.client.set_value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
      },
      body: form.toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureErpSalesInvoiceCouponLabels(
  cfg: ErpConfig,
  invoiceName: string,
  couponCode: string,
): Promise<void> {
  const trimmed = couponCode.trim();
  if (!trimmed) return;

  const current = await erpnextGet<{
    coupon_code?: string | null;
    custom_coupon_code?: string | null;
  }>(
    cfg,
    `/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}?fields=${encodeURIComponent(JSON.stringify(["coupon_code", "custom_coupon_code"]))}`,
  );
  if (current?.coupon_code?.trim() && current?.custom_coupon_code?.trim()) return;

  for (const field of ["custom_coupon_code", "coupon_code"] as const) {
    const existing = current?.[field]?.trim();
    if (existing) continue;
    const ok = await erpnextSetDocumentField(cfg, "Sales Invoice", invoiceName, field, trimmed);
    if (ok) {
      console.log(`[ERPNext] Set ${field}=${trimmed} on Sales Invoice ${invoiceName}`);
    } else {
      console.warn(`[ERPNext] Could not set ${field} on Sales Invoice ${invoiceName}`);
    }
  }
}

async function erpnextSetCustomerField(
  cfg: ErpConfig,
  customerId: string,
  fieldname: string,
  value: string,
): Promise<boolean> {
  try {
    const form = new URLSearchParams({
      doctype: "Customer",
      name: customerId,
      fieldname,
      value,
    });
    const res = await fetch(`${cfg.baseUrl}/api/method/frappe.client.set_value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
      },
      body: form.toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function syncExistingErpCustomer(
  cfg: ErpConfig,
  existing: { name: string; customer_name?: string | null },
  displayName: string,
  canonicalMobile: string | null,
): Promise<string> {
  if (existing.customer_name && existing.customer_name !== displayName) {
    const ok = await erpnextSetCustomerField(cfg, existing.name, "customer_name", displayName);
    if (ok) {
      console.log(`[ERPNext] Updated customer_name "${existing.customer_name}" → "${displayName}"`);
    } else {
      console.warn(`[ERPNext] Could not update customer_name for "${existing.name}"`);
    }
  }

  if (canonicalMobile) {
    const ok = await erpnextSetCustomerField(cfg, existing.name, "mobile_no", canonicalMobile);
    if (!ok) {
      console.warn(`[ERPNext] Could not update mobile_no for "${existing.name}"`);
    }
  }

  return existing.name;
}

async function findErpCustomerByPhone(
  cfg: ErpConfig,
  phone: string,
): Promise<{ name: string; customer_name: string } | null> {
  const phoneVariants = buildPhoneLookupVariants(phone.trim()).slice(0, 20).map((v) => v.slice(0, LIMITS.mobile.max));
  if (phoneVariants.length === 0) return null;

  const phoneFilter = encodeURIComponent(JSON.stringify([["mobile_no", "in", phoneVariants]]));
  const byMobile = await erpnextGet<Array<{ name: string; customer_name: string }>>(
    cfg,
    `/api/resource/Customer?filters=${phoneFilter}&fields=${encodeURIComponent(JSON.stringify(["name", "customer_name"]))}&limit=1`,
  );
  if (byMobile && byMobile.length > 0) return byMobile[0];

  const phoneId = canonicalPhoneForErpCustomerId(phone);
  if (!phoneId) return null;

  const byName = await erpnextGet<{ name: string; customer_name?: string }>(
    cfg,
    `/api/resource/Customer/${encodeURIComponent(phoneId)}`,
  );
  if (!byName) return null;
  return { name: byName.name, customer_name: byName.customer_name ?? byName.name };
}

async function ensureCustomer(
  cfg: ErpConfig,
  customerName: string,
  email: string | null,
  phone: string | null,
  erpnextCompany: string,
  customerGroup?: string | null,
): Promise<string> {
  const displayName = customerName.trim() || "Guest";
  const canonicalMobile = phone ? canonicalPhoneForErpCustomerId(phone) : null;
  if (phone?.trim() && !canonicalMobile) {
    console.warn(
      `[ERPNext] Could not normalize customer mobile "${phone.trim()}" to 10-digit 0… format; creating customer without mobile_no`,
    );
  }

  // 1. Phone is primary — same name can map to different customers per number
  if (phone?.trim()) {
    const existing = await findErpCustomerByPhone(cfg, phone);
    if (existing) {
      console.log(`[ERPNext] Found existing customer by phone → "${existing.name}" (display: "${displayName}")`);
      return syncExistingErpCustomer(cfg, existing, displayName, canonicalMobile);
    }
  }

  // 2. No phone on order — fall back to legacy name match (guest / missing contact)
  if (!phone?.trim()) {
    const encoded = encodeURIComponent(displayName);
    const byName = await erpnextGet<{ name: string }>(cfg, `/api/resource/Customer/${encoded}`);
    if (byName) return byName.name;
  }

  // 3. Create — use canonical phone as ERP document name when available
  const erpCustomerId = canonicalMobile ?? displayName;
  const res = await fetch(`${cfg.baseUrl}/api/resource/Customer`, {
    method: "POST",
    headers: authHeaders(cfg),
    body: JSON.stringify({
      doctype: "Customer",
      ...(canonicalMobile ? { name: canonicalMobile } : {}),
      customer_name: displayName,
      customer_type: "Individual",
      // New ERP customers only. Never PATCH customer_group from OS loyalty.
      customer_group: customerGroup?.trim() || "Individual",
      territory: "All Territories",
      default_company: erpnextCompany,
      custom_total_purchasing_value: 0,
      ...(email ? { email_id: email } : {}),
      ...(canonicalMobile ? { mobile_no: canonicalMobile } : {}),
    }),
  });

  if (res.status === 409) {
    if (phone?.trim()) {
      const raced = await findErpCustomerByPhone(cfg, phone);
      if (raced) {
        return syncExistingErpCustomer(cfg, raced, displayName, canonicalMobile);
      }
    }
    console.log(`[ERPNext] Customer "${erpCustomerId}" already exists — skipping create`);
    return erpCustomerId;
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ERPNext POST /api/resource/Customer [${res.status}]: ${text.slice(0, 500)}`);
  }

  return erpCustomerId;
}

async function createPrepaidPaymentEntry(
  cfg: ErpConfig,
  invoiceName: string,
  company: string,
  customerName: string,
  debitTo: string,
  totalAmount: number,
  dateStr: string,
  mopName: string,
  totalGuard?: { shopifyTotal: number; erpGrandTotal?: number | null | undefined },
): Promise<void> {
  const resolvedMopName = resolveBankTransferMopName(mopName, { envValue: null });
  await retryTransientErpOperation(`prepaid PE ${invoiceName}`, async () => {
    const invoice = await erpnextGet<{ outstanding_amount: number; grand_total?: number }>(
      cfg,
      `/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}`,
    );
    if (invoice && invoice.outstanding_amount <= 0) {
      console.log(`[ERPNext] Sales Invoice ${invoiceName} already fully paid — skipping prepaid PE`);
      return;
    }

    const mop = await erpnextGet<{
      name: string;
      accounts: Array<{ company: string; default_account: string }>;
    }>(cfg, `/api/resource/Mode%20of%20Payment/${encodeURIComponent(resolvedMopName)}`);

    const paidTo = mop?.accounts?.find((a) => a.company === company)?.default_account;
    if (!paidTo) {
      throw new Error(`No account mapped for "${resolvedMopName}" mode of payment under company "${company}"`);
    }

    let amount = totalAmount;
    if (totalGuard) {
      const erpGrand =
        totalGuard.erpGrandTotal != null && Number.isFinite(Number(totalGuard.erpGrandTotal))
          ? Number(totalGuard.erpGrandTotal)
          : Number(invoice?.grand_total);
      amount = resolveShopifyPrepaidPeAmount({
        shopifyTotal: totalGuard.shopifyTotal,
        erpGrandTotal: erpGrand,
        outstandingAmount: invoice?.outstanding_amount,
      });
    } else if (invoice?.outstanding_amount && invoice.outstanding_amount > 0) {
      amount = Math.min(totalAmount, invoice.outstanding_amount);
    }

    const pe = await erpnextPost<{ name: string }>(cfg, "/api/resource/Payment Entry", {
      doctype: "Payment Entry",
      payment_type: "Receive",
      company,
      posting_date: dateStr,
      mode_of_payment: mop!.name,
      party_type: "Customer",
      party: customerName,
      paid_from: debitTo,
      paid_to: paidTo,
      reference_no: invoiceName,
      reference_date: dateStr,
      paid_amount: amount,
      received_amount: amount,
      source_exchange_rate: 1,
      target_exchange_rate: 1,
      references: [
        {
          reference_doctype: "Sales Invoice",
          reference_name: invoiceName,
          allocated_amount: amount,
        },
      ],
      docstatus: 1,
    });

    console.log(`[ERPNext] Payment Entry ${pe.name} created for Sales Invoice ${invoiceName} (${resolvedMopName})`);
  });
}

function detectDeliveryMop(
  cfg: ErpConfig,
  paymentGatewayPrimary: string | null,
  paymentGatewayNames: string[],
): string | null {
  const gateways = [paymentGatewayPrimary, ...paymentGatewayNames]
    .map((g) => g?.toLowerCase().trim() ?? "")
    .filter(Boolean);

  if (gateways.some((g) => g.includes("cash on delivery") || g === "cod")) {
    return cfg.codMop;
  }
  if (gateways.some((g) => g.includes("card payment on delivery") || g.includes("card on delivery") || g.includes("card_on_delivery"))) {
    return cfg.cardDeliveryMop;
  }
  if (gateways.some((g) => g === "cash" || g === "manual")) {
    return cfg.cashMop;
  }
  return null;
}

/** Resolve ERP Mode of Payment from Vault order payment gateways (invoice-complete default). */
export function resolveOrderPaymentMop(
  cfg: ErpConfig,
  paymentGatewayPrimary: string | null,
  paymentGatewayNames: string[],
  options?: { courierServiceName?: string | null },
): string | null {
  const gateways = [paymentGatewayPrimary, ...paymentGatewayNames].filter(Boolean) as string[];
  const resolved =
    detectDeliveryMop(cfg, paymentGatewayPrimary, paymentGatewayNames) ??
    resolvePrepaidMop(cfg, gateways) ??
    resolveErpPaymentType(cfg, gateways);

  // Citypak courier collections clear through the City Pak MOP when configured.
  // Keep prepaid / card / bank mappings; only remap COD/cash (or unresolved COD-like) collections.
  const citypakMop = cfg.citypakMop?.trim();
  if (
    citypakMop &&
    isCitypakCourier(options?.courierServiceName) &&
    (!resolved || resolved === cfg.codMop || resolved === cfg.cashMop)
  ) {
    return citypakMop;
  }

  return resolved;
}

export type CreateDeliveryPaymentEntryOptions = {
  /** Explicit ERP Mode of Payment name (finance invoice-complete / PE retry). */
  mopNameOverride?: string;
  /** When true, throw if no MOP / SI / credentials (invoice complete / explicit retry). */
  requireMop?: boolean;
  /** Partial PE amount (split payments). Capped to SI outstanding. */
  paidAmount?: number;
  /** Payment Entry reference_no for idempotency (defaults to SI name). */
  referenceNo?: string;
  /** Require the requested partial amount to match available SI outstanding exactly. */
  requireExactAmount?: boolean;
  /** ERP User to stamp as Payment Entry owner (person who marked the invoice). */
  owner?: string;
};

export type CreateDeliveryPaymentEntryResult = {
  outcome: "created" | "already_paid" | "skipped";
  paymentEntryName?: string;
};

/** Map rider/OS delivery payment method → ERP Mode of Payment name. */
export function mapDeliveryPaymentMethodToMop(
  cfg: ErpConfig,
  method: "cod" | "bank_transfer" | "card" | "already_paid",
  options?: { courierServiceName?: string | null },
): string | null {
  const citypakMop = cfg.citypakMop?.trim() || null;
  const useCitypak =
    Boolean(citypakMop) && isCitypakCourier(options?.courierServiceName);

  switch (method) {
    case "cod":
      if (useCitypak) return citypakMop;
      return cfg.codMop || cfg.cashMop || null;
    case "card":
      return cfg.cardDeliveryMop || null;
    case "bank_transfer":
      return cfg.bankTransferMop || null;
    case "already_paid":
      return cfg.cashMop || cfg.codMop || null;
    default:
      return null;
  }
}

function isUsableErpInvoiceId(value: string | null | undefined): value is string {
  const id = value?.trim();
  return Boolean(id && id !== "pending" && id !== "pending_approval");
}

/** Exported for unit tests — true when erpnextInvoiceId can be used for direct SI fetch. */
export function isUsableErpSalesInvoiceId(value: string | null | undefined): boolean {
  return isUsableErpInvoiceId(value);
}

type SalesInvoicePaymentTarget = {
  name: string;
  outstanding_amount: number;
  grand_total?: number;
  debit_to: string;
  customer: string;
};

const SALES_INVOICE_PAYMENT_FIELDS = encodeURIComponent(
  JSON.stringify(["name", "outstanding_amount", "grand_total", "debit_to", "customer"]),
);

async function fetchSalesInvoicePaymentTarget(
  cfg: ErpConfig,
  invoiceName: string,
): Promise<SalesInvoicePaymentTarget | null> {
  return (
    (await erpnextGet<SalesInvoicePaymentTarget>(
      cfg,
      `/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}?fields=${SALES_INVOICE_PAYMENT_FIELDS}`,
    )) ?? null
  );
}

/**
 * Find the SI to allocate a Receive PE against.
 * Cosmo ERP-native invoices have blank po_no — SI name is order.name / erpnextInvoiceId.
 */
async function findSubmittedSalesInvoiceForPayment(
  cfg: ErpConfig,
  company: string,
  order: {
    name: string | null;
    shopifyOrderId?: string | null;
    sourceName?: string | null;
    erpnextInvoiceId?: string | null;
  },
): Promise<SalesInvoicePaymentTarget | null> {
  const tried = new Set<string>();
  const tryName = async (value: string | null | undefined) => {
    const name = value?.trim();
    if (!name || tried.has(name)) return null;
    tried.add(name);
    return fetchSalesInvoicePaymentTarget(cfg, name);
  };

  if (isUsableErpInvoiceId(order.erpnextInvoiceId)) {
    const byId = await tryName(order.erpnextInvoiceId);
    if (byId) return byId;
  }

  const byName = await tryName(order.name);
  if (byName) return byName;

  const orderPoNo = (order.name ?? order.shopifyOrderId ?? "").slice(0, 140);
  if (!orderPoNo) return null;

  const filters = encodeURIComponent(
    JSON.stringify([
      ["po_no", "=", orderPoNo],
      ["company", "=", company],
      ["docstatus", "=", "1"],
    ]),
  );
  const list = await erpnextGet<SalesInvoicePaymentTarget[]>(
    cfg,
    `/api/resource/Sales Invoice?filters=${filters}&fields=${SALES_INVOICE_PAYMENT_FIELDS}&limit=1`,
  );
  return list?.[0] ?? null;
}

async function listReceivePaymentEntriesForInvoice(
  cfg: ErpConfig,
  invoiceName: string,
): Promise<Array<{ name: string; paid_amount?: number; mode_of_payment?: string | null }>> {
  try {
    const filters = encodeURIComponent(
      JSON.stringify([
        ["docstatus", "=", 1],
        ["payment_type", "=", "Receive"],
        ["Payment Entry Reference", "reference_doctype", "=", "Sales Invoice"],
        ["Payment Entry Reference", "reference_name", "=", invoiceName],
      ]),
    );
    const fields = encodeURIComponent(JSON.stringify(["name", "paid_amount", "mode_of_payment"]));
    const rows = await erpnextGet<
      Array<{ name: string; paid_amount?: number; mode_of_payment?: string | null }>
    >(
      cfg,
      `/api/resource/Payment Entry?filters=${filters}&fields=${fields}&limit_page_length=50`,
    );
    return rows ?? [];
  } catch (err) {
    console.error("[ERPNext] Payment Entry list for invoice failed:", err);
    return [];
  }
}

async function findExistingReceivePaymentEntry(
  cfg: ErpConfig,
  invoiceName: string,
  orderId?: string,
): Promise<string | null> {
  if (orderId) {
    const stored = await prisma.orderPaymentEntry.findFirst({
      where: { orderId, paymentType: "Receive" },
      select: { paymentEntryId: true },
    });
    const storedName = stored?.paymentEntryId?.trim();
    if (storedName) return storedName;
  }

  const rows = await listReceivePaymentEntriesForInvoice(cfg, invoiceName);
  return rows[0]?.name?.trim() || null;
}

/** Adopt a manual/already-posted PE that matches a split line amount (and MOP when known). */
async function findExistingReceivePaymentEntryMatchingAmount(
  cfg: ErpConfig,
  invoiceName: string,
  amount: number,
  mopName?: string | null,
): Promise<string | null> {
  if (!(amount > 0) || !Number.isFinite(amount)) return null;
  const rows = await listReceivePaymentEntriesForInvoice(cfg, invoiceName);
  const mop = mopName?.trim().toLowerCase() || null;
  const amountMatch = rows.filter(
    (row) => Math.abs(Number(row.paid_amount ?? 0) - amount) <= 0.005,
  );
  if (amountMatch.length === 0) return null;
  if (mop) {
    const mopMatch = amountMatch.find(
      (row) => (row.mode_of_payment ?? "").trim().toLowerCase() === mop,
    );
    if (mopMatch?.name?.trim()) return mopMatch.name.trim();
  }
  return amountMatch[0]?.name?.trim() || null;
}

export async function createDeliveryPaymentEntry(
  order: {
    id?: string;
    name: string | null;
    shopifyOrderId: string;
    sourceName: string | null;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    erpnextInvoiceId?: string | null;
    courierServiceName?: string | null;
  },
  location: LocationWithErpInstance,
  completedAt: Date,
  options?: CreateDeliveryPaymentEntryOptions,
): Promise<CreateDeliveryPaymentEntryResult> {
  return retryTransientErpOperation("delivery PE", () =>
    createDeliveryPaymentEntryOnce(order, location, completedAt, options),
  );
}

async function createDeliveryPaymentEntryOnce(
  order: {
    id?: string;
    name: string | null;
    shopifyOrderId: string;
    sourceName: string | null;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    erpnextInvoiceId?: string | null;
    courierServiceName?: string | null;
  },
  location: LocationWithErpInstance,
  completedAt: Date,
  options?: CreateDeliveryPaymentEntryOptions,
): Promise<CreateDeliveryPaymentEntryResult> {
  const requireStrict = Boolean(options?.requireMop || options?.mopNameOverride);
  const cfg = getErpConfig(location.erpnextInstance);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    if (requireStrict) {
      throw new Error("ERPNext credentials are not configured for this location");
    }
    return { outcome: "skipped" };
  }
  if (!location.erpnextCompany) {
    if (requireStrict) {
      throw new Error("ERPNext company is not configured for this location");
    }
    return { outcome: "skipped" };
  }

  const isErpOrder = order.sourceName?.startsWith("erpnext") ?? false;

  let mopName: string | null = options?.mopNameOverride?.trim() || null;
  if (!mopName) {
    mopName = resolveOrderPaymentMop(cfg, order.paymentGatewayPrimary, order.paymentGatewayNames, {
      courierServiceName: order.courierServiceName,
    });
    if (!mopName && isErpOrder) {
      mopName = isCitypakCourier(order.courierServiceName) && cfg.citypakMop.trim()
        ? cfg.citypakMop.trim()
        : cfg.codMop || null;
    }
  }
  if (!mopName) {
    if (options?.mopNameOverride) {
      throw new Error(`ERPNext Mode of Payment "${options.mopNameOverride}" is not configured`);
    }
    if (options?.requireMop) {
      throw new Error("No ERP payment mode matched for this order's payment method");
    }
    console.log(`[ERPNext] No delivery MOP matched for order ${order.name} — skipping PE`);
    return { outcome: "skipped" };
  }
  mopName = resolveBankTransferMopName(mopName, { envValue: null });

  const invoice = await findSubmittedSalesInvoiceForPayment(cfg, location.erpnextCompany, order);

  if (!invoice) {
    const label = order.erpnextInvoiceId ?? order.name ?? order.shopifyOrderId;
    if (requireStrict) {
      throw new Error(`No submitted Sales Invoice found for order "${label}"`);
    }
    console.warn(`[ERPNext] No submitted Sales Invoice for "${label}" — skipping delivery PE`);
    return { outcome: "skipped" };
  }

  if (options?.paidAmount == null) {
    const existingPe = await findExistingReceivePaymentEntry(cfg, invoice.name, order.id);
    if (existingPe) {
      console.log(
        `[ERPNext] Sales Invoice ${invoice.name} already has Payment Entry ${existingPe} — skipping a second PE`,
      );
      return { outcome: "already_paid", paymentEntryName: existingPe };
    }
  }

  if (invoice.outstanding_amount <= 0) {
    if (options?.requireExactAmount) {
      throw new Error(
        `Sales Invoice ${invoice.name} is already paid before all split Payment Entries were created`,
      );
    }
    console.log(`[ERPNext] Sales Invoice ${invoice.name} already fully paid — skipping delivery PE`);
    return { outcome: "already_paid" };
  }

  const requested =
    options?.paidAmount != null && Number.isFinite(options.paidAmount) && options.paidAmount > 0
      ? options.paidAmount
      : invoice.outstanding_amount;

  // Split lines: if finance already posted this leg in ERP (manual PE), adopt it instead of failing.
  if (options?.paidAmount != null && options.paidAmount > 0) {
    const matchingPe = await findExistingReceivePaymentEntryMatchingAmount(
      cfg,
      invoice.name,
      options.paidAmount,
      mopName,
    );
    if (matchingPe) {
      console.log(
        `[ERPNext] Sales Invoice ${invoice.name} already has matching Payment Entry ${matchingPe} for ${options.paidAmount.toFixed(2)} — adopting`,
      );
      return { outcome: "already_paid", paymentEntryName: matchingPe };
    }
  }

  if (options?.requireExactAmount && requested > invoice.outstanding_amount + 0.005) {
    throw new Error(
      `Split payment amount ${requested.toFixed(2)} exceeds Sales Invoice ${invoice.name} outstanding ${invoice.outstanding_amount.toFixed(2)}`,
    );
  }
  const amount = Math.min(requested, invoice.outstanding_amount);
  if (amount <= 0) {
    return { outcome: "already_paid" };
  }

  const mop = await erpnextGet<{
    name: string;
    accounts: Array<{ company: string; default_account: string }>;
  }>(cfg, `/api/resource/Mode%20of%20Payment/${encodeURIComponent(mopName)}`);

  if (!mop) throw new Error(`ERPNext Mode of Payment "${mopName}" not found`);

  const paidTo = mop.accounts.find((a) => a.company === location.erpnextCompany)?.default_account;
  if (!paidTo) throw new Error(`No account mapped for "${mopName}" under company "${location.erpnextCompany}"`);

  const dateStr = toDateStr(completedAt);
  const referenceNo = options?.referenceNo?.trim() || invoice.name;
  const peFields: DeliveryPaymentEntryFields = {
    payment_type: "Receive",
    company: location.erpnextCompany,
    posting_date: dateStr,
    mode_of_payment: mop.name,
    party_type: "Customer",
    party: invoice.customer,
    paid_from: invoice.debit_to,
    paid_to: paidTo,
    reference_no: referenceNo,
    reference_date: dateStr,
    paid_amount: amount,
    received_amount: amount,
    source_exchange_rate: 1,
    target_exchange_rate: 1,
    references: [
      {
        reference_doctype: "Sales Invoice",
        reference_name: invoice.name,
        allocated_amount: amount,
      },
    ],
  };
  const owner = options?.owner?.trim() || "";
  let paymentEntryName = "";
  let stampedOwner = false;
  if (owner) {
    try {
      const saved = await erpnextMethod(
        cfg,
        "/api/method/cosmo_save_doc",
        buildOwnedPaymentEntryCall({ owner, fields: peFields }),
      );
      paymentEntryName = paymentEntryNameFromSaveDoc(saved);
      if (!paymentEntryName) {
        throw new Error("ERP did not return a Payment Entry number");
      }
      stampedOwner = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!shouldFallbackPaymentEntryOwner(message)) throw err;
      console.warn(
        `[ERPNext] Payment Entry owner ${owner} was not stamped (${message}). Creating under the API user.`,
      );
    }
  }
  if (!paymentEntryName) {
    const pe = await erpnextPost<{ name: string }>(
      cfg,
      "/api/resource/Payment Entry",
      buildResourcePaymentEntryBody(peFields),
    );
    paymentEntryName = pe.name;
  }

  console.log(
    `[ERPNext] Delivery PE ${paymentEntryName} created for Sales Invoice ${invoice.name} (${mopName}, ${amount}${stampedOwner ? `, owner ${owner}` : ""})`,
  );
  return { outcome: "created", paymentEntryName };
}

/**
 * Create ERP Payment Entry/Entries for a delivery payment.
 * Split payments → one partial PE per line (cash + card etc against the same SI).
 * Single-method / no lines → one full PE (existing behaviour).
 */
export async function syncOrderDeliveryPaymentEntriesToErp(
  order: {
    id: string;
    name: string | null;
    shopifyOrderId: string;
    sourceName: string | null;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    erpnextInvoiceId?: string | null;
    courierServiceName?: string | null;
  },
  location: LocationWithErpInstance,
  completedAt: Date,
  options?: {
    requireMop?: boolean;
    /** Force a single full PE with this MOP (finance override / legacy retry). Ignored for split payments. */
    mopNameOverride?: string;
    /** Remaining cash from a KOKO/Bank + Cash split. */
    paidAmount?: number;
    /** ERP User to stamp as Payment Entry owner. */
    owner?: string;
  },
): Promise<CreateDeliveryPaymentEntryResult> {
  const payment = await prisma.deliveryPayment.findUnique({
    where: { orderId: order.id },
    include: { lines: { orderBy: { sortOrder: "asc" } } },
  });

  const isSplit = Boolean(payment?.lines && payment.lines.length > 1);

  // Explicit finance MOP override posts one PE for remaining outstanding (non-split only).
  if (!isSplit && options?.mopNameOverride?.trim()) {
    return createDeliveryPaymentEntry(order, location, completedAt, {
      mopNameOverride: options.mopNameOverride,
      requireMop: options?.requireMop,
      paidAmount: options?.paidAmount,
      owner: options?.owner,
    });
  }

  if (!payment?.lines?.length) {
    return createDeliveryPaymentEntry(order, location, completedAt, {
      requireMop: options?.requireMop,
      mopNameOverride: options?.mopNameOverride,
      paidAmount: options?.paidAmount,
      owner: options?.owner,
    });
  }

  if (payment.lines.length === 1) {
    const line = payment.lines[0];
    if (line.erpPaymentEntryName) {
      return { outcome: "already_paid", paymentEntryName: line.erpPaymentEntryName };
    }
    const cfg = getErpConfig(location.erpnextInstance);
    const mopName =
      options?.mopNameOverride?.trim() ||
      mapDeliveryPaymentMethodToMop(cfg, line.paymentMethod, {
        courierServiceName: order.courierServiceName,
      });
    const result = await createDeliveryPaymentEntry(order, location, completedAt, {
      mopNameOverride: mopName ?? undefined,
      requireMop: options?.requireMop,
      paidAmount: Number(line.amount),
      referenceNo: `OS-DP-${line.id}`,
      owner: options?.owner,
    });
    if (result.outcome === "created" && result.paymentEntryName) {
      await prisma.deliveryPaymentLine.update({
        where: { id: line.id },
        data: { erpPaymentEntryName: result.paymentEntryName },
      });
    }
    return result;
  }

  const cfg = getErpConfig(location.erpnextInstance);
  let createdCount = 0;
  let alreadyPaidCount = 0;
  let lastPeName: string | undefined;

  for (const line of payment.lines) {
    if (line.erpPaymentEntryName) {
      alreadyPaidCount += 1;
      lastPeName = line.erpPaymentEntryName;
      continue;
    }

    const mopName = mapDeliveryPaymentMethodToMop(cfg, line.paymentMethod, {
      courierServiceName: order.courierServiceName,
    });
    if (!mopName) {
      if (options?.requireMop) {
        throw new Error(
          `No ERP Mode of Payment mapped for delivery method "${line.paymentMethod}"`,
        );
      }
      console.log(
        `[ERPNext] No MOP for split line ${line.paymentMethod} on order ${order.name} — skipping`,
      );
      continue;
    }

    const result = await createDeliveryPaymentEntry(order, location, completedAt, {
      mopNameOverride: mopName,
      requireMop: options?.requireMop,
      paidAmount: Number(line.amount),
      referenceNo: `OS-DP-${line.id}`,
      owner: options?.owner,
    });

    if (result.outcome === "created") {
      createdCount += 1;
      lastPeName = result.paymentEntryName;
      if (result.paymentEntryName) {
        await prisma.deliveryPaymentLine.update({
          where: { id: line.id },
          data: { erpPaymentEntryName: result.paymentEntryName },
        });
      }
    } else if (result.outcome === "already_paid") {
      alreadyPaidCount += 1;
    } else if (options?.requireMop) {
      throw new Error(`ERP payment entry was skipped for method "${line.paymentMethod}"`);
    }
  }

  if (createdCount > 0) {
    return { outcome: "created", paymentEntryName: lastPeName };
  }
  if (alreadyPaidCount > 0) {
    return { outcome: "already_paid", paymentEntryName: lastPeName };
  }
  if (options?.requireMop) {
    throw new Error("No ERP payment entries were created for split delivery payment");
  }
  return { outcome: "skipped" };
}

function splitLineMopName(
  cfg: ErpConfig,
  paymentMethod: string,
): string {
  if (paymentMethod === APPROVAL_SPLIT_KOKO) return cfg.kokoMop.trim();
  if (paymentMethod === APPROVAL_SPLIT_BANK_TRANSFER) return cfg.bankTransferMop.trim();
  if (paymentMethod === APPROVAL_SPLIT_MINTPAY) return cfg.mintpayMop.trim();
  if (paymentMethod === APPROVAL_SPLIT_CARD) return cfg.cardDeliveryMop.trim();
  if (paymentMethod === APPROVAL_SPLIT_CASH) return cfg.cashMop.trim();
  return "";
}

export type SyncApprovalSplitPaymentPhase = "intake" | "invoice_complete";

/**
 * Create one ERP PE per split approval line (KOKO/Bank/Card/Cash pairs).
 * Intake: prepaid legs only (Cash deferred; Cash + Card skipped entirely).
 * Invoice complete: remaining legs — Cash + Card posts both Card and Cash PEs.
 * Persisting each PE name makes retries safe when the first leg succeeds and the second fails.
 */
export async function syncApprovalSplitPaymentEntriesToErp(
  approval: {
    id: string;
    kokoReference: string | null;
    paymentLines: Array<{
      id: string;
      paymentMethod: string;
      amount: { toString(): string } | string | number;
      erpPaymentEntryName: string | null;
    }>;
  },
  order: {
    name: string | null;
    shopifyOrderId: string;
    sourceName: string | null;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    erpnextInvoiceId?: string | null;
    totalPrice: { toString(): string } | string | number;
  },
  location: LocationWithErpInstance,
  approvedAt: Date,
  options?: {
    phase?: SyncApprovalSplitPaymentPhase;
    owner?: string;
    /** Optional cash MOP override for deferred cash leg at invoice complete. */
    cashMopOverride?: string;
  },
): Promise<CreateDeliveryPaymentEntryResult> {
  if (
    approval.paymentLines.length !== 2 ||
    approval.paymentLines.some((line) => !isApprovalSplitPaymentMethod(line.paymentMethod))
  ) {
    throw new Error(
      "Split payment approval must contain two lines from KOKO, Bank Transfer, Mintpay, Card, or Cash",
    );
  }
  if (
    splitIncludesKoko(approval.paymentLines.map((line) => line.paymentMethod)) &&
    !approval.kokoReference?.trim()
  ) {
    throw new Error("KOKO reference number is required for split payment approval");
  }

  const validationError = validateApprovalSplitAmounts({
    lines: approval.paymentLines.map((line) => ({
      paymentMethod: line.paymentMethod,
      amount: Number(line.amount),
    })),
    invoiceTotal: Number(order.totalPrice),
  });
  if (validationError) throw new Error(validationError);

  const phase: SyncApprovalSplitPaymentPhase = options?.phase ?? "intake";
  const cfg = getErpConfig(location.erpnextInstance);
  const orderedLines = sortApprovalSplitLines(approval.paymentLines);
  let createdCount = 0;
  let lastPaymentEntryName: string | undefined;
  const methods = approval.paymentLines.map((line) => line.paymentMethod);
  const collectCashAtDelivery = splitIncludesCash(methods);
  const doorCollection = isDoorCollectionSplitPair(methods);

  // Cash + Card: both collected after delivery — no intake PEs.
  if (doorCollection && phase === "intake") {
    return { outcome: "skipped" };
  }

  for (const line of orderedLines) {
    if (line.erpPaymentEntryName) continue;
    if (
      phase === "intake" &&
      line.paymentMethod === APPROVAL_SPLIT_CASH &&
      collectCashAtDelivery
    ) {
      // Cash is collected by rider / CityPak. PE waits for finance invoice complete.
      continue;
    }
    const mopName =
      line.paymentMethod === APPROVAL_SPLIT_CASH && options?.cashMopOverride?.trim()
        ? options.cashMopOverride.trim()
        : splitLineMopName(cfg, line.paymentMethod);
    if (!mopName) {
      throw new Error(
        `${approvalSplitLineLabel(line.paymentMethod)} ERP payment mode is not configured`,
      );
    }

    const result = await createDeliveryPaymentEntry(order, location, approvedAt, {
      mopNameOverride: mopName,
      requireMop: true,
      requireExactAmount: true,
      paidAmount: Number(line.amount),
      referenceNo:
        line.paymentMethod === APPROVAL_SPLIT_KOKO
          ? approval.kokoReference!.trim()
          : `OS-OPA-${line.id}`,
      ...(options?.owner ? { owner: options.owner } : {}),
    });
    // created = new PE; already_paid = adopt manual/existing PE that matches this leg.
    if (
      (result.outcome !== "created" && result.outcome !== "already_paid") ||
      !result.paymentEntryName
    ) {
      throw new Error(`ERP Payment Entry was not created for split ${line.paymentMethod} line`);
    }

    await prisma.approvalPaymentLine.update({
      where: { id: line.id },
      data: { erpPaymentEntryName: result.paymentEntryName },
    });
    if (result.outcome === "created") createdCount += 1;
    lastPaymentEntryName = result.paymentEntryName;
  }

  return {
    outcome: createdCount > 0 ? "created" : "already_paid",
    paymentEntryName: lastPaymentEntryName,
  };
}

/** Exported for unit tests — paid returns must not update outstanding only on the return SI. */
export function creditNoteUpdateOutstandingForSelf(): 0 {
  return 0;
}

/** LKR cents tolerance when comparing ERP SI grand_total to Shopify order total. */
export const ERP_SHOPIFY_TOTAL_TOLERANCE_LKR = 0.05;

/**
 * Null when ERP SI total matches Shopify charged total.
 * Used to refuse Payment Entries that would book inflated cash after coupon/discount wipe.
 */
export function erpSiShopifyTotalMismatch(
  erpGrandTotal: number,
  shopifyTotal: number,
  tolerance = ERP_SHOPIFY_TOTAL_TOLERANCE_LKR,
): string | null {
  const erp = Number(erpGrandTotal);
  const shop = Number(shopifyTotal);
  if (!Number.isFinite(erp) || !Number.isFinite(shop)) {
    return `ERP SI grand_total (${String(erpGrandTotal)}) or Shopify total (${String(shopifyTotal)}) is not a number`;
  }
  if (Math.abs(erp - shop) <= tolerance) return null;
  return `ERP SI grand_total ${erp.toFixed(2)} ≠ Shopify total ${shop.toFixed(2)}`;
}

/**
 * Prepaid PE amount must follow Shopify charged total when known — never ERP grand_total alone.
 * Throws when SI total drifted (e.g. Validate Coupon wiped header discount_amount).
 */
export function resolveShopifyPrepaidPeAmount(input: {
  shopifyTotal: number;
  erpGrandTotal: number;
  outstandingAmount?: number | null;
}): number {
  const mismatch = erpSiShopifyTotalMismatch(input.erpGrandTotal, input.shopifyTotal);
  if (mismatch) {
    throw new Error(
      `[ERPNext] Refusing PE — ${mismatch}. Fix SI discount/coupon before creating Payment Entry.`,
    );
  }
  const shop = Number(input.shopifyTotal) || 0;
  const outstanding = input.outstandingAmount;
  if (outstanding != null && Number(outstanding) > 0) {
    return Math.min(shop, Number(outstanding));
  }
  return shop;
}

export type EnsureErpnextCreditNoteResult = {
  creditNoteName: string;
  originalInvoiceName: string;
  originalStatus: string;
  created: boolean;
};

type OriginalSiForCreditNote = {
  name: string;
  customer: string;
  debit_to: string;
  grand_total: number;
  status?: string | null;
  company?: string;
  set_warehouse?: string | null;
  update_stock?: number | null;
  custom_payment_type?: string | null;
  custom_merchant_coupon_code?: string | null;
  items: Array<{
    name?: string | null;
    item_code: string;
    item_name?: string;
    description?: string;
    qty: number;
    rate: number;
    income_account?: string;
    expense_account?: string;
    cost_center?: string;
    uom?: string;
    warehouse?: string | null;
    batch_no?: string | null;
  }>;
  taxes?: Array<{
    charge_type?: string | null;
    account_head: string;
    description?: string | null;
    included_in_print_rate?: number | null;
    cost_center?: string | null;
    rate?: number | null;
    tax_amount: number;
  }>;
};

async function resolveOriginalSalesInvoiceName(
  cfg: ErpConfig,
  order: { name: string | null; orderNumber: string | null; erpnextInvoiceId?: string | null },
  company: string,
): Promise<{ originalSiName: string; orderName: string }> {
  const orderName = order.name ?? order.orderNumber;
  if (!orderName) throw new Error("[ERPNext] credit note: order has no name");

  if (isUsableErpInvoiceId(order.erpnextInvoiceId)) {
    return { originalSiName: order.erpnextInvoiceId.trim(), orderName };
  }

  const filters = encodeURIComponent(
    JSON.stringify([
      ["po_no", "=", orderName],
      ["company", "=", company],
      ["docstatus", "=", "1"],
      ["is_return", "=", 0],
    ]),
  );
  const fields = encodeURIComponent(JSON.stringify(["name"]));
  const list = await erpnextGet<Array<{ name: string }>>(
    cfg,
    `/api/resource/Sales Invoice?filters=${filters}&fields=${fields}&limit=1`,
  );
  if (!list || list.length === 0) {
    throw new Error(`[ERPNext] credit note: no submitted SI found for po_no="${orderName}"`);
  }
  return { originalSiName: list[0].name, orderName };
}

async function listSubmittedReturnSisAgainst(
  cfg: ErpConfig,
  originalSiName: string,
): Promise<string[]> {
  const filters = encodeURIComponent(
    JSON.stringify([
      ["return_against", "=", originalSiName],
      ["docstatus", "=", 1],
      ["is_return", "=", 1],
    ]),
  );
  const fields = encodeURIComponent(JSON.stringify(["name"]));
  const list = await erpnextGet<Array<{ name: string }>>(
    cfg,
    `/api/resource/Sales Invoice?filters=${filters}&fields=${fields}&limit_page_length=20`,
  );
  return (list ?? []).map((row) => row.name).filter(Boolean);
}

async function fetchSalesInvoiceStatus(
  cfg: ErpConfig,
  invoiceName: string,
): Promise<{ status: string; customer: string; debit_to: string; company: string; grand_total: number } | null> {
  const doc = await erpnextGet<{
    status?: string | null;
    customer: string;
    debit_to: string;
    company: string;
    grand_total: number;
  }>(cfg, `/api/resource/Sales Invoice/${encodeURIComponent(invoiceName)}`);
  if (!doc) return null;
  return {
    status: doc.status?.trim() || "",
    customer: doc.customer,
    debit_to: doc.debit_to,
    company: doc.company,
    grand_total: doc.grand_total,
  };
}

/**
 * Best-effort: allocate return SI against original so status becomes Credit Note Issued
 * (needed on newer ERPNext when return alone leaves original Paid).
 */
async function tryReconcileCreditNoteAgainstOriginal(
  cfg: ErpConfig,
  input: {
    company: string;
    customer: string;
    debitTo: string;
    originalSiName: string;
    creditNoteName: string;
    amount: number;
  },
): Promise<void> {
  const amount = Math.abs(Number(input.amount) || 0);
  if (!(amount > 0)) return;

  try {
    const pr = await erpnextPost<{ name: string }>(cfg, "/api/resource/Payment Reconciliation", {
      doctype: "Payment Reconciliation",
      company: input.company,
      party_type: "Customer",
      party: input.customer,
      receivable_payable_account: input.debitTo,
      invoices: [
        {
          invoice_type: "Sales Invoice",
          invoice_number: input.originalSiName,
          outstanding_amount: amount,
          amount,
          allocated_amount: amount,
        },
      ],
      payments: [
        {
          reference_type: "Sales Invoice",
          reference_name: input.creditNoteName,
          amount,
          allocated_amount: amount,
        },
      ],
    });

    const submitRes = await fetch(`${cfg.baseUrl}/api/method/frappe.client.submit`, {
      method: "POST",
      headers: authHeaders(cfg),
      body: JSON.stringify({ doc: { doctype: "Payment Reconciliation", name: pr.name } }),
    });
    if (!submitRes.ok) {
      const text = await submitRes.text().catch(() => "");
      console.warn(
        `[ERPNext] Payment Reconciliation submit failed for ${input.creditNoteName}: ${text.slice(0, 300)}`,
      );
    }
  } catch (err) {
    console.warn(
      `[ERPNext] Payment Reconciliation fallback failed for ${input.creditNoteName}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

async function assertOriginalCreditNoted(
  cfg: ErpConfig,
  originalSiName: string,
  creditNoteName: string,
): Promise<string> {
  let current = await fetchSalesInvoiceStatus(cfg, originalSiName);
  if (!current) {
    throw new Error(`[ERPNext] credit note: could not re-fetch original SI "${originalSiName}"`);
  }
  if (current.status.toLowerCase() === "credit note issued") {
    return current.status;
  }

  await tryReconcileCreditNoteAgainstOriginal(cfg, {
    company: current.company,
    customer: current.customer,
    debitTo: current.debit_to,
    originalSiName,
    creditNoteName,
    amount: current.grand_total,
  });

  current = await fetchSalesInvoiceStatus(cfg, originalSiName);
  if (current && current.status.toLowerCase() === "credit note issued") {
    return current.status;
  }

  throw new Error(
    `[ERPNext] Return SI ${creditNoteName} exists but original ${originalSiName} is still "${current?.status || "unknown"}" (expected Credit Note Issued). Reconcile the credit note against the invoice in ERPNext, then retry.`,
  );
}

/**
 * Create a credit note (return Sales Invoice) in ERPNext for an order whose
 * invoice_complete was reverted by a finance user. Non-fatal — caller must catch.
 */
export async function createErpnextCreditNote(
  order: {
    id: string;
    name: string | null;
    orderNumber: string | null;
    erpnextInvoiceId?: string | null;
    erpReturnSalesInvoiceIds?: string[] | null;
  },
  location: LocationWithErpInstance,
): Promise<{ creditNoteName: string }> {
  const ensured = await ensureErpnextCreditNote(order, location, {
    requireOriginalCreditNoted: false,
  });
  return { creditNoteName: ensured.creditNoteName };
}

/**
 * Ensure a submitted return SI exists against the original invoice.
 * When `requireOriginalCreditNoted` (default true), also require original status
 * Credit Note Issued — failing if the original remains Paid.
 */
export async function ensureErpnextCreditNote(
  order: {
    id: string;
    name: string | null;
    orderNumber: string | null;
    erpnextInvoiceId?: string | null;
    erpReturnSalesInvoiceIds?: string[] | null;
  },
  location: LocationWithErpInstance,
  options?: { requireOriginalCreditNoted?: boolean },
): Promise<EnsureErpnextCreditNoteResult> {
  const requireOriginalCreditNoted = options?.requireOriginalCreditNoted !== false;
  const cfg = getErpConfig(location.erpnextInstance);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    throw new Error("[ERPNext] ensureErpnextCreditNote: ERP credentials not configured");
  }
  if (!location.erpnextCompany) {
    throw new Error("[ERPNext] ensureErpnextCreditNote: location has no erpnextCompany");
  }

  const { originalSiName, orderName } = await resolveOriginalSalesInvoiceName(
    cfg,
    order,
    location.erpnextCompany,
  );

  const existingOs = (order.erpReturnSalesInvoiceIds ?? []).map((v) => v.trim()).filter(Boolean);
  let creditNoteName = existingOs[0] ?? null;
  let created = false;

  if (!creditNoteName) {
    const existingErp = await listSubmittedReturnSisAgainst(cfg, originalSiName);
    creditNoteName = existingErp[0] ?? null;
  }

  if (!creditNoteName) {
    const originalSi = await erpnextGet<OriginalSiForCreditNote>(
      cfg,
      `/api/resource/Sales Invoice/${encodeURIComponent(originalSiName)}`,
    );
    if (!originalSi) {
      throw new Error(`[ERPNext] ensureErpnextCreditNote: could not fetch SI "${originalSiName}"`);
    }

    const today = toDateStr(new Date());
    const fallbackWarehouse = originalSi.set_warehouse?.trim() || location.erpnextWarehouse || null;
    const returnItems = buildCreditNoteReturnItems(originalSi.items, fallbackWarehouse);
    const returnTaxes = buildCreditNoteReturnTaxes(originalSi.taxes);

    const creditNote = await erpnextPost<{ name: string }>(cfg, "/api/resource/Sales Invoice", {
      doctype: "Sales Invoice",
      is_return: 1,
      return_against: originalSiName,
      // Uncheck "Update Outstanding for Self" so paid originals flip to Credit Note Issued
      update_outstanding_for_self: creditNoteUpdateOutstandingForSelf(),
      company: location.erpnextCompany,
      customer: originalSi.customer,
      debit_to: originalSi.debit_to,
      posting_date: today,
      po_no: orderName,
      items: returnItems,
      docstatus: 1,
      disable_rounded_total: 1,
      update_stock: originalSi.update_stock ? 1 : 0,
      ...(fallbackWarehouse ? { set_warehouse: fallbackWarehouse } : {}),
      ...(returnTaxes.length ? { taxes: returnTaxes } : {}),
      ...(originalSi.custom_payment_type ? { custom_payment_type: originalSi.custom_payment_type } : {}),
      ...(originalSi.custom_merchant_coupon_code
        ? { custom_merchant_coupon_code: originalSi.custom_merchant_coupon_code }
        : {}),
    });

    creditNoteName = creditNote.name;
    created = true;
    console.log(
      `[ERPNext] Credit note ${creditNoteName} created against ${originalSiName} for order ${orderName}`,
    );
  }

  if (creditNoteName) {
    const merged = mergeErpReturnSalesInvoiceIds(existingOs, creditNoteName);
    if (
      merged.length !== existingOs.length ||
      merged.some((id, i) => id !== existingOs[i])
    ) {
      await prisma.order.update({
        where: { id: order.id },
        data: { erpReturnSalesInvoiceIds: merged },
      });
    }
  }

  if (!requireOriginalCreditNoted) {
    const statusDoc = await fetchSalesInvoiceStatus(cfg, originalSiName);
    return {
      creditNoteName,
      originalInvoiceName: originalSiName,
      originalStatus: statusDoc?.status || "",
      created,
    };
  }

  const originalStatus = await assertOriginalCreditNoted(cfg, originalSiName, creditNoteName);
  return {
    creditNoteName,
    originalInvoiceName: originalSiName,
    originalStatus,
    created,
  };
}

export const ERP_SI_CANCEL_KIND_FIELD = "custom_cancel_kind";

export function erpCancelKindLabel(kind: "customer_cancel" | "replacement"): string {
  return kind === "replacement" ? "Replacement" : "Customer Cancel";
}

/** Stamp Cosmo cancel kind on submitted SI so ERP Auto SMS can skip replacement CNs. Non-fatal. */
export async function setErpSalesInvoiceCancelKind(
  location: LocationWithErpInstance,
  invoiceName: string | null | undefined,
  kind: "customer_cancel" | "replacement",
): Promise<void> {
  const name = invoiceName?.trim();
  if (!name || name === "pending" || name === "pending_approval") return;
  const cfg = getErpConfig(location.erpnextInstance);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) return;
  const ok = await erpnextSetDocumentField(
    cfg,
    "Sales Invoice",
    name,
    ERP_SI_CANCEL_KIND_FIELD,
    erpCancelKindLabel(kind),
  );
  if (ok) {
    console.log(`[ERPNext] Set ${ERP_SI_CANCEL_KIND_FIELD}=${erpCancelKindLabel(kind)} on ${name}`);
  } else {
    console.warn(`[ERPNext] Could not set ${ERP_SI_CANCEL_KIND_FIELD} on Sales Invoice ${name}`);
  }
}

export type SalesInvoiceCancellationResult = {
  outcome: "cancelled" | "already_cancelled" | "not_found";
  invoiceName?: string;
};

export async function cancelErpnextSalesInvoice(
  orderName: string,
  location: LocationWithErpInstance,
  options?: { directInvoiceName?: string; strict?: boolean },
): Promise<SalesInvoiceCancellationResult> {
  const strict = Boolean(options?.strict);
  const cfg = getErpConfig(location.erpnextInstance);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    if (strict) {
      throw new Error("ERPNext credentials are not configured for this location");
    }
    return { outcome: "not_found" };
  }
  if (!location.erpnextCompany) {
    if (strict) {
      throw new Error("ERPNext company is not configured for this location");
    }
    return { outcome: "not_found" };
  }

  let invoiceName: string | undefined = options?.directInvoiceName?.trim() || undefined;

  if (invoiceName && isUsableErpInvoiceId(invoiceName)) {
    const encoded = encodeURIComponent(invoiceName);
    const doc = await erpnextGet<{ name: string; docstatus: number }>(
      cfg,
      `/api/resource/Sales Invoice/${encoded}`,
    );
    if (!doc) {
      if (strict) {
        throw new Error(`ERP Sales Invoice ${invoiceName} was not found`);
      }
      return { outcome: "not_found", invoiceName };
    }
    if (Number(doc.docstatus) === 2) {
      return { outcome: "already_cancelled", invoiceName: doc.name };
    }
    if (Number(doc.docstatus) !== 1) {
      if (strict) {
        throw new Error(
          `ERP Sales Invoice ${invoiceName} has unexpected docstatus ${String(doc.docstatus)}`,
        );
      }
      return { outcome: "not_found", invoiceName: doc.name };
    }
    invoiceName = doc.name;
  } else {
    // Shopify-synced orders: find the submitted SI by po_no (set when OS created the SI).
    const filters = encodeURIComponent(
      JSON.stringify([
        ["po_no", "=", orderName],
        ["company", "=", location.erpnextCompany],
        ["docstatus", "=", "1"],
      ]),
    );
    const fields = encodeURIComponent(JSON.stringify(["name"]));
    const list = await erpnextGet<Array<{ name: string }>>(
      cfg,
      `/api/resource/Sales Invoice?filters=${filters}&fields=${fields}&limit=1`,
    );

    if (!list || list.length === 0) {
      if (strict) {
        // Also check for already-cancelled SI by po_no for idempotent retries.
        const cancelledFilters = encodeURIComponent(
          JSON.stringify([
            ["po_no", "=", orderName],
            ["company", "=", location.erpnextCompany],
            ["docstatus", "=", "2"],
          ]),
        );
        const cancelledList = await erpnextGet<Array<{ name: string }>>(
          cfg,
          `/api/resource/Sales Invoice?filters=${cancelledFilters}&fields=${fields}&limit=1`,
        );
        if (cancelledList?.[0]?.name) {
          return { outcome: "already_cancelled", invoiceName: cancelledList[0].name };
        }
      }
      console.warn(`[ERPNext] No submitted Sales Invoice found for po_no="${orderName}" — skipping cancel`);
      return { outcome: "not_found" };
    }

    invoiceName = list[0].name;
  }

  const res = await fetch(`${cfg.baseUrl}/api/method/frappe.client.cancel`, {
    method: "POST",
    headers: authHeaders(cfg),
    body: JSON.stringify({ doctype: "Sales Invoice", name: invoiceName }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Idempotent: already cancelled race
    if (/already cancelled|Cannot cancel/i.test(text)) {
      const encoded = encodeURIComponent(invoiceName);
      const doc = await erpnextGet<{ name: string; docstatus: number }>(
        cfg,
        `/api/resource/Sales Invoice/${encoded}`,
      );
      if (doc && Number(doc.docstatus) === 2) {
        return { outcome: "already_cancelled", invoiceName: doc.name };
      }
    }
    throw new Error(`ERPNext cancel Sales Invoice ${invoiceName} [${res.status}]: ${text.slice(0, 500)}`);
  }

  console.log(`[ERPNext] Cancelled Sales Invoice ${invoiceName} for order ${orderName}`);
  return { outcome: "cancelled", invoiceName };
}

/** Create a Payment Entry against an existing Sales Invoice when finance marks the order paid. */
export async function syncFinanceApprovedPrepaidPaymentToERPNext(
  order: {
    name: string | null;
    shopifyOrderId: string;
    sourceName?: string | null;
    erpnextInvoiceId?: string | null;
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    financialStatus: string | null;
    /** Shopify / Cosmo charged total — PE refused when ERP SI grand_total differs. */
    totalPrice?: { toString(): string } | string | number | null;
  },
  location: LocationWithErpInstance,
  paidAt: Date,
  options?: { requirePe?: boolean },
): Promise<void> {
  if (order.financialStatus !== "paid") return;

  const requirePe = Boolean(options?.requirePe);
  const cfg = getErpConfig(location.erpnextInstance);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    if (requirePe) throw new Error("ERPNext credentials are not configured for this location");
    return;
  }
  if (!location.erpnextCompany) {
    if (requirePe) throw new Error("ERPNext company is not configured for this location");
    return;
  }

  const gateways = ([order.paymentGatewayPrimary, ...order.paymentGatewayNames] as (string | null)[])
    .filter((g): g is string => typeof g === "string" && g.length > 0);
  const mopName = resolvePrepaidMop(cfg, gateways);
  if (!mopName) {
    if (requirePe) {
      throw new Error("No ERP prepaid payment mode matched for this order's payment method");
    }
    return;
  }

  const invoice = await findSubmittedSalesInvoiceForPayment(cfg, location.erpnextCompany, order);

  if (!invoice) {
    const label = order.erpnextInvoiceId ?? order.name ?? order.shopifyOrderId;
    if (requirePe) {
      throw new Error(`No Sales Invoice found for order "${label}" — cannot create finance-approved PE`);
    }
    console.warn(`[ERPNext] No Sales Invoice found for order "${label}" — skipping finance-approved PE`);
    return;
  }

  if (invoice.outstanding_amount <= 0) {
    console.log(`[ERPNext] Sales Invoice ${invoice.name} already fully paid — skipping finance-approved PE`);
    return;
  }

  const shopifyTotalRaw = order.totalPrice;
  const shopifyTotal =
    shopifyTotalRaw != null && shopifyTotalRaw !== ""
      ? parseFloat(String(shopifyTotalRaw))
      : NaN;
  const hasShopifyTotal = Number.isFinite(shopifyTotal) && shopifyTotal > 0;
  const peAmount = hasShopifyTotal ? shopifyTotal : invoice.outstanding_amount;

  await createPrepaidPaymentEntry(
    cfg,
    invoice.name,
    location.erpnextCompany,
    invoice.customer,
    invoice.debit_to,
    peAmount,
    toDateStr(paidAt),
    mopName,
    hasShopifyTotal
      ? {
          shopifyTotal,
          erpGrandTotal: invoice.grand_total,
        }
      : undefined,
  );
}

export type SyncOrderToERPNextOptions = {
  /** Create a new SI even when a submitted invoice exists for the same po_no (re-correct flow). */
  forceNewInvoice?: boolean;
};

export async function syncOrderToERPNext(
  order: Order,
  location: LocationWithErpInstance,
  shopifyData: ShopifyOrderWebhookPayload,
  options?: SyncOrderToERPNextOptions,
): Promise<void> {
  const skipReason = getErpShopifySyncSkipReason(order.createdAt, location);
  if (skipReason) {
    console.warn(
      erpShopifySyncSkipLogMessage(skipReason, {
        orderId: order.id,
        createdAt: order.createdAt.toISOString(),
      }),
      { orderId: order.id, reason: skipReason }
    );
    return;
  }

  const cfg = getErpConfig(location.erpnextInstance);
  console.log(`[ERPNext] syncOrderToERPNext called — company=${location.erpnextCompany ?? "null"}, warehouse=${location.erpnextWarehouse ?? "null"}, baseUrl=${cfg.baseUrl ? "set" : "missing"}`);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    throw new Error("ERP credentials not configured for this location");
  }
  if (!location.erpnextCompany || !location.erpnextWarehouse) {
    throw new Error("erpnextCompany or erpnextWarehouse not set on location");
  }

  const orderPoNo = (order.name ?? order.shopifyOrderId).slice(0, 140);

  if (!options?.forceNewInvoice) {
    const existingSI = await adoptSubmittedSalesInvoiceForPo(
      cfg,
      orderPoNo,
      location.erpnextCompany,
    );
    if (existingSI) {
      console.log(`[ERPNext] Sales Invoice ${existingSI.name} already exists for po_no="${orderPoNo}" — skipping creation`);
      await prisma.order.update({ where: { id: order.id }, data: { erpnextInvoiceId: existingSI.name, ...ERP_SYNC_SUCCESS_CLEAR } });
      if (order.financialStatus === "paid") {
        await syncPaidGatewayPeAndMaybeCcInvoiceComplete({
          order: {
            id: order.id,
            name: order.name,
            shopifyOrderId: order.shopifyOrderId,
            paymentGatewayPrimary: order.paymentGatewayPrimary,
            paymentGatewayNames: order.paymentGatewayNames,
            financialStatus: order.financialStatus,
            erpnextInvoiceId: existingSI.name,
          },
          location,
          paidAt: order.createdAt,
          shopifyTotal: parseFloat(order.totalPrice.toString()),
        });
      }
      return;
    }
  } else {
    console.log(`[ERPNext] forceNewInvoice — creating new SI for po_no="${orderPoNo}"`);
  }

  const lineItems = shopifyData.line_items.filter((li) => li.quantity > 0);
  if (lineItems.length === 0) {
    throw new Error("Order has no positive-quantity line items to sync to ERP");
  }

  const customerName =
    shopifyData.billing_address?.name?.trim() ||
    [shopifyData.customer?.first_name, shopifyData.customer?.last_name]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    shopifyData.contact_email ||
    shopifyData.email ||
    "Guest";

  const customerEmail =
    shopifyData.contact_email || shopifyData.email || shopifyData.customer?.email || null;
  const customerPhone =
    shopifyData.phone ??
    shopifyData.billing_address?.phone ??
    shopifyData.shipping_address?.phone ??
    shopifyData.customer?.phone ??
    null;
  const contactMobile = customerPhone ? canonicalPhoneForErpCustomerId(customerPhone) : null;

  const merchantTrackingCode = getMerchantCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload,
    assignedMerchantCouponCodes: null,
  });
  const wholesaleCustomerGroup = isWholesaleTrackingCode(merchantTrackingCode)
    ? ERP_WHOLESALE_CUSTOMER_GROUP
    : null;

  const erpCustomerName = await ensureCustomer(
    cfg,
    customerName,
    customerEmail,
    customerPhone,
    location.erpnextCompany,
    wholesaleCustomerGroup,
  );

  // Use shipping as fallback when billing is absent (common for digital/POS orders)
  const billingAddr = shopifyData.billing_address ?? shopifyData.shipping_address;
  const shippingAddr = shopifyData.shipping_address ?? shopifyData.billing_address;

  // Create Address documents in ERPNext and get their names (best-effort, silent on failure)
  const [billingAddressName, shippingAddressName] = await Promise.all([
    ensureErpAddress(cfg, erpCustomerName, billingAddr, "Billing"),
    ensureErpAddress(cfg, erpCustomerName, shippingAddr, "Shipping"),
  ]);

  // Map Shopify payment gateways to ERPNext mode-of-payment name
  const erpPaymentType = resolveErpPaymentType(cfg, shopifyData.payment_gateway_names ?? []);

  // Use today's date + current time in Colombo timezone for posting_date/posting_time.
  // ERPNext treats these as naive Colombo datetimes. Sending UTC time causes NegativeStockError
  // when stock was added earlier the same day (UTC time < Colombo time of stock entry).
  const { date: dateStr, time: postingTime } = toColomboDT();

  const shopifyShippingAmt = resolveOrderShippingAmountForErp({
    discountCodes: shopifyData.discount_codes,
    shippingLines: shopifyData.shipping_lines,
  });

  // Two ways to add shipping: as a line item (shippingItem) or as a taxes row (shippingChargeAccount).
  // shippingChargeAccount takes priority over shippingItem when both are configured.
  const useShippingTaxRow = shopifyShippingAmt > 0 && !!cfg.shippingChargeAccount;
  const useShippingItem = shopifyShippingAmt > 0 && !!cfg.shippingItem && !useShippingTaxRow;

  const birthdayCoupon = await applyBirthdayCouponMerchant(order.companyId, shopifyData.discount_codes);
  const erpCouponResolved = await buildErpSalesInvoiceCouponFields(cfg, {
    sourceName: order.sourceName,
    discountCodes: birthdayCoupon?.discountCodes ?? shopifyData.discount_codes,
    rawPayload: shopifyData,
    paymentGatewayNames: shopifyData.payment_gateway_names ?? [],
  });
  const erpCouponFields = erpCouponResolved.fields;
  const useCouponPricing = !!erpCouponFields.coupon_code;

  const netSiItems = buildErpItemsFromShopifyLineItems(lineItems, location.erpnextWarehouse, "net");
  const listSiItems = buildErpItemsFromShopifyLineItems(lineItems, location.erpnextWarehouse, "list");
  // Coupon invoices: max(coupon %, tabloid %) off Standard Selling per SKU.
  // coupon_code is sent on create; ignore_pricing_rule avoids MultiplePricingRuleConflict
  // with item rules. ERP Server Script still applies max(coupon, item rule) when coupon set.
  let siItems = useCouponPricing ? [...listSiItems] : [...netSiItems];
  const netRateItems = netSiItems.map((row) => ({ ...row }));
  const vaultTotal = parseFloat(order.totalPrice.toString());

  if (useCouponPricing) {
    const priced = await resolveCouponInvoiceItemRates({
      cfg,
      productItems: siItems,
      netFallbackItems: netSiItems.map((row) => ({ ...row })),
      pricingRule: erpCouponResolved.pricingRule,
      company: location.erpnextCompany,
      asOfDate: dateStr,
      shopifyGrandTotal: vaultTotal,
      shippingAmt: shopifyShippingAmt,
    });
    siItems = priced.items;
  }

  if (useShippingItem) {
    const shippingRow: ErpSalesInvoiceItem = {
      item_code: cfg.shippingItem,
      item_name: "Delivery Charges",
      qty: 1,
      rate: shopifyShippingAmt,
      warehouse: location.erpnextWarehouse,
    };
    siItems.push(shippingRow);
    netRateItems.push(shippingRow);
  }

  // siItems already holds the right base rates (best-discount or Shopify nets).
  // Order-level Shopify discount (e.g. NOV15) must live in line rates — ERP
  // "Validate Coupon Payment Type" zeros header discount_amount when coupon_code is empty.
  const shippingExtra =
    useShippingTaxRow || useShippingItem ? shopifyShippingAmt : 0;
  let itemsTotal = sumErpInvoiceItemsTotal(siItems) + shippingExtra;
  let discountAmt = parseFloat((itemsTotal - vaultTotal).toFixed(2));
  const shippingSkipCodes = cfg.shippingItem ? [cfg.shippingItem] : [];
  if (discountAmt > 0) {
    siItems = applyOrderDiscountToErpItemRates(siItems, discountAmt, {
      skipItemCodes: shippingSkipCodes,
    });
    if (useCouponPricing) {
      const netGap = parseFloat(
        (sumErpInvoiceItemsTotal(netRateItems) + shippingExtra - vaultTotal).toFixed(2),
      );
      if (netGap > 0) {
        const bakedNet = applyOrderDiscountToErpItemRates(netRateItems, netGap, {
          skipItemCodes: shippingSkipCodes,
        });
        netRateItems.splice(0, netRateItems.length, ...bakedNet);
      }
    }
    itemsTotal = sumErpInvoiceItemsTotal(siItems) + shippingExtra;
    discountAmt = parseFloat((itemsTotal - vaultTotal).toFixed(2));
  }

  const billingAddressHtml = formatAddressHtml(billingAddr);
  const shippingAddressHtml = formatAddressHtml(shippingAddr);

  const siBody = {
    doctype: "Sales Invoice",
    company: location.erpnextCompany,
    customer: erpCustomerName,
    posting_date: dateStr,
    posting_time: postingTime,
    po_no: orderPoNo,
    update_stock: 1,
    set_warehouse: location.erpnextWarehouse,
    docstatus: 1,
    // Avoid ERP Hutch SMS Server Script calling frappe.generate_hash (not in safe_exec).
    sms_ebill_token: generateSmsEbillToken(),
    items: siItems,
    ...couponFieldsForInvoiceCreate(erpCouponFields, erpCouponResolved.discountCodeLabel),
    // Always ignore ERP pricing rules: Shopify/Cosmo rates already encode sale price + discounts.
    // Without this, non-coupon orders get ERP rules (e.g. PRLE 30%) that overwrite net rates and
    // inflate SI grand_total so prepaid PE is refused (Shopify total ≠ SI total).
    ignore_pricing_rule: 1,
    ...(customerEmail ? { contact_email: customerEmail } : {}),
    ...(contactMobile ? { contact_mobile: contactMobile } : {}),
    // Payment type mapped from Shopify gateway names
    ...(erpPaymentType ? { custom_payment_type: erpPaymentType } : {}),

    // Address: prefer linked Address documents (ERPNext-native); fall back to raw HTML text
    ...(billingAddressName
      ? { customer_address: billingAddressName }
      : billingAddressHtml
        ? { address_display: billingAddressHtml }
        : {}),
    ...(shippingAddressName
      ? { shipping_address_name: shippingAddressName }
      : shippingAddressHtml
        ? { shipping_address: shippingAddressHtml }
        : {}),
    // Always include shipping_rule when configured — excluded only when using the taxes-row approach
    // since that injects an exact amount into taxes directly (shipping_rule would override it).
    ...(cfg.shippingRule && !useShippingTaxRow && shopifyShippingAmt > 0
      ? { shipping_rule: cfg.shippingRule }
      : {}),
    ...(useShippingTaxRow
      ? {
          taxes: [
            {
              charge_type: "Actual",
              account_head: cfg.shippingChargeAccount,
              description: "Shipping Fee",
              tax_amount: shopifyShippingAmt,
            },
          ],
        }
      : cfg.taxesAndCharges
        ? { taxes_and_charges: cfg.taxesAndCharges }
        : { taxes: [] }),
    // Residual header discount only if rate bake could not close the gap (should be rare).
    ...(discountAmt > 0
      ? { discount_amount: discountAmt, apply_discount_on: "Net Total" }
      : {}),
  };

  const si = await createErpSalesInvoice(cfg, siBody as Record<string, unknown>, {
    discountFallback: discountAmt > 0 ? discountAmt : undefined,
    couponLabel: erpCouponResolved.discountCodeLabel,
    netRateItems: useCouponPricing ? netRateItems : undefined,
    allowAnotherForPo: Boolean(options?.forceNewInvoice),
  });

  const couponLabel = erpCouponFields.coupon_code ?? erpCouponResolved.discountCodeLabel;
  if (couponLabel) {
    await ensureErpSalesInvoiceCouponLabels(cfg, si.name, couponLabel);
  }

  await prisma.order.update({
    where: { id: order.id },
    data: { erpnextInvoiceId: si.name, ...ERP_SYNC_SUCCESS_CLEAR },
  });

  console.log(`[ERPNext] Synced Shopify order ${order.shopifyOrderId} → Sales Invoice ${si.name}`);

  if (order.financialStatus === "paid") {
    await syncPaidGatewayPeAndMaybeCcInvoiceComplete({
      order: {
        id: order.id,
        name: order.name,
        shopifyOrderId: order.shopifyOrderId,
        paymentGatewayPrimary: order.paymentGatewayPrimary,
        paymentGatewayNames: order.paymentGatewayNames,
        financialStatus: order.financialStatus,
        erpnextInvoiceId: si.name,
      },
      location,
      paidAt: order.createdAt,
      shopifyTotal: vaultTotal,
      directPe: {
        invoiceName: si.name,
        // Must be ERP Customer.name (often phone-based), not Shopify display name.
        customerName: erpCustomerName,
        debitTo: si.debit_to,
        amount: vaultTotal,
        erpGrandTotal: si.grand_total,
        dateStr,
      },
    });
  }

  if (!options?.forceNewInvoice) {
    const adopted = await adoptSubmittedSalesInvoiceForPo(cfg, orderPoNo, location.erpnextCompany);
    if (adopted && adopted.name !== si.name) {
      await prisma.order.update({
        where: { id: order.id },
        data: { erpnextInvoiceId: adopted.name, ...ERP_SYNC_SUCCESS_CLEAR },
      });
    }
  }
}

// ─── Vault OS Order-data fallback ──────────────────────────────────────────────
// Used when rawPayload (Shopify webhook) is absent — builds the ERP invoice from
// the order's own stored fields (lineItems relation, shippingAddress JSON, etc.)

type OrderLineItemForSync = {
  quantity: number;
  price: { toString(): string };
  productItem: {
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
  };
};

type OrderWithVaultData = Order & {
  companyLocation: LocationWithErpInstance;
  lineItems: OrderLineItemForSync[];
};

export async function syncOrderToERPNextFromOrder(order: OrderWithVaultData): Promise<void> {
  const location = order.companyLocation;
  const skipReason = getErpShopifySyncSkipReason(order.createdAt, location);
  if (skipReason) {
    console.warn(
      erpShopifySyncSkipLogMessage(skipReason, {
        orderId: order.id,
        createdAt: order.createdAt.toISOString(),
      }),
      { orderId: order.id, reason: skipReason }
    );
    return;
  }

  const cfg = getErpConfig(location.erpnextInstance);
  console.log(`[ERPNext] syncOrderToERPNextFromOrder called — company=${location.erpnextCompany ?? "null"}, warehouse=${location.erpnextWarehouse ?? "null"}, baseUrl=${cfg.baseUrl ? "set" : "missing"}`);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.apiSecret) {
    throw new Error("ERP credentials not configured for this location");
  }
  if (!location.erpnextCompany || !location.erpnextWarehouse) {
    throw new Error("erpnextCompany or erpnextWarehouse not set on location");
  }
  const erpnextCompany = location.erpnextCompany;
  const erpnextWarehouse = location.erpnextWarehouse;

  const orderPoNo = (order.name ?? order.shopifyOrderId).slice(0, 140);

  const existingSI = await adoptSubmittedSalesInvoiceForPo(cfg, orderPoNo, erpnextCompany);
  if (existingSI) {
    console.log(`[ERPNext] Sales Invoice ${existingSI.name} already exists for po_no="${orderPoNo}" — skipping creation`);
    await prisma.order.update({ where: { id: order.id }, data: { erpnextInvoiceId: existingSI.name, ...ERP_SYNC_SUCCESS_CLEAR } });
    if (order.financialStatus === "paid") {
      await syncFinanceApprovedPrepaidPaymentToERPNext(
        { ...order, erpnextInvoiceId: existingSI.name },
        location,
        order.createdAt,
      );
    }
    return;
  }

  const lineItems = order.lineItems.filter((li) => li.quantity > 0);
  if (lineItems.length === 0) {
    throw new Error("Order has no positive-quantity line items to sync to ERP");
  }

  const addr = order.shippingAddress as ShopifyAddress;
  const rawName = typeof addr?.name === "string" ? addr.name.trim() : "";
  const rawFullName = [addr?.first_name, addr?.last_name].filter(Boolean).join(" ").trim();
  const customerName = rawName || rawFullName || order.customerEmail || order.customerPhone || "Guest";
  const customerEmail = order.customerEmail ?? null;
  const customerPhone = order.customerPhone ?? (typeof addr?.phone === "string" ? addr.phone : null);
  const contactMobile = customerPhone ? canonicalPhoneForErpCustomerId(customerPhone) : null;

  const manualMerchantCode = getMerchantCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload,
    assignedMerchantCouponCodes: null,
  });
  const manualWholesaleGroup = isWholesaleTrackingCode(manualMerchantCode)
    ? ERP_WHOLESALE_CUSTOMER_GROUP
    : null;

  const erpCustomerName = await ensureCustomer(
    cfg,
    customerName,
    customerEmail,
    customerPhone,
    erpnextCompany,
    manualWholesaleGroup,
  );

  const [billingAddressName, shippingAddressName] = await Promise.all([
    ensureErpAddress(cfg, erpCustomerName, addr, "Billing"),
    ensureErpAddress(cfg, erpCustomerName, addr, "Shipping"),
  ]);

  const allGateways = ([order.paymentGatewayPrimary, ...order.paymentGatewayNames] as (string | null)[])
    .filter((g): g is string => typeof g === "string" && g.length > 0);
  const erpPaymentType = resolveErpPaymentType(cfg, allGateways);

  const { date: dateStr, time: postingTime } = toColomboDT();

  const birthdayCoupon = await applyBirthdayCouponMerchant(
    order.companyId,
    Array.isArray(order.discountCodes) ? (order.discountCodes as Array<{ code?: unknown }>) : null,
  );
  const erpCouponResolved = await buildErpSalesInvoiceCouponFields(cfg, {
    sourceName: order.sourceName,
    discountCodes: birthdayCoupon?.discountCodes ?? order.discountCodes,
    rawPayload: order.rawPayload,
    paymentGatewayPrimary: order.paymentGatewayPrimary,
    paymentGatewayNames: order.paymentGatewayNames ?? [],
  });
  const erpCouponFields = erpCouponResolved.fields;
  const useCouponPricing = !!erpCouponFields.coupon_code;

  const shopifyLineItems = shopifyLineItemsFromOrderRawPayload(order.rawPayload);
  let siItems: ErpSalesInvoiceItem[];
  let netRateItems: ErpSalesInvoiceItem[] | undefined;

  if (shopifyLineItems && shopifyLineItems.length > 0) {
    const netSiItems = buildErpItemsFromShopifyLineItems(shopifyLineItems, erpnextWarehouse, "net");
    const listSiItems = buildErpItemsFromShopifyLineItems(shopifyLineItems, erpnextWarehouse, "list");
    siItems = useCouponPricing ? [...listSiItems] : [...netSiItems];
    netRateItems = useCouponPricing ? netSiItems.map((row) => ({ ...row })) : undefined;
  } else {
    siItems = lineItems.map((li) => ({
      item_code: li.productItem.sku ?? li.productItem.productTitle.slice(0, 140),
      item_name: [li.productItem.productTitle, li.productItem.variantTitle].filter(Boolean).join(" - ") || undefined,
      qty: li.quantity,
      rate: parseFloat(li.price.toString()),
      warehouse: erpnextWarehouse,
    }));
  }

  const shippingAmt = resolveOrderShippingAmountForErp({
    discountCodes: order.discountCodes,
    shippingLines: order.shippingLines,
    totalShipping: order.totalShipping,
  });
  const useShippingTaxRow = shippingAmt > 0 && !!cfg.shippingChargeAccount;
  const useShippingItem = shippingAmt > 0 && !!cfg.shippingItem && !useShippingTaxRow;
  const vaultTotal = parseFloat(order.totalPrice.toString());

  if (useCouponPricing) {
    const priced = await resolveCouponInvoiceItemRates({
      cfg,
      productItems: siItems,
      netFallbackItems: (netRateItems ?? siItems).map((row) => ({ ...row })),
      pricingRule: erpCouponResolved.pricingRule,
      company: erpnextCompany,
      asOfDate: dateStr,
      shopifyGrandTotal: vaultTotal,
      shippingAmt,
    });
    siItems = priced.items;
  }

  if (useShippingItem) {
    const shippingRow: ErpSalesInvoiceItem = {
      item_code: cfg.shippingItem,
      item_name: "Delivery Charges",
      qty: 1,
      rate: shippingAmt,
      warehouse: erpnextWarehouse,
    };
    siItems.push(shippingRow);
    netRateItems?.push(shippingRow);
  }

  // Bake order-level discount into rates — header discount_amount is wiped when coupon_code empty.
  const shippingExtra = useShippingTaxRow || useShippingItem ? shippingAmt : 0;
  let itemsTotal = sumErpInvoiceItemsTotal(siItems) + shippingExtra;
  let discountAmt = parseFloat((itemsTotal - vaultTotal).toFixed(2));
  const shippingSkipCodes = cfg.shippingItem ? [cfg.shippingItem] : [];
  if (discountAmt > 0) {
    siItems = applyOrderDiscountToErpItemRates(siItems, discountAmt, {
      skipItemCodes: shippingSkipCodes,
    });
    if (netRateItems?.length) {
      const netGap = parseFloat(
        (sumErpInvoiceItemsTotal(netRateItems) + shippingExtra - vaultTotal).toFixed(2),
      );
      if (netGap > 0) {
        netRateItems = applyOrderDiscountToErpItemRates(netRateItems, netGap, {
          skipItemCodes: shippingSkipCodes,
        });
      }
    }
    itemsTotal = sumErpInvoiceItemsTotal(siItems) + shippingExtra;
    discountAmt = parseFloat((itemsTotal - vaultTotal).toFixed(2));
  }

  const addrHtml = formatAddressHtml(addr);

  const siBody = {
    doctype: "Sales Invoice",
    company: erpnextCompany,
    customer: erpCustomerName,
    posting_date: dateStr,
    posting_time: postingTime,
    po_no: orderPoNo,
    update_stock: 1,
    set_warehouse: erpnextWarehouse,
    docstatus: 1,
    // Avoid ERP Hutch SMS Server Script calling frappe.generate_hash (not in safe_exec).
    sms_ebill_token: generateSmsEbillToken(),
    items: siItems,
    ...couponFieldsForInvoiceCreate(erpCouponFields, erpCouponResolved.discountCodeLabel),
    // Always ignore ERP pricing rules — see Shopify sync path comment above.
    ignore_pricing_rule: 1,
    ...(customerEmail ? { contact_email: customerEmail } : {}),
    ...(contactMobile ? { contact_mobile: contactMobile } : {}),
    ...(erpPaymentType ? { custom_payment_type: erpPaymentType } : {}),
    ...(billingAddressName ? { customer_address: billingAddressName } : addrHtml ? { address_display: addrHtml } : {}),
    ...(shippingAddressName ? { shipping_address_name: shippingAddressName } : addrHtml ? { shipping_address: addrHtml } : {}),
    ...(cfg.shippingRule && !useShippingTaxRow && shippingAmt > 0
      ? { shipping_rule: cfg.shippingRule }
      : {}),
    ...(useShippingTaxRow
      ? { taxes: [{ charge_type: "Actual", account_head: cfg.shippingChargeAccount, description: "Shipping Fee", tax_amount: shippingAmt }] }
      : cfg.taxesAndCharges
        ? { taxes_and_charges: cfg.taxesAndCharges }
        : { taxes: [] }),
    ...(discountAmt > 0
      ? { discount_amount: discountAmt, apply_discount_on: "Net Total" }
      : {}),
  };

  const si = await createErpSalesInvoice(cfg, siBody as Record<string, unknown>, {
    discountFallback: discountAmt > 0 ? discountAmt : undefined,
    couponLabel: erpCouponResolved.discountCodeLabel,
    netRateItems,
  });

  const couponLabel = erpCouponFields.coupon_code ?? erpCouponResolved.discountCodeLabel;
  if (couponLabel) {
    await ensureErpSalesInvoiceCouponLabels(cfg, si.name, couponLabel);
  }

  await prisma.order.update({
    where: { id: order.id },
    data: { erpnextInvoiceId: si.name, ...ERP_SYNC_SUCCESS_CLEAR },
  });

  console.log(`[ERPNext] Synced order ${order.id} (Vault OS data) → Sales Invoice ${si.name}`);

  if (order.financialStatus === "paid") {
    await syncPaidGatewayPeAndMaybeCcInvoiceComplete({
      order: {
        id: order.id,
        name: order.name,
        shopifyOrderId: order.shopifyOrderId,
        paymentGatewayPrimary: order.paymentGatewayPrimary,
        paymentGatewayNames: order.paymentGatewayNames,
        financialStatus: order.financialStatus,
        erpnextInvoiceId: si.name,
      },
      location,
      paidAt: order.createdAt,
      shopifyTotal: vaultTotal,
      directPe: {
        invoiceName: si.name,
        customerName: erpCustomerName,
        debitTo: si.debit_to,
        amount: vaultTotal,
        erpGrandTotal: si.grand_total,
        dateStr,
      },
    });
  }

  const adopted = await adoptSubmittedSalesInvoiceForPo(cfg, orderPoNo, erpnextCompany);
  if (adopted && adopted.name !== si.name) {
    await prisma.order.update({
      where: { id: order.id },
      data: { erpnextInvoiceId: adopted.name, ...ERP_SYNC_SUCCESS_CLEAR },
    });
  }
}
