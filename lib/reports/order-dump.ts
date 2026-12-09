import { getOrderListFulfillmentStageBadges } from "@/lib/fulfillment-stage-display";
import { applyMerchantGroup, type ResignedCouponOwner } from "@/lib/merchant-groups";
import {
  parseOrderCouponList,
  resolveFixedSalesCouponBucket,
} from "@/lib/merchant-dm-sales";
import { resolveStoredCancelReason } from "@/lib/order-cancel-reason";
import { isMintpayGateway } from "@/lib/payment-gateway-match";
import { formatAppIsoTime } from "@/lib/format-datetime";
import { formatReportPhone } from "@/lib/phone-lookup";
import { laterPurchaseAt } from "@/lib/abandoned-checkout-last-purchase";
import { formatStoredAllocatedMerchant } from "@/lib/reports/allocated-merchant-format";
import type { AllocatedMerchantRosterMatch } from "@/lib/reports/allocated-merchant-format";
import { buildCsv, escapeCsvCell, formatCsvHeader, formatIsoDate } from "@/lib/reports/csv";

function formatSourceName(sourceName: string): string {
  switch (sourceName) {
    case "web": return "Shopify";
    case "manual": return "Manual";
    case "erpnext": return "ERPNext";
    case "erpnext-pos": return "ERPNext POS";
    default: return sourceName;
  }
}

function isPosSaleSource(sourceName: string): boolean {
  const normalized = sourceName.toLowerCase();
  return normalized === "pos" || normalized === "erpnext-pos";
}

function isReturnedToStoreStage(fulfillmentStage: string | null): boolean {
  return fulfillmentStage?.toLowerCase() === "returned_to_store";
}

function formatIsoTime(value: Date | null | undefined) {
  return formatAppIsoTime(value, "");
}

export function summarizePaymentGateway(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";

  const normalized = trimmed.toLowerCase().replace(/[_\-\s]+/g, " ").trim();

  if (normalized.includes("koko")) return "KOKO Payment";
  if (isMintpayGateway(trimmed)) return "Mintpay Payment";
  if (normalized.includes("webxpay") || normalized.includes("web x pay")) return "WEBXPAY";
  if (normalized.includes("bank")) return "Bank Transfer";
  if (
    normalized.includes("card payment on delivery") ||
    normalized.includes("card on delivery") ||
    normalized === "cc" ||
    normalized.includes("credit card") ||
    normalized.includes("shopify payments") ||
    normalized.includes("visa") ||
    normalized.includes("mastercard") ||
    normalized.includes("amex") ||
    normalized.includes("card")
  ) {
    return "Card Payment";
  }
  if (normalized === "cash" || normalized === "cod" || normalized.includes("cash on delivery")) {
    return "Cash";
  }

  return trimmed;
}

const BLANK_PAYMENT_LABELS = new Set([
  "",
  "n/a",
  "na",
  "none",
  "null",
  "-",
  "unknown",
]);

/** ERP / Adapt placeholders that mean “no payment type recorded”. */
export function isBlankPaymentLabel(value: string | null | undefined) {
  return BLANK_PAYMENT_LABELS.has(value?.trim().toLowerCase() ?? "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function paymentModesFromRawPayload(rawPayload: unknown): string[] {
  const top = asRecord(rawPayload);
  if (!top) return [];
  const data = asRecord(top.data) ?? top;
  const modes: string[] = [];

  const payments = data.payments;
  if (Array.isArray(payments)) {
    for (const row of payments) {
      const payment = asRecord(row);
      if (!payment) continue;
      for (const key of ["mode_of_payment", "type", "mode", "payment_method"] as const) {
        const raw = payment[key];
        if (typeof raw === "string" && !isBlankPaymentLabel(raw)) {
          modes.push(raw.trim());
          break;
        }
      }
    }
  }

  for (const key of ["custom_payment_type", "payment_type", "mode_of_payment"] as const) {
    const raw = data[key];
    if (typeof raw === "string" && !isBlankPaymentLabel(raw)) modes.push(raw.trim());
  }

  return modes;
}

function paymentModesFromAdaptContext(rawPaymentContext: unknown): string[] {
  const row = asRecord(rawPaymentContext);
  if (!row) return [];
  const parts: string[] = [];
  if (row.cash) parts.push("Cash");
  if (row.card) parts.push("Card");
  return parts;
}

/**
 * Dump payment_gateway source order:
 * stored gateway → Adapt paymentMethod → OrderPaymentEntry → rawPayload → Adapt cash/card context.
 * Skips None / N/A placeholders so paid orders can still pick up a real mode.
 */
export function resolveDumpPaymentGateway(input: {
  paymentGatewayPrimary?: string | null;
  paymentGatewayNames?: string[] | null;
  paymentMethod?: string | null;
  paymentEntryModes?: Array<string | null | undefined> | null;
  rawPayload?: unknown;
  rawPaymentContext?: unknown;
  financialStatus?: string | null;
}) {
  const candidates = [
    input.paymentGatewayPrimary,
    ...(input.paymentGatewayNames ?? []),
    input.paymentMethod,
    ...(input.paymentEntryModes ?? []),
    ...paymentModesFromRawPayload(input.rawPayload),
    ...paymentModesFromAdaptContext(input.rawPaymentContext),
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    if (isBlankPaymentLabel(candidate)) continue;
    return candidate.trim();
  }

  // Last resort so paid rows are not blank when ERP/Shopify never stored a mode.
  if (input.financialStatus?.trim().toLowerCase() === "paid") return "Paid";

  return "";
}

/**
 * Dump 2 completed_date / completed_time.
 * Prepaid orders stamp invoice complete before delivery. Once delivery is done,
 * those columns follow the delivery stamp. Invoice complete after delivery keeps
 * the later invoice stamp.
 */
export function resolveDumpCompletedAt(input: {
  deliveryCompleteAt: Date | null;
  invoiceCompleteAt: Date | null;
}): Date | null {
  const deliveryAt = input.deliveryCompleteAt;
  const invoiceAt = input.invoiceCompleteAt;
  if (deliveryAt && invoiceAt && invoiceAt.getTime() < deliveryAt.getTime()) {
    return deliveryAt;
  }
  return invoiceAt;
}

function resolveCompletionStatus(input: {
  sourceName: string;
  financialStatus: string | null;
  fulfillmentStage: string | null;
  deliveryCompleteAt: Date | null;
  invoiceCompleteAt: Date | null;
}) {
  if (input.financialStatus?.toLowerCase() === "voided") return "voided";
  if (isReturnedToStoreStage(input.fulfillmentStage)) return "Returned to Store";
  if (isPosSaleSource(input.sourceName)) return "Completed";
  if (input.deliveryCompleteAt && input.invoiceCompleteAt) return "Completed";
  if (input.deliveryCompleteAt) return "Delivery Completed";
  if (input.invoiceCompleteAt) return "Invoice Completed";
  return null;
}

function resolveExportFulfillmentStatus(input: {
  financialStatus: string | null;
  fulfillmentStage: string | null;
  fulfillmentStatus: string | null;
}) {
  if (input.financialStatus?.toLowerCase() === "voided") return "voided";
  if (isReturnedToStoreStage(input.fulfillmentStage)) return "Returned to Store";
  return input.fulfillmentStatus ?? "";
}

export function resolveInvoiceStatus(input: {
  sourceName: string;
  financialStatus: string | null;
  fulfillmentStage: string | null;
  grandTotal: string;
  printCount: number;
  packageReadyAt: Date | null;
  lastPrintedAt: Date | null;
  dispatchedAt: Date | null;
  revertedFromInvoiceCompleteAt: Date | null;
  deliveryCompleteAt: Date | null;
  invoiceCompleteAt: Date | null;
}) {
  const completionStatus = resolveCompletionStatus(input);
  if (completionStatus) return completionStatus;
  return getOrderListFulfillmentStageBadges({
    fulfillmentStage: input.fulfillmentStage,
    totalPrice: input.grandTotal,
    printCount: input.printCount,
    packageReadyAt: input.packageReadyAt,
    lastPrintedAt: input.lastPrintedAt,
    dispatchedAt: input.dispatchedAt,
    revertedFromInvoiceCompleteAt: input.revertedFromInvoiceCompleteAt,
  })[0]?.label ?? "";
}

export type DumpContactCsvFields = {
  lastPurchaseDate: string;
  allocatedMerchant: string;
};

export const EMPTY_DUMP_CONTACT_CSV_FIELDS: DumpContactCsvFields = {
  lastPurchaseDate: "",
  allocatedMerchant: "",
};

/** Contact Master last purchase + allocated merchant for invoice dumps. */
export function formatDumpContactCsvFields(
  contact: {
    lastPurchaseAt?: Date | null;
    purchaseLastOrderAt?: Date | null;
    assignedMerchant?: string | null;
  } | null | undefined,
  aliasToRoster?: Map<string, AllocatedMerchantRosterMatch> | null,
): DumpContactCsvFields {
  if (!contact) return { ...EMPTY_DUMP_CONTACT_CSV_FIELDS };
  return {
    // purchaseLastOrderAt is the Cosmo/Adapt sale stamp; lastPurchaseAt can lag or stay null.
    lastPurchaseDate: formatIsoDate(
      laterPurchaseAt(contact.lastPurchaseAt, contact.purchaseLastOrderAt),
    ),
    allocatedMerchant: formatStoredAllocatedMerchant(
      contact.assignedMerchant,
      aliasToRoster,
    ),
  };
}

export type OrderInvoiceCsvRow = {
  invoice_no: string;
  erp_invoice_id: string;
  source_name: string;
  customer_name: string;
  customer_phone: string;
  shipping_phone: string;
  customer_email: string;
  last_purchase_date: string;
  allocated_merchant: string;
  billing_address: string;
  shipping_address: string;
  fulfillment_status: string;
  subtotal: string;
  discounts: string;
  shipping_total: string;
  grand_total: string;
  item_count: string;
  invoice_date: string;
  month: string;
  merchant: string;
  coupon_code: string;
  status: string;
  payment_gateway: string;
  koko_ref_number: string;
  payment_status: string;
  cancel_reason: string;
  company_name: string;
  pos_profile: string;
  pos_warehouse: string;
  shipping_service: string;
  dispatched_date: string;
  dispatched_time: string;
  dispatched_by: string;
  printed_on: string;
  printed_time: string;
  printed_by: string;
  delivery_completed_date: string;
  delivery_completed_by: string;
  completed_date: string;
  completed_time: string;
  completed_by: string;
  pos_sale: string;
  shipping_rule: string;
  created_by: string;
};

export type OrderInvoiceItemCsvRow = {
  invoice_no: string;
  erp_invoice_id: string;
  source_name: string;
  merchant_coupon_code: string;
  coupon_code: string;
  invoice_date: string;
  location_name: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  last_purchase_date: string;
  allocated_merchant: string;
  sku: string;
  barcode: string;
  brand: string;
  product_title: string;
  quantity: string;
  unit_price: string;
  unit_price_total: string;
  discounted_price: string;
  after_discount_total: string;
  grand_total: string;
  status: string;
  payment_status: string;
  cancel_reason: string;
  fulfillment_status: string;
  payment_gateway: string;
  koko_ref_number: string;
  merchant_name: string;
  created_by: string;
  delivered_by: string;
  delivery_completed_date: string;
  /** Invoice-complete stamp (Colombo day). */
  invoice_complete_date: string;
  /**
   * OSF month attribution date: deliveryCompleteAt else invoiceCompleteAt.
   * Use this for month pivots vs OSF Sales Total (not invoice_date).
   */
  completed_date: string;
  pos_sale: string;
};

const ORDER_INVOICE_HEADERS = [
  "invoice_no",
  "erp_invoice_id",
  "source_name",
  "customer_name",
  "customer_phone",
  "shipping_phone",
  "subtotal",
  "discounts",
  "shipping_total",
  "grand_total",
  "item_count",
  "customer_email",
  "last_purchase_date",
  "allocated_merchant",
  "invoice_date",
  "month",
  "merchant",
  "coupon_code",
  "status",
  "fulfillment_status",
  "payment_gateway",
  "koko_ref_number",
  "payment_status",
  "company_name",
  "pos_profile",
  "pos_warehouse",
  "printed_on",
  "printed_time",
  "printed_by",
  "dispatched_date",
  "dispatched_time",
  "dispatched_by",
  "shipping_service",
  "delivery_completed_date",
  "delivery_completed_by",
  "completed_date",
  "completed_time",
  "completed_by",
  "pos_sale",
  "shipping_rule",
  "billing_address",
  "shipping_address",
  "created_by",
  "cancel_reason",
] as const;

const ORDER_INVOICE_ITEM_HEADERS = [
  "invoice_no",
  "erp_invoice_id",
  "source_name",
  "merchant_coupon_code",
  "coupon_code",
  "invoice_date",
  "location_name",
  "customer_name",
  "customer_email",
  "customer_phone",
  "last_purchase_date",
  "allocated_merchant",
  "sku",
  "barcode",
  "brand",
  "product_title",
  "quantity",
  "unit_price",
  "unit_price_total",
  "discounted_price",
  "after_discount_total",
  "grand_total",
  "status",
  "fulfillment_status",
  "payment_status",
  "payment_gateway",
  "koko_ref_number",
  "merchant_name",
  "created_by",
  "delivered_by",
  "delivery_completed_date",
  "invoice_complete_date",
  "completed_date",
  "pos_sale",
  "cancel_reason",
] as const;

export function getOrderInvoiceCsvHeaders(omitCustomerPhone = false) {
  if (!omitCustomerPhone) return [...ORDER_INVOICE_HEADERS];
  return ORDER_INVOICE_HEADERS.filter((header) => header !== "customer_phone" && header !== "customer_email");
}

export function getOrderInvoiceItemCsvHeaders(omitCustomerPhone = false) {
  if (!omitCustomerPhone) return [...ORDER_INVOICE_ITEM_HEADERS];
  return ORDER_INVOICE_ITEM_HEADERS.filter((header) => header !== "customer_phone" && header !== "customer_email");
}

/** Join merchant + customer coupons for dump 2 `coupon_code` (POS/ERP + Shopify). */
export function joinDumpCouponCodes(...values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const value of values) {
    if (!value) continue;
    for (const part of value.split(",")) {
      const code = part.trim();
      if (!code) continue;
      const key = code.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      parts.push(code);
    }
  }
  return parts.join(",");
}

/**
 * Dump merchant column. Staff discount coupons (staffdc / dir100 / staffvat)
 * win over MER tracking and assigned merchant.
 */
export function resolveDumpMerchantName(input: {
  merchantCouponCode: string | null | undefined;
  discountCouponCode?: string | null;
  couponToMerchant: Map<string, { id: string | null; name: string }>;
  assignedMerchantId?: string | null;
  assignedMerchantName?: string | null;
  userToGroup: Map<string, { id: string; name: string }>;
  /** With orderDate: a resigned owner of the code wins for orders up to their resignation. */
  resignedCoupons?: Map<string, ResignedCouponOwner[]>;
  orderDate?: Date | null;
}): string {
  const coupons = parseOrderCouponList(
    joinDumpCouponCodes(input.merchantCouponCode, input.discountCouponCode),
  );
  const fixedBucket = resolveFixedSalesCouponBucket(coupons);
  if (fixedBucket) return fixedBucket.name;

  for (const coupon of parseOrderCouponList(input.merchantCouponCode)) {
    const resigned = input.resignedCoupons?.get(coupon);
    const past = input.orderDate
      ? resigned?.find((r) => r.resignedAt && r.resignedAt >= input.orderDate!)
      : undefined;
    if (past?.name) return past.name;
    const merchant = input.couponToMerchant.get(coupon);
    if (merchant?.name) return merchant.name;
    const lastResigned = resigned?.[resigned.length - 1];
    if (lastResigned?.name) return lastResigned.name;
  }

  const assignedName = input.assignedMerchantName?.trim();
  if (!assignedName) return "";
  return applyMerchantGroup(
    { id: input.assignedMerchantId ?? null, name: assignedName },
    input.userToGroup,
  ).name;
}

export function buildOrderInvoiceCsv(rows: OrderInvoiceCsvRow[]) {
  return buildCsvWithUppercaseHeaders(ORDER_INVOICE_HEADERS, rows);
}

export function buildOrderInvoiceItemCsv(rows: OrderInvoiceItemCsvRow[]) {
  return buildCsv(ORDER_INVOICE_ITEM_HEADERS, rows);
}

export function buildOrderInvoiceCsvWithoutCustomerPhone(rows: OrderInvoiceCsvRow[]) {
  return buildCsvWithUppercaseHeaders(
    ORDER_INVOICE_HEADERS.filter((header) => header !== "customer_phone" && header !== "customer_email"),
    rows
  );
}

export function buildOrderInvoiceItemCsvWithoutCustomerPhone(rows: OrderInvoiceItemCsvRow[]) {
  return buildCsv(
    ORDER_INVOICE_ITEM_HEADERS.filter((header) => header !== "customer_phone" && header !== "customer_email"),
    rows
  );
}

function buildCsvWithUppercaseHeaders<T extends Record<string, string | number | null | undefined>>(
  headers: readonly string[],
  rows: T[]
) {
  const lines = [
    headers.map(formatCsvHeader).join(","),
    ...rows.map((row) => headers.map((header) => escapeCsvCell(row[header])).join(",")),
  ];

  return `\uFEFF${lines.join("\r\n")}`;
}

export function createOrderInvoiceRow(input: {
  invoiceNo: string;
  erpInvoiceId: string | null;
  sourceName: string;
  merchantCouponCode: string | null;
  merchantName: string;
  fulfillmentStage: string | null;
  financialStatus: string | null;
  shippingService: string;
  createdAt: Date;
  companyName: string;
  posProfile: string | null;
  posWarehouse: string | null;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  shippingPhone: string | null;
  billingAddress: string;
  shippingAddress: string;
  fulfillmentStatus: string | null;
  paymentGateway: string;
  subtotalPrice: string | null;
  discounts: string | null;
  shippingTotal: string | null;
  grandTotal: string;
  itemCount: number;
  printCount: number;
  packageReadyAt: Date | null;
  dispatchedAt: Date | null;
  dispatchedBy: string;
  lastPrintedAt: Date | null;
  lastPrintedBy: string;
  revertedFromInvoiceCompleteAt: Date | null;
  deliveryCompleteAt: Date | null;
  deliveryCompleteBy: string;
  invoiceCompleteAt: Date | null;
  invoiceCompleteBy: string;
  shippingRule: string | null;
  createdBy: string;
  couponCode?: string | null;
  kokoRefNumber?: string | null;
  cancelReason?: string | null;
  returnCancelRemark?: string | null;
  returnRemark?: string | null;
  lastPurchaseDate?: string | null;
  allocatedMerchant?: string | null;
}): OrderInvoiceCsvRow {
  const sourceName = formatSourceName(input.sourceName);
  const completedAt = resolveDumpCompletedAt(input);
  const month = input.createdAt.toLocaleString("en-US", {
    month: "long",
    timeZone: "Asia/Colombo",
  });
  return {
    invoice_no: input.invoiceNo,
    erp_invoice_id: input.erpInvoiceId ?? "",
    source_name: sourceName,
    customer_name: input.customerName,
    customer_phone: formatReportPhone(input.customerPhone),
    shipping_phone: formatReportPhone(input.shippingPhone),
    customer_email: input.customerEmail ?? "",
    last_purchase_date: input.lastPurchaseDate?.trim() ?? "",
    allocated_merchant: input.allocatedMerchant?.trim() ?? "",
    billing_address: input.billingAddress,
    shipping_address: input.shippingAddress,
    fulfillment_status: resolveExportFulfillmentStatus(input),
    subtotal: input.subtotalPrice ?? "",
    discounts: input.discounts ?? "",
    shipping_total: input.shippingTotal ?? "",
    grand_total: input.grandTotal,
    item_count: String(input.itemCount),
    invoice_date: formatIsoDate(input.createdAt),
    month: `${input.createdAt.getUTCFullYear()} : ${month}`,
    merchant: input.merchantName,
    coupon_code: input.couponCode ?? input.merchantCouponCode ?? "",
    status: resolveInvoiceStatus(input),
    payment_gateway: summarizePaymentGateway(input.paymentGateway),
    koko_ref_number: input.kokoRefNumber?.trim() ?? "",
    payment_status: input.financialStatus ?? "",
    cancel_reason: resolveStoredCancelReason(input),
    company_name: input.companyName,
    pos_profile: input.posProfile ?? "",
    pos_warehouse: input.posWarehouse ?? "",
    shipping_service: input.shippingService,
    dispatched_date: formatIsoDate(input.dispatchedAt),
    dispatched_time: formatIsoTime(input.dispatchedAt),
    dispatched_by: input.dispatchedBy,
    printed_on: formatIsoDate(input.lastPrintedAt),
    printed_time: formatIsoTime(input.lastPrintedAt),
    printed_by: input.lastPrintedBy,
    delivery_completed_date: formatIsoDate(input.deliveryCompleteAt),
    delivery_completed_by: input.deliveryCompleteBy,
    completed_date: formatIsoDate(completedAt),
    completed_time: formatIsoTime(completedAt),
    completed_by: input.invoiceCompleteBy,
    pos_sale: isPosSaleSource(input.sourceName) ? "1" : "0",
    shipping_rule: input.shippingRule ?? "",
    created_by: input.createdBy,
  };
}

export function createOrderInvoiceItemRow(input: {
  invoiceNo: string;
  erpInvoiceId: string | null;
  sourceName: string;
  merchantCouponCode: string | null;
  couponCode: string | null;
  createdAt: Date;
  locationName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  sku: string | null;
  barcode: string | null;
  brand: string | null;
  productTitle: string;
  quantity: number;
  unitPrice: string;
  discountedPrice: string | null;
  afterDiscountTotal: string | null;
  lineTotal: string;
  fulfillmentStage: string | null;
  financialStatus: string | null;
  deliveryCompleteAt: Date | null;
  deliveryCompleteBy: string;
  invoiceCompleteAt: Date | null;
  fulfillmentStatus: string | null;
  paymentGateway: string;
  merchantName: string;
  createdBy: string;
  kokoRefNumber?: string | null;
  cancelReason?: string | null;
  returnCancelRemark?: string | null;
  returnRemark?: string | null;
  lastPurchaseDate?: string | null;
  allocatedMerchant?: string | null;
}): OrderInvoiceItemCsvRow {
  return {
    invoice_no: input.invoiceNo,
    erp_invoice_id: input.erpInvoiceId ?? "",
    source_name: formatSourceName(input.sourceName),
    merchant_coupon_code: input.merchantCouponCode ?? "",
    coupon_code: input.couponCode ?? "",
    invoice_date: formatIsoDate(input.createdAt),
    location_name: input.locationName,
    customer_name: input.customerName,
    customer_email: input.customerEmail ?? "",
    customer_phone: formatReportPhone(input.customerPhone),
    last_purchase_date: input.lastPurchaseDate?.trim() ?? "",
    allocated_merchant: input.allocatedMerchant?.trim() ?? "",
    sku: input.sku ?? "",
    barcode: input.barcode ?? "",
    brand: input.brand ?? "",
    product_title: input.productTitle,
    quantity: String(input.quantity),
    unit_price: input.unitPrice,
    unit_price_total: input.lineTotal,
    discounted_price: input.discountedPrice ?? "",
    after_discount_total: input.afterDiscountTotal ?? "",
    grand_total: input.afterDiscountTotal ?? input.lineTotal,
    status: resolveCompletionStatus(input) ?? input.fulfillmentStage ?? "",
    payment_status: input.financialStatus ?? "",
    cancel_reason: resolveStoredCancelReason(input),
    fulfillment_status: resolveExportFulfillmentStatus(input),
    payment_gateway: summarizePaymentGateway(input.paymentGateway),
    koko_ref_number: input.kokoRefNumber?.trim() ?? "",
    merchant_name: input.merchantName,
    created_by: input.createdBy,
    delivered_by: input.deliveryCompleteBy,
    delivery_completed_date: formatIsoDate(input.deliveryCompleteAt),
    invoice_complete_date: formatIsoDate(input.invoiceCompleteAt),
    // Same date OSF uses for month sales: delivery else invoice complete.
    completed_date: formatIsoDate(input.deliveryCompleteAt ?? input.invoiceCompleteAt),
    pos_sale: isPosSaleSource(input.sourceName) ? "1" : "0",
  };
}
