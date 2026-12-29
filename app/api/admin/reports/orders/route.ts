import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";

import { loadKokoRefNumbersForOrders } from "@/lib/approval-koko-list";
import { loadAssignedMerchantAliasMap } from "@/lib/customer-insight/allocation-summary";
import { attachSlimOrderRawPayloads } from "@/lib/orders/slim-raw-payload";
import { prisma } from "@/lib/prisma";
import { logReportDownload } from "@/lib/report-download-log";
import {
  dumpContactFieldsForPhone,
  dumpPhoneKeys,
  loadDumpContactFieldsByPhones,
} from "@/lib/reports/dump-contact-fields";
import {
  addDays,
  endOfDay,
  formatAddress,
  formatCsvDataLine,
  formatCsvHeaderLine,
  getCustomerName,
  startOfDay,
} from "@/lib/reports/csv";
import {
  DUMP_HAS_MORE_HEADER,
  DUMP_NEXT_CURSOR_HEADER,
  DUMP_PAGE_CONTACTS_HEADER,
  DUMP_TOTAL_HEADER,
  countCsvDataRows,
  dumpExposeHeaders,
  dumpInvoiceKeyPages,
  dumpKeyWindowFilter,
  readDumpKeyWindow,
} from "@/lib/reports/dump-download";
import {
  ADAPT_DUMP_INVOICE_PAGE_SIZE,
  ADAPT_DUMP_ITEM_PAGE_SIZE,
  adaptDumpCursor,
  buildAdaptCatalogMap,
  getHistoricalOrderInvoiceCsvHeaders,
  getHistoricalOrderInvoiceItemCsvHeaders,
  isHistoricalDumpRange,
  mapAdaptInvoiceToDumpInvoiceRow,
  mapAdaptInvoiceToDumpItemRows,
  matchAdaptCatalog,
  orderDumpCursor,
  orderDumpStartCursor,
  parseHistoricalDumpCursor,
  resolveDumpBrand,
  withCosmoDataSource,
  type AdaptCatalogHit,
} from "@/lib/reports/adapt-history-dump";
import {
  SNAPSHOT_MAX_AGE_MS,
  SNAPSHOT_MAX_CHANGED_ORDERS,
  SNAPSHOT_MAX_CHANGED_PHONES,
  findSnapshotChanges,
  isSnapshotStorageConfigured,
  loadDumpSnapshot,
  saveDumpSnapshot,
  type SnapshotKind,
  type DumpSnapshot,
  type SnapshotOrder,
} from "@/lib/reports/dump-snapshot";
import { dumpInvoiceShippingRuleFromStored } from "@/lib/reports/dump-invoice-shipping";
import { fetchErpPaymentLegsByInvoice } from "@/lib/book-notes/erp-payment-legs";
import {
  createOrderInvoiceItemRow,
  createOrderInvoiceRow,
  getOrderInvoiceCsvHeaders,
  getOrderInvoiceItemCsvHeaders,
  joinDumpCouponCodes,
  resolveDumpMerchantName,
  resolveDumpPaymentGateway,
} from "@/lib/reports/order-dump";
import {
  buildCouponToMerchantMap,
  getMerchantGroupUserMap,
  buildResignedCouponMap,
  resignedMerchantUserWhere,
} from "@/lib/merchant-groups";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import {
  getPaymentMethodInfo,
  orderAlreadyPaidByCardCheckout,
} from "@/lib/payment-method-label";
import { resolveOrderLineItemsPricing } from "@/lib/order-line-item-pricing";
import { resolveCustomerPhone, resolveShippingPhone } from "@/lib/order-sms-resolvers";
import { getOrderDumpPermission, getUtilityOrderDumpPermission } from "@/lib/report-permissions";
import { requirePermission } from "@/lib/rbac";
import { parseAppCalendarDayEnd, parseAppCalendarDayStart } from "@/lib/format-datetime";
import { timedReport } from "@/lib/reports/time-report";

type ReportKind = "invoice" | "invoice-item";
type RangeKind = "last-90" | "warehouse-360" | "historical-year" | "custom";

function parseReportKind(value: string | null): ReportKind {
  return value === "invoice-item" ? "invoice-item" : "invoice";
}

function parseRangeKind(value: string | null): RangeKind {
  if (value === "custom") return "custom";
  if (value === "warehouse-360") return "warehouse-360";
  if (value === "historical-year") return "historical-year";
  return "last-90";
}

function dumpOrderPaymentGateway(
  order: {
    paymentGatewayPrimary: string | null;
    paymentGatewayNames: string[];
    paymentEntries: Array<{ modeOfPayment: string | null }>;
    rawPayload: unknown;
    financialStatus?: string | null;
  },
  extraModes: string[] = [],
) {
  return resolveDumpPaymentGateway({
    paymentGatewayPrimary: order.paymentGatewayPrimary,
    paymentGatewayNames: order.paymentGatewayNames,
    paymentEntryModes: [
      ...order.paymentEntries.map((entry) => entry.modeOfPayment),
      ...extraModes,
    ],
    rawPayload: order.rawPayload,
    financialStatus: order.financialStatus,
  });
}

type DumpErpPaymentOrder = {
  id: string;
  name: string | null;
  erpnextInvoiceId: string | null;
  paymentGatewayPrimary: string | null;
  paymentGatewayNames: string[];
  paymentEntries: Array<{ modeOfPayment: string | null }>;
  rawPayload: unknown;
  financialStatus: string | null;
  companyLocation: {
    erpnextInstance: {
      baseUrl: string;
      apiKey: string;
      apiSecret: string;
    } | null;
  };
};

/** Live ERP Payment Entry modes for paid Cosmo rows that still lack a gateway. */
async function loadDumpErpPaymentModes(orders: DumpErpPaymentOrder[]) {
  const out = new Map<string, string[]>();
  const missing = orders.filter((order) => !dumpOrderPaymentGateway(order));
  if (missing.length === 0) return out;

  type CredBucket = {
    baseUrl: string;
    apiKey: string;
    apiSecret: string;
    orders: DumpErpPaymentOrder[];
  };
  const byCred = new Map<string, CredBucket>();

  for (const order of missing) {
    const instance = order.companyLocation.erpnextInstance;
    if (!instance?.baseUrl || !instance.apiKey || !instance.apiSecret) continue;
    const key = `${instance.baseUrl}::${instance.apiKey}`;
    const bucket = byCred.get(key) ?? {
      baseUrl: instance.baseUrl,
      apiKey: instance.apiKey,
      apiSecret: instance.apiSecret,
      orders: [],
    };
    bucket.orders.push(order);
    byCred.set(key, bucket);
  }

  await Promise.all(
    [...byCred.values()].map(async (bucket) => {
      const invoiceNames = bucket.orders
        .map((order) => order.erpnextInvoiceId?.trim() || order.name?.trim() || "")
        .filter(Boolean);
      if (invoiceNames.length === 0) return;
      const legsByInvoice = await fetchDumpErpPaymentLegs({
        baseUrl: bucket.baseUrl,
        apiKey: bucket.apiKey,
        apiSecret: bucket.apiSecret,
        invoiceNames,
      });
      for (const order of bucket.orders) {
        const invoice = order.erpnextInvoiceId?.trim() || order.name?.trim() || "";
        if (!invoice) continue;
        const modes = (legsByInvoice.get(invoice) ?? [])
          .map((leg) => leg.modeOfPayment?.trim() ?? "")
          .filter(Boolean);
        if (modes.length > 0) out.set(order.id, modes);
      }
    }),
  );

  return out;
}

const DUMP_ERP_BUDGET_MS = 4500;
const DUMP_ERP_INVOICE_CHUNK = 60;
const DUMP_ERP_WORKERS = 4;
const DUMP_REFERENCE_TTL_MS = 2 * 60 * 1000;

type DumpReferenceData = {
  expiresAt: number;
  couponToMerchant: ReturnType<typeof buildCouponToMerchantMap>;
  resignedCoupons: ReturnType<typeof buildResignedCouponMap>;
  userToGroup: Awaited<ReturnType<typeof getMerchantGroupUserMap>>;
  shopifyUserIdToEmail: ReturnType<typeof buildShopifyUserIdToEmailMap>;
  erpnextUsernameToEmail: ReturnType<typeof buildErpnextUsernameToEmailMap>;
  vendorNames: string[];
  aliasToRoster: Awaited<ReturnType<typeof loadAssignedMerchantAliasMap>>;
  brandCatalog: Map<string, AdaptCatalogHit> | null;
};

const dumpReferenceCache = new Map<string, DumpReferenceData>();

/** Small ERP lookups in parallel, stopped after one shared budget so a dump page cannot stall on ERP. */
async function fetchDumpErpPaymentLegs(input: {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  invoiceNames: string[];
}) {
  const names = [...new Set(input.invoiceNames.map((name) => name.trim()).filter(Boolean))];
  const merged: Awaited<ReturnType<typeof fetchErpPaymentLegsByInvoice>> = new Map();
  const chunks: string[][] = [];
  for (let i = 0; i < names.length; i += DUMP_ERP_INVOICE_CHUNK) {
    chunks.push(names.slice(i, i + DUMP_ERP_INVOICE_CHUNK));
  }
  const deadline = Date.now() + DUMP_ERP_BUDGET_MS;
  let index = 0;

  const worker = async () => {
    while (index < chunks.length) {
      const remaining = deadline - Date.now();
      if (remaining < 400) return;
      const invoiceNames = chunks[index];
      index += 1;
      const part = await fetchErpPaymentLegsByInvoice({
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        apiSecret: input.apiSecret,
        invoiceNames,
        timeoutMs: remaining,
      });
      for (const [invoice, legs] of part) merged.set(invoice, legs);
    }
  };

  await Promise.all(Array.from({ length: Math.min(DUMP_ERP_WORKERS, chunks.length) }, () => worker()));
  return merged;
}

async function loadDumpBrandCatalog(companyId: string) {
  const catalogItems = await prisma.productItem.findMany({
    where: { companyId, sku: { not: null } },
    select: { sku: true, barcode: true, vendor: { select: { name: true } } },
  });
  return buildAdaptCatalogMap(
    catalogItems.map((item) => ({
      sku: item.sku,
      barcode: item.barcode,
      vendorName: item.vendor?.name ?? null,
    })),
  );
}

async function loadDumpReferenceData(companyId: string): Promise<DumpReferenceData> {
  const cached = dumpReferenceCache.get(companyId);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const [merchantUsers, resignedUsers, userToGroup, creatorUsers, vendors, aliasToRoster] = await Promise.all([
    prisma.user.findMany({
      where: { companyId, couponCodes: { isEmpty: false } },
      select: { id: true, knownName: true, name: true, email: true, couponCodes: true },
    }),
    prisma.user.findMany({
      where: resignedMerchantUserWhere(companyId),
      select: { id: true, knownName: true, name: true, email: true, couponCodes: true, employeeProfile: { select: { resignedAt: true } } },
    }),
    getMerchantGroupUserMap(companyId),
    prisma.user.findMany({
      where: {
        companyId,
        OR: [{ shopifyUserIds: { isEmpty: false } }, { erpnextUsername: { not: null } }],
      },
      select: { email: true, shopifyUserIds: true, erpnextUsername: true },
    }),
    prisma.vendor.findMany({
      where: { companyId },
      select: { name: true },
      orderBy: { name: "asc" },
    }),
    loadAssignedMerchantAliasMap(companyId),
  ]);

  const data: DumpReferenceData = {
    expiresAt: Date.now() + DUMP_REFERENCE_TTL_MS,
    couponToMerchant: buildCouponToMerchantMap(merchantUsers, userToGroup),
    resignedCoupons: buildResignedCouponMap(resignedUsers),
    userToGroup,
    shopifyUserIdToEmail: buildShopifyUserIdToEmailMap(creatorUsers),
    erpnextUsernameToEmail: buildErpnextUsernameToEmailMap(creatorUsers),
    vendorNames: vendors.map((vendor) => vendor.name),
    aliasToRoster,
    brandCatalog: null,
  };
  dumpReferenceCache.set(companyId, data);
  return data;
}

async function loadCachedDumpBrandCatalog(companyId: string, refs: DumpReferenceData) {
  if (!refs.brandCatalog) refs.brandCatalog = await loadDumpBrandCatalog(companyId);
  return refs.brandCatalog;
}

async function historicalDumpHasLiveOrders(where: Prisma.OrderWhereInput, knownCount: number | null) {
  if (knownCount != null) return knownCount > 0;
  const row = await prisma.order.findFirst({ where, select: { id: true } });
  return row != null;
}

async function loadOrderDumpPageLookups(input: {
  companyId: string;
  orders: DumpErpPaymentOrder[];
  refs: DumpReferenceData;
  includeBrandCatalog: boolean;
}) {
  const ids = input.orders.map((order) => order.id);
  const [manualCreatorEmails, kokoRefNumbers, erpPaymentModes, contactByPhone, brandCatalog] = await Promise.all([
    loadManualCreatorEmails(input.companyId, ids),
    loadKokoRefNumbersForOrders(input.companyId, ids),
    loadDumpErpPaymentModes(input.orders),
    loadDumpContactFieldsByPhones(
      input.companyId,
      input.orders.map((order) => resolveCustomerPhone(order)),
      input.refs.aliasToRoster,
    ),
    input.includeBrandCatalog
      ? loadCachedDumpBrandCatalog(input.companyId, input.refs)
      : Promise.resolve(new Map<string, AdaptCatalogHit>()),
  ]);
  return { manualCreatorEmails, kokoRefNumbers, erpPaymentModes, contactByPhone, brandCatalog };
}

function dumpLineBrand(input: {
  sku: string | null;
  productTitle: string | null;
  vendorName: string | null | undefined;
  rawPayload: Prisma.JsonValue | null;
  shopifyLineItemId: string;
  index: number;
  vendorNames: string[];
  catalog: Map<string, AdaptCatalogHit>;
}) {
  const catalogHit = matchAdaptCatalog(input.catalog, input.sku);
  return resolveDumpBrand({
    catalogBrand: input.vendorName?.trim() || catalogHit.brand || null,
    payloadBrand: getPayloadLineItemBrand({
      rawPayload: input.rawPayload,
      shopifyLineItemId: input.shopifyLineItemId,
      sku: input.sku,
      index: input.index,
    }),
    productTitle: input.productTitle,
    vendorNames: input.vendorNames,
  });
}

function getRangeBounds(range: RangeKind, year: number | null, fromYmd: string | null, toYmd: string | null) {
  const now = new Date();
  if (range === "custom") {
    const from = parseAppCalendarDayStart(fromYmd);
    const to = parseAppCalendarDayEnd(toYmd);
    if (!from || !to) {
      return { error: "Invalid date range. Use YYYY-MM-DD dates." };
    }
    if (from > to) {
      return { error: "From date cannot be after To date." };
    }
    return { from, to, label: `${fromYmd}-to-${toYmd}` };
  }

  if (range === "warehouse-360") {
    const yesterday = addDays(startOfDay(now), -1);
    const to = endOfDay(yesterday);
    const from = startOfDay(addDays(yesterday, -359));
    return { from, to, label: "warehouse-360" };
  }

  if (range === "historical-year") {
    const safeYear = year && Number.isFinite(year) ? year : now.getFullYear();
    return {
      from: new Date(Date.UTC(safeYear, 0, 1, 0, 0, 0, 0)),
      to: new Date(Date.UTC(safeYear, 11, 31, 23, 59, 59, 999)),
      label: String(safeYear),
    };
  }

  return {
    from: startOfDay(addDays(now, -89)),
    to: endOfDay(now),
    label: "last-90",
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }));

  return results;
}

async function writeOrderedConcurrentLines<T>(
  items: T[],
  write: (text: string) => void,
  mapper: (item: T, index: number) => Promise<string>,
  concurrency = 4,
) {
  if (items.length === 0) return;
  const pending: Array<string | undefined> = new Array(items.length);
  let next = 0;
  await mapWithConcurrency(items, concurrency, async (item, index) => {
    pending[index] = await mapper(item, index);
    while (next < pending.length && pending[next] != null) {
      write(pending[next]!);
      next += 1;
    }
    return pending[index]!;
  });
}

function decimalToString(value: Prisma.Decimal | null) {
  return value ? value.toString() : "";
}

function getUserDisplayName(user: {
  knownName?: string | null;
  name?: string | null;
  email?: string | null;
} | null | undefined) {
  return user?.knownName?.trim() || user?.name?.trim() || user?.email?.trim() || "";
}

function getShippingService(order: {
  sourceName: string;
  locationName: string;
  dispatchedToCustomer?: boolean | null;
  dispatchedByRider?: { knownName?: string | null; name: string | null; mobile?: string | null } | null;
  dispatchedByCourierService?: { name: string } | null;
}) {
  const source = order.sourceName.toLowerCase();
  if (source.includes("erpnext-pos") || source.includes("erpnext pos")) return order.locationName;
  if (order.dispatchedToCustomer) return "Customer pickup";
  if (order.dispatchedByRider) {
    return getUserDisplayName(order.dispatchedByRider) || order.dispatchedByRider.mobile || "Rider";
  }
  return order.dispatchedByCourierService?.name ?? "";
}

function buildShopifyUserIdToEmailMap(
  users: Array<{ email: string | null; shopifyUserIds: string[] }>
) {
  const shopifyUserIdToEmail = new Map<string, string>();
  for (const user of users) {
    const email = user.email?.trim();
    if (!email) continue;
    for (const shopifyUserId of user.shopifyUserIds) {
      const normalized = shopifyUserId.trim();
      if (normalized && !shopifyUserIdToEmail.has(normalized)) {
        shopifyUserIdToEmail.set(normalized, email);
      }
    }
  }
  return shopifyUserIdToEmail;
}

function buildErpnextUsernameToEmailMap(
  users: Array<{ email: string | null; erpnextUsername: string | null }>
) {
  const erpnextUsernameToEmail = new Map<string, string>();
  for (const user of users) {
    const email = user.email?.trim();
    const username = user.erpnextUsername?.trim().toLowerCase();
    if (email && username && !erpnextUsernameToEmail.has(username)) {
      erpnextUsernameToEmail.set(username, email);
    }
  }
  return erpnextUsernameToEmail;
}

function getRawPayloadString(rawPayload: Prisma.JsonValue | null | undefined, key: string) {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) return null;
  const top = rawPayload as Record<string, unknown>;
  const data = top.data;
  const value =
    top[key] ??
    (data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)[key]
      : undefined);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function getPayloadLineItems(rawPayload: Prisma.JsonValue | null | undefined): Array<Record<string, unknown>> {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) return [];
  const lineItems = (rawPayload as Record<string, unknown>).line_items;
  if (!Array.isArray(lineItems)) return [];
  return lineItems.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
}

function getPayloadLineItemBrand(input: {
  rawPayload: Prisma.JsonValue | null;
  shopifyLineItemId: string;
  sku: string | null;
  index: number;
}) {
  const payloadItems = getPayloadLineItems(input.rawPayload);
  const matched =
    payloadItems.find((item) => item.id != null && String(item.id) === input.shopifyLineItemId) ??
    payloadItems.find((item) => input.sku && typeof item.sku === "string" && item.sku.trim() === input.sku.trim()) ??
    payloadItems[input.index];
  const vendor = matched?.vendor;
  return typeof vendor === "string" && vendor.trim() ? vendor.trim() : null;
}

function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function resolveOrderCreatedByEmail(input: {
  sourceName: string;
  shopifyUserId: string | null;
  customerEmail: string | null;
  assignedMerchantEmail: string | null;
  rawPayload: Prisma.JsonValue | null;
  auditLogEmail: string | null;
  shopifyUserIdToEmail: Map<string, string>;
  erpnextUsernameToEmail: Map<string, string>;
}) {
  if (input.auditLogEmail?.trim()) return input.auditLogEmail.trim();

  if (input.shopifyUserId) {
    const email = input.shopifyUserIdToEmail.get(input.shopifyUserId.trim());
    if (email) return email;
  }

  const sourceName = input.sourceName.toLowerCase();
  if ((sourceName === "pos" || sourceName === "manual") && input.assignedMerchantEmail?.trim()) {
    return input.assignedMerchantEmail.trim();
  }

  const owner = getRawPayloadString(input.rawPayload, "owner");
  if (owner) {
    if (looksLikeEmail(owner)) return owner;
    const email = input.erpnextUsernameToEmail.get(owner.toLowerCase());
    if (email) return email;
  }

  if ((sourceName === "web" || sourceName === "shopify") && input.customerEmail?.trim()) {
    return input.customerEmail.trim();
  }

  return "";
}

function dumpMerchantName(input: {
  merchantCouponCode: string | null;
  discountCouponCode?: string | null;
  couponToMerchant: Map<string, { id: string | null; name: string }>;
  resignedCoupons?: ReturnType<typeof buildResignedCouponMap>;
  orderDate?: Date | null;
  assignedMerchant: { id: string; knownName: string | null; name: string | null; email: string | null } | null;
  userToGroup: Map<string, { id: string; name: string }>;
}) {
  return resolveDumpMerchantName({
    merchantCouponCode: input.merchantCouponCode,
    discountCouponCode: input.discountCouponCode,
    couponToMerchant: input.couponToMerchant,
    resignedCoupons: input.resignedCoupons,
    orderDate: input.orderDate,
    assignedMerchantId: input.assignedMerchant?.id ?? null,
    assignedMerchantName: getUserDisplayName(input.assignedMerchant),
    userToGroup: input.userToGroup,
  });
}

function getReportLabel(report: ReportKind, range: RangeKind) {
  if (report === "invoice-item") {
    if (range === "warehouse-360") return "Web-site Invoice Item Detail (Invoice Wise) [Processed Up to Last Day]";
    if (range === "historical-year" || range === "custom") return "Historical Invoice Item Details";
    return "Web-site Invoice Item Detail (Invoice/Item Wise) [Last 90 Days]";
  }

  if (range === "warehouse-360") return "Web-site Invoice Detail (Invoice Wise 360 Days) [Processed Up to Last Day]";
  if (range === "historical-year" || range === "custom") return "Historical Invoice Details";
  return "Web-site Invoice Detail (Invoice Wise) [Last 90 Days]";
}

/**
 * One HTTP page, sized to stay under the ~4.5MB response cap.
 * A single 22k-row stream was cut at 18,327. The client concatenates pages.
 * Invoice dumps also accept a keyset window so several pages can be built at once.
 * createdAt + id only so the cursor stays stable.
 */
const DUMP_INVOICE_EXPORT_ORDERS = 2000;
/** Extra rows allowed inside a window when orders are inserted mid-download. */
const DUMP_INVOICE_WINDOW_SLACK = 50;
const DUMP_ITEM_EXPORT_ORDERS = 400;
const DUMP_ORDER_ORDER_BY = [
  { createdAt: "desc" as const },
  { id: "desc" as const },
];

const ORDER_DUMP_BASE_INCLUDE = {
  companyLocation: {
    select: {
      name: true,
      erpnextCompany: true,
      erpnextInstance: { select: { baseUrl: true, apiKey: true, apiSecret: true } },
    },
  },
  assignedMerchant: { select: { id: true, knownName: true, name: true, email: true, couponCodes: true } },
  dispatchedBy: { select: { knownName: true, name: true, email: true } },
  dispatchedByRider: { select: { knownName: true, name: true, mobile: true } },
  dispatchedByCourierService: { select: { name: true } },
  lastPrintedBy: { select: { knownName: true, name: true, email: true } },
  deliveryCompleteBy: { select: { knownName: true, name: true, email: true } },
  invoiceCompleteBy: { select: { knownName: true, name: true, email: true } },
  paymentEntries: { select: { modeOfPayment: true } },
  returns: {
    orderBy: { returnDate: "desc" as const },
    take: 1,
    select: { cancelRemark: true, returnRemark: true },
  },
} as const;

const ORDER_DUMP_INVOICE_INCLUDE = {
  ...ORDER_DUMP_BASE_INCLUDE,
  _count: { select: { lineItems: true } },
} as const;

const ORDER_DUMP_ITEM_INCLUDE = {
  ...ORDER_DUMP_BASE_INCLUDE,
  lineItems: {
    include: {
      productItem: {
        select: {
          sku: true,
          barcode: true,
          productTitle: true,
          vendor: { select: { name: true } },
        },
      },
    },
  },
} as const;

const YEAR_HISTORY_DUMP_SELECT = {
  id: true,
  salesInvoiceNo: true,
  salesInvoiceMasterId: true,
  invoiceDate: true,
  ttlAmount: true,
  locationName: true,
  paymentMethod: true,
  rawPaymentContext: true,
  financialStatus: true,
  merchantKnownName: true,
  lineItems: true,
  origin: true,
  importBatchId: true,
  companyLocation: { select: { companyId: true, name: true } },
  contact: {
    select: {
      companyId: true,
      name: true,
      phoneNumber: true,
      email: true,
      address: true,
      lastPurchaseAt: true,
      purchaseLastOrderAt: true,
      assignedMerchant: true,
    },
  },
} satisfies Prisma.AdaptPurchaseHistorySelect;

async function loadManualCreatorEmails(companyId: string, orderIds: string[]) {
  const orderIdToManualCreatorEmail = new Map<string, string>();
  if (orderIds.length === 0) return orderIdToManualCreatorEmail;
  const logs = await prisma.auditLog.findMany({
    where: {
      companyId,
      action: "manual_order_created",
      entityType: "Order",
      entityId: { in: orderIds },
    },
    orderBy: { createdAt: "asc" },
    select: {
      entityId: true,
      actorUser: { select: { email: true } },
    },
  });
  for (const log of logs) {
    const email = log.actorUser?.email?.trim();
    if (log.entityId && email && !orderIdToManualCreatorEmail.has(log.entityId)) {
      orderIdToManualCreatorEmail.set(log.entityId, email);
    }
  }
  return orderIdToManualCreatorEmail;
}

type LiveItemContext = {
  orderIdToManualCreatorEmail: Map<string, string>;
  orderIdToKokoRefNumber: Map<string, string>;
  erpPaymentModes: Map<string, string[]>;
  contactByPhone: Awaited<ReturnType<typeof loadDumpContactFieldsByPhones>>;
  refs: DumpReferenceData;
  brandCatalog: Map<string, AdaptCatalogHit>;
};

/** CSV rows for one live order. The page download and the saved copy both use this. */
async function buildLiveItemRows(
  order: Prisma.OrderGetPayload<{ include: typeof ORDER_DUMP_ITEM_INCLUDE }>,
  ctx: LiveItemContext,
) {
  const { orderIdToManualCreatorEmail, orderIdToKokoRefNumber, erpPaymentModes, contactByPhone, brandCatalog } = ctx;
  const { couponToMerchant, resignedCoupons, userToGroup, shopifyUserIdToEmail, erpnextUsernameToEmail, vendorNames } = ctx.refs;
  const customerName =
    getCustomerName(order.shippingAddress) ||
    getCustomerName(order.billingAddress) ||
    order.customerEmail ||
    "";
  const paymentGateway = dumpOrderPaymentGateway(
    order,
    erpPaymentModes.get(order.id) ?? [],
  );
  const invoiceNo = order.name ?? order.orderNumber ?? order.shopifyOrderId;
  const customerPhone = resolveCustomerPhone(order) ?? null;
  const contactFields = dumpContactFieldsForPhone(contactByPhone, customerPhone);
  const createdBy = resolveOrderCreatedByEmail({
    sourceName: order.sourceName,
    shopifyUserId: order.shopifyUserId,
    customerEmail: order.customerEmail,
    assignedMerchantEmail: order.assignedMerchant?.email ?? null,
    rawPayload: order.rawPayload,
    auditLogEmail: orderIdToManualCreatorEmail.get(order.id) ?? null,
    shopifyUserIdToEmail,
    erpnextUsernameToEmail,
  });

  const merchantCouponCode = getMerchantCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload,
    assignedMerchantCouponCodes: order.assignedMerchant?.couponCodes ?? null,
  });
  const couponCode = getOrderDiscountCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload,
  });
  const merchantName = dumpMerchantName({
    merchantCouponCode,
    discountCouponCode: couponCode,
    couponToMerchant,
    resignedCoupons,
    orderDate: order.createdAt,
    assignedMerchant: order.assignedMerchant,
    userToGroup,
  });

  const linePricing = await resolveOrderLineItemsPricing({
    sourceName: order.sourceName,
    rawPayload: order.rawPayload,
    name: order.name,
    erpnextInvoiceId: order.erpnextInvoiceId,
    erpnextInstance: order.companyLocation.erpnextInstance,
    allowLiveErpLookup: false,
    lineItems: order.lineItems.map((item) => ({
      sku: item.productItem.sku,
      quantity: item.quantity,
      price: item.price.toString(),
    })),
  });
  const hasLineLevelDiscount = linePricing.some(
    (pricing) => pricing.originalPrice != null || pricing.originalTotal != null,
  );
  const orderDiscount = !hasLineLevelDiscount && order.totalDiscounts?.gt(0)
    ? order.totalDiscounts
    : null;
  const orderItemSubtotal = orderDiscount
    ? linePricing.reduce(
        (sum, pricing, index) => {
          const fallbackTotal = new Prisma.Decimal(order.lineItems[index]?.price ?? 0)
            .mul(order.lineItems[index]?.quantity ?? 0);
          return sum.add(new Prisma.Decimal(pricing.originalTotal ?? pricing.saleTotal ?? fallbackTotal));
        },
        new Prisma.Decimal(0),
      )
    : new Prisma.Decimal(0);

  const itemRows = order.lineItems.map((item, index) => {
    const pricing = linePricing[index];
    const unitPrice = pricing?.originalPrice ?? pricing?.salePrice ?? item.price.toString();
    const lineTotal = pricing?.originalTotal ?? pricing?.saleTotal ?? new Prisma.Decimal(item.price).mul(item.quantity).toString();
    const hasDiscount = pricing?.originalPrice != null || pricing?.originalTotal != null;
    let discountedPrice = hasDiscount ? (pricing?.salePrice ?? item.price.toString()) : null;
    let afterDiscountTotal = hasDiscount ? (pricing?.saleTotal ?? new Prisma.Decimal(item.price).mul(item.quantity).toString()) : null;

    if (!hasDiscount && orderDiscount && orderItemSubtotal.gt(0) && item.quantity > 0) {
      const lineTotalDecimal = new Prisma.Decimal(lineTotal);
      const allocatedDiscount = Prisma.Decimal.min(
        lineTotalDecimal,
        orderDiscount.mul(lineTotalDecimal).div(orderItemSubtotal),
      );
      const allocatedTotal = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        lineTotalDecimal.minus(allocatedDiscount),
      );
      afterDiscountTotal = allocatedTotal.toDecimalPlaces(2).toString();
      discountedPrice = allocatedTotal.div(item.quantity).toDecimalPlaces(2).toString();
    }

    return createOrderInvoiceItemRow({
      invoiceNo,
      erpInvoiceId: order.erpnextInvoiceId,
      sourceName: order.sourceName,
      merchantCouponCode,
      couponCode,
      createdAt: order.createdAt,
      locationName: order.companyLocation.name,
      customerName,
      customerEmail: order.customerEmail,
      customerPhone,
      lastPurchaseDate: contactFields.lastPurchaseDate,
      allocatedMerchant: contactFields.allocatedMerchant,
      sku: item.productItem.sku,
      barcode: item.productItem.barcode,
      brand: dumpLineBrand({
        sku: item.productItem.sku,
        productTitle: item.productItem.productTitle,
        vendorName: item.productItem.vendor?.name,
        rawPayload: order.rawPayload,
        shopifyLineItemId: item.shopifyLineItemId,
        index,
        vendorNames,
        catalog: brandCatalog,
      }),
      productTitle: item.productItem.productTitle,
      quantity: item.quantity,
      unitPrice,
      discountedPrice,
      afterDiscountTotal,
      lineTotal,
      fulfillmentStage: order.fulfillmentStage,
      financialStatus: order.financialStatus,
      cancelReason: order.cancelReason,
      returnCancelRemark: order.returns[0]?.cancelRemark,
      returnRemark: order.returns[0]?.returnRemark,
      deliveryCompleteAt: order.deliveryCompleteAt,
      deliveryCompleteBy: getUserDisplayName(order.deliveryCompleteBy),
      invoiceCompleteAt: order.invoiceCompleteAt,
      fulfillmentStatus: order.fulfillmentStatus,
      paymentGateway,
      merchantName,
      createdBy,
      kokoRefNumber: orderIdToKokoRefNumber.get(order.id) ?? "",
    });
  });

  return itemRows;
}

type LiveInvoiceContext = Omit<LiveItemContext, "brandCatalog">;

/** CSV row for one live invoice (Dump 2). The page download and the saved copy both use this. */
function buildLiveInvoiceRow(
  order: Prisma.OrderGetPayload<{ include: typeof ORDER_DUMP_INVOICE_INCLUDE }>,
  ctx: LiveInvoiceContext,
) {
  const { orderIdToManualCreatorEmail, orderIdToKokoRefNumber, erpPaymentModes, contactByPhone } = ctx;
  const { couponToMerchant, resignedCoupons, userToGroup, shopifyUserIdToEmail, erpnextUsernameToEmail } = ctx.refs;
    const customerName =
      getCustomerName(order.shippingAddress) ||
      getCustomerName(order.billingAddress) ||
      order.customerEmail ||
      "";
    const paymentGateway = dumpOrderPaymentGateway(
      order,
      erpPaymentModes.get(order.id) ?? [],
    );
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
    const couponCode = joinDumpCouponCodes(merchantCouponCode, discountCoupon);
    const merchantName = dumpMerchantName({
      merchantCouponCode,
      discountCouponCode: discountCoupon,
      couponToMerchant,
      resignedCoupons,
      orderDate: order.createdAt,
      assignedMerchant: order.assignedMerchant,
      userToGroup,
    });
    const invoiceNo = order.name ?? order.orderNumber ?? order.shopifyOrderId;
    const customerPhone = resolveCustomerPhone(order) ?? null;
    const contactFields = dumpContactFieldsForPhone(contactByPhone, customerPhone);
    const createdBy = resolveOrderCreatedByEmail({
      sourceName: order.sourceName,
      shopifyUserId: order.shopifyUserId,
      customerEmail: order.customerEmail,
      assignedMerchantEmail: order.assignedMerchant?.email ?? null,
      rawPayload: order.rawPayload,
      auditLogEmail: orderIdToManualCreatorEmail.get(order.id) ?? null,
      shopifyUserIdToEmail,
      erpnextUsernameToEmail,
    });
    const shippingAddress = formatAddress(order.shippingAddress);
    const shippingRule = dumpInvoiceShippingRuleFromStored({
      totalShipping: decimalToString(order.totalShipping),
      shippingLines: order.shippingLines,
      rawPayload: order.rawPayload,
      sourceName: order.sourceName,
      discountCodes: order.discountCodes,
      dispatchedToCustomer: order.dispatchedToCustomer,
      shippingAddress,
    });

    return createOrderInvoiceRow({
      invoiceNo,
      erpInvoiceId: order.erpnextInvoiceId,
      sourceName: order.sourceName,
      merchantCouponCode,
      couponCode,
      merchantName,
      fulfillmentStage: order.fulfillmentStage,
      shippingService: getShippingService({
        ...order,
        locationName: order.companyLocation.name,
      }),
      createdAt: order.createdAt,
      companyName: order.companyLocation.erpnextCompany ?? order.companyLocation.name,
      posProfile: order.posProfile ?? null,
      posWarehouse: order.erpnextWarehouse ?? null,
      customerName,
      customerEmail: order.customerEmail,
      customerPhone,
      lastPurchaseDate: contactFields.lastPurchaseDate,
      allocatedMerchant: contactFields.allocatedMerchant,
      shippingPhone: resolveShippingPhone(order) ?? null,
      billingAddress: formatAddress(order.billingAddress),
      shippingAddress,
      financialStatus: order.financialStatus,
      cancelReason: order.cancelReason,
      returnCancelRemark: order.returns[0]?.cancelRemark,
      returnRemark: order.returns[0]?.returnRemark,
      fulfillmentStatus: order.fulfillmentStatus,
      paymentGateway,
      subtotalPrice: decimalToString(order.subtotalPrice),
      discounts: decimalToString(order.totalDiscounts),
      shippingTotal: decimalToString(order.totalShipping),
      grandTotal: order.totalPrice.toString(),
      itemCount: order._count.lineItems,
      printCount: order.printCount,
      packageReadyAt: order.packageReadyAt,
      dispatchedAt: order.dispatchedAt,
      dispatchedBy: getUserDisplayName(order.dispatchedBy),
      lastPrintedAt: order.lastPrintedAt,
      lastPrintedBy: getUserDisplayName(order.lastPrintedBy),
      revertedFromInvoiceCompleteAt: order.revertedFromInvoiceCompleteAt,
      deliveryCompleteAt: order.deliveryCompleteAt,
      deliveryCompleteBy: getUserDisplayName(order.deliveryCompleteBy),
      invoiceCompleteAt: order.invoiceCompleteAt,
      invoiceCompleteBy: orderAlreadyPaidByCardCheckout(order)
        ? getPaymentMethodInfo({
            paymentGatewayPrimary: order.paymentGatewayPrimary,
            paymentGatewayNames: order.paymentGatewayNames,
          }).label
        : getUserDisplayName(order.invoiceCompleteBy),
      shippingRule,
      createdBy,
      kokoRefNumber: orderIdToKokoRefNumber.get(order.id) ?? "",
  });
}

/** Saved-copy entries for these orders, one page of lookups at a time. */
const SNAPSHOT_BUILD_PAGES_AT_ONCE = 3;

async function buildSnapshotOrders(companyId: string, orderIds: string[], headers: string[], kind: SnapshotKind) {
  const refs = await loadDumpReferenceData(companyId);
  const isItem = kind !== "invoice-90";
  const brandCatalog = isItem ? await loadCachedDumpBrandCatalog(companyId, refs) : new Map<string, AdaptCatalogHit>();
  const pageSize = isItem ? DUMP_ITEM_EXPORT_ORDERS : DUMP_INVOICE_EXPORT_ORDERS;
  const out: SnapshotOrder[] = [];
  const cells = (row: unknown) => headers.map((header) => (row as Record<string, string>)[header] ?? "");
  const pages: string[][] = [];
  for (let i = 0; i < orderIds.length; i += pageSize) pages.push(orderIds.slice(i, i + pageSize));
  // A few pages at once: a first download builds the whole report inside one request.
  const buildPage = async (pageIds: string[]) => {
    const part: SnapshotOrder[] = [];
    const where = { companyId, id: { in: pageIds } };
    const orders = isItem
      ? await attachSlimOrderRawPayloads(await prisma.order.findMany({ where, omit: { rawPayload: true }, include: ORDER_DUMP_ITEM_INCLUDE }))
      : await attachSlimOrderRawPayloads(await prisma.order.findMany({ where, omit: { rawPayload: true }, include: ORDER_DUMP_INVOICE_INCLUDE }));
    const lookups = await loadOrderDumpPageLookups({ companyId, orders, refs, includeBrandCatalog: false });
    const ctx: LiveItemContext = {
      orderIdToManualCreatorEmail: lookups.manualCreatorEmails,
      orderIdToKokoRefNumber: lookups.kokoRefNumbers,
      erpPaymentModes: lookups.erpPaymentModes,
      contactByPhone: lookups.contactByPhone,
      refs,
      brandCatalog,
    };
    for (const order of orders) {
      const rows = isItem
        ? (await buildLiveItemRows(order as Prisma.OrderGetPayload<{ include: typeof ORDER_DUMP_ITEM_INCLUDE }>, ctx)).map(cells)
        : [cells(buildLiveInvoiceRow(order as Prisma.OrderGetPayload<{ include: typeof ORDER_DUMP_INVOICE_INCLUDE }>, ctx))];
      part.push([order.id, resolveCustomerPhone(order) ?? "", rows]);
    }
    return part;
  };
  for (let i = 0; i < pages.length; i += SNAPSHOT_BUILD_PAGES_AT_ONCE) {
    for (const part of await Promise.all(pages.slice(i, i + SNAPSHOT_BUILD_PAGES_AT_ONCE).map(buildPage))) out.push(...part);
  }
  return out;
}

async function dumpOrderIds(companyId: string, from: Date, to: Date) {
  const rows = await prisma.order.findMany({
    where: { companyId, createdAt: { gte: from, lte: to } },
    orderBy: DUMP_ORDER_ORDER_BY,
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** Builds the whole report and saves it. Stamped before reading, so anything changed meanwhile is redone on download. */
async function buildAndSaveSnapshot(companyId: string, kind: SnapshotKind, from: Date, to: Date, headers: string[]) {
  const builtAt = new Date().toISOString();
  const ids = await dumpOrderIds(companyId, from, to);
  // Saved only when every page succeeded; a failure leaves the previous copy.
  const snapshot: DumpSnapshot = { builtAt, headers, orders: await buildSnapshotOrders(companyId, ids, headers, kind) };
  await saveDumpSnapshot(companyId, kind, snapshot);
  console.log(`[report-snapshot] ${kind} built: ${snapshot.orders.length} orders in ${Date.now() - Date.parse(builtAt)}ms`);
  return snapshot;
}

/** Nightly: rebuild every company's saved report (360-day items by default, or kind=invoice-90 / item-90). */
async function buildSavedItemDumps(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const authorized = secret
    ? request.headers.get("authorization") === `Bearer ${secret}`
    : process.env.NODE_ENV !== "production";
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSnapshotStorageConfigured()) return NextResponse.json({ ok: true, skipped: "No report storage" });

  const asked = request.nextUrl.searchParams.get("kind");
  const kind: SnapshotKind = asked === "invoice-90" || asked === "item-90" ? asked : "item-360";
  const { from, to } = getRangeBounds(kind === "item-360" ? "warehouse-360" : "last-90", null, null, null) as { from: Date; to: Date };
  const headers = kind === "invoice-90" ? getOrderInvoiceCsvHeaders(false) : getOrderInvoiceItemCsvHeaders(false);
  const companies = await prisma.company.findMany({ select: { id: true } });
  for (const { id: companyId } of companies) {
    // shortcut: one function run (item ~72 pages, ~10 min); split the build when it nears maxDuration.
    await buildAndSaveSnapshot(companyId, kind, from, to, headers);
  }
  return NextResponse.json({ ok: true, companies: companies.length });
}

/** Past this the saved report is abandoned for the live download. */
const SAVED_DUMP_BUDGET_MS = 45_000;

/** The saved report, brought up to date with what changed since it was built. */
async function savedItemDump(companyId: string, kind: SnapshotKind, from: Date, to: Date, headers: string[], columns: string[]): Promise<NextResponse | { csv: string; total: number; builtAt: Date }> {
  const startedAt = Date.now();
  const unavailable = (reason: string) => {
    console.warn(`[report-snapshot] ${kind} not used: ${reason}`);
    return NextResponse.json({ error: `${reason} Use the full live download.` }, { status: 409 });
  };
  if (!isSnapshotStorageConfigured()) return unavailable("Saved reports are not set up.");
  // Never built here: that takes minutes, while the button can start the live download at once.
  const lap = (step: string) => console.log(`[report-snapshot] ${kind} ${step} at ${Date.now() - startedAt}ms`);
  const snapshot = await loadDumpSnapshot(companyId, kind);
  lap("copy read");
  if (
    !snapshot ||
    Date.now() - new Date(snapshot.builtAt).getTime() > SNAPSHOT_MAX_AGE_MS ||
    snapshot.headers.join() !== headers.join()
  ) {
    return unavailable("No up-to-date saved report yet.");
  }
  const builtAt = new Date(snapshot.builtAt);

  // 5 minutes of slack for clock differences between servers.
  const [ids, changes] = await Promise.all([
    dumpOrderIds(companyId, from, to),
    findSnapshotChanges(companyId, new Date(builtAt.getTime() - 5 * 60_000)),
  ]);
  lap("changes found");
  const saved = new Map(snapshot.orders.map((entry) => [entry[0], entry]));
  const stale = ids.filter((id) => !saved.has(id) || changes.orderIds.has(id));
  if (stale.length > SNAPSHOT_MAX_CHANGED_ORDERS) return unavailable("Too much has changed since the saved report.");
  const rebuilt = new Map((await buildSnapshotOrders(companyId, stale, headers, kind)).map((entry) => [entry[0], entry]));

  lap("changed orders rebuilt");
  // Unchanged orders can still carry a customer who bought again or was re-allocated.
  const refs = await loadDumpReferenceData(companyId);
  lap("reference data loaded");
  const phones = new Set<string>();
  for (const id of ids) {
    const phone = rebuilt.has(id) ? "" : saved.get(id)?.[1];
    if (phone && dumpPhoneKeys(phone).some((key) => changes.phoneKeys.has(key))) phones.add(phone);
  }
  lap(`${phones.size} changed customers found`);
  if (phones.size > SNAPSHOT_MAX_CHANGED_PHONES) return unavailable("Too many customers changed since the saved report.");
  const contactByPhone = await loadDumpContactFieldsByPhones(companyId, [...phones], refs.aliasToRoster);
  lap("customer fields loaded");
  const lastPurchaseColumn = headers.indexOf("last_purchase_date");
  const merchantColumn = headers.indexOf("allocated_merchant");

  const lines = [formatCsvHeaderLine(columns)];
  let total = 0;
  for (const id of ids) {
    const fresh = rebuilt.get(id);
    const entry = fresh ?? saved.get(id);
    if (!entry) continue; // deleted while this download ran
    const [, phone, rows] = entry;
    for (const cells of rows) {
      if (!fresh && phones.has(phone)) {
        const contact = dumpContactFieldsForPhone(contactByPhone, phone);
        cells[merchantColumn] = contact.allocatedMerchant;
        cells[lastPurchaseColumn] = contact.lastPurchaseDate;
      }
      lines.push(formatCsvDataLine(columns, Object.fromEntries(headers.map((header, i) => [header, cells[i]]))));
      total += 1;
    }
  }
  lap("csv built");
  console.log(`[report-snapshot] ${kind} served in ${Date.now() - startedAt}ms: ${stale.length} orders rebuilt, ${phones.size} customers refreshed, copy built ${snapshot.builtAt}`);
  return { csv: lines.join(""), total, builtAt };
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handleGet(request: NextRequest) {
  const source = request.nextUrl.searchParams.get("source");
  if (source === "build") return buildSavedItemDumps(request);
  const report = parseReportKind(request.nextUrl.searchParams.get("report"));
  const range = parseRangeKind(request.nextUrl.searchParams.get("range"));
  const omitCustomerPhone = request.nextUrl.searchParams.get("omit_customer_phone") === "1";
  if (omitCustomerPhone && range !== "last-90") {
    return NextResponse.json({ error: "Utility dumps are only available for last-90 reports" }, { status: 400 });
  }
  const permission = omitCustomerPhone
    ? getUtilityOrderDumpPermission(report)
    : getOrderDumpPermission(report, range);
  const auth = await requirePermission(permission);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const companyId = auth.context?.user?.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const yearParam = request.nextUrl.searchParams.get("year");
  const parsedYear = yearParam ? Number.parseInt(yearParam, 10) : null;
  const fromParam = request.nextUrl.searchParams.get("from");
  const toParam = request.nextUrl.searchParams.get("to");
  const bounds = getRangeBounds(
    range,
    parsedYear,
    fromParam,
    toParam,
  );
  if ("error" in bounds) {
    return NextResponse.json({ error: bounds.error }, { status: 400 });
  }
  const { from, to, label } = bounds;
  const after = request.nextUrl.searchParams.get("after")?.trim() ?? "";
  const dumpWindowResult = readDumpKeyWindow(request.nextUrl.searchParams);
  if ("error" in dumpWindowResult) {
    return NextResponse.json({ error: dumpWindowResult.error }, { status: 400 });
  }
  const dumpWindow = dumpWindowResult.window;
  const finalizeDump = request.nextUrl.searchParams.get("finalize") === "1";
  const yearHistoryDump = isHistoricalDumpRange(range);
  if (yearHistoryDump && (!from || !to)) {
    return NextResponse.json({ error: "Invalid date range. Use YYYY-MM-DD dates." }, { status: 400 });
  }

  // Stored order fields only. A live ERP call per invoice made Dump 2 too slow
  // and the download was cut off before the last rows.
  const exportConcurrency = 16;
  const orderWhere = {
    companyId,
    createdAt: {
      gte: from,
      lte: to,
    },
  };
  const adaptWhere: Prisma.AdaptPurchaseHistoryWhereInput | null = yearHistoryDump && from && to
    ? { companyId, invoiceDate: { gte: from, lte: to } }
    : null;

  const filterParts = [`report=${report}`, `range=${range}`];
  if (range === "historical-year") filterParts.push(`year=${label}`);
  if (range === "custom") filterParts.push(`from=${fromParam ?? ""}`, `to=${toParam ?? ""}`);
  if (omitCustomerPhone) filterParts.push("omit_customer_phone=1");
  const filters = filterParts.join(";");
  const baseReportLabel = getReportLabel(report, range);
  const reportLabel = omitCustomerPhone ? `Utility ${baseReportLabel}` : baseReportLabel;
  const csvHeaders = yearHistoryDump
    ? report === "invoice-item"
      ? getHistoricalOrderInvoiceItemCsvHeaders(omitCustomerPhone)
      : getHistoricalOrderInvoiceCsvHeaders(omitCustomerPhone)
    : report === "invoice-item"
      ? getOrderInvoiceItemCsvHeaders(omitCustomerPhone)
      : getOrderInvoiceCsvHeaders(omitCustomerPhone);
  const fileName = omitCustomerPhone
    ? report === "invoice-item"
      ? `utility-order-invoice-item-${label}.csv`
      : `utility-order-invoice-${label}.csv`
    : report === "invoice-item"
      ? `order-invoice-item-${label}.csv`
      : `order-invoice-${label}.csv`;

  if (source === "saved") {
    const savedKind: SnapshotKind | null =
      report === "invoice-item" && range === "warehouse-360" ? "item-360"
      : report === "invoice-item" && range === "last-90" ? "item-90"
      : report === "invoice" && range === "last-90" ? "invoice-90" : null;
    if (!savedKind) {
      return NextResponse.json({ error: "No saved copy of this report" }, { status: 400 });
    }
    // The copy holds every column; utility dumps only get their allowed ones out of it.
    const savedHeaders = report === "invoice-item" ? getOrderInvoiceItemCsvHeaders() : getOrderInvoiceCsvHeaders();
    try {
      // A stuck step must not eat the 300s route limit: give up and let the button start the live download.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<NextResponse>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[report-snapshot] ${savedKind} not used: no answer in ${SAVED_DUMP_BUDGET_MS}ms`);
          resolve(NextResponse.json({ error: "The saved report took too long. Use the full live download." }, { status: 409 }));
        }, SAVED_DUMP_BUDGET_MS);
      });
      const result = await Promise.race([savedItemDump(companyId, savedKind, from, to, savedHeaders, csvHeaders), timedOut]).finally(() => clearTimeout(timer));
      if (result instanceof NextResponse) return result;
      const savedName = `${omitCustomerPhone ? "utility-" : ""}order-invoice-${report === "invoice-item" ? "item-" : ""}${label}-saved-${result.builtAt.toISOString().slice(0, 10)}.csv`;
      await logReportDownload({
        companyId,
        userId: auth.context?.user?.id,
        reportKey: `orders:${report}:${range}`,
        reportLabel,
        filters: `${filters};source=saved`,
        fileName: savedName,
      });
      // Streamed and gzipped: the whole report is far over the 4.5MB response cap.
      return new NextResponse(new Blob([result.csv]).stream().pipeThrough(new CompressionStream("gzip")), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Encoding": "gzip",
          "Content-Disposition": `attachment; filename="${savedName}"`,
          "Cache-Control": "no-store",
          [DUMP_TOTAL_HEADER]: String(result.total),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Dump failed";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  if (dumpWindow && yearHistoryDump) {
    return NextResponse.json(
      { error: "Paged windows are only available for live dumps" },
      { status: 400 },
    );
  }

  if (request.nextUrl.searchParams.get("plan") === "cursors") {
    if (yearHistoryDump) {
      return NextResponse.json(
        { error: "Cursor plan is only available for live dumps" },
        { status: 400 },
      );
    }
    const rows = await prisma.order.findMany({
      where: orderWhere,
      orderBy: DUMP_ORDER_ORDER_BY,
      select: { id: true, createdAt: true },
    });
    const pageSize = report === "invoice-item" ? DUMP_ITEM_EXPORT_ORDERS : DUMP_INVOICE_EXPORT_ORDERS;
    return NextResponse.json({
      // The browser checks the CSV rows it received against this: item dumps have one per line item.
      total: report === "invoice-item"
        ? await prisma.orderLineItem.count({ where: { order: orderWhere } })
        : rows.length,
      pageSize,
      pages: dumpInvoiceKeyPages(
        rows.map((row) => ({ id: row.id, createdAt: row.createdAt.toISOString() })),
        pageSize,
      ),
    });
  }

  const includeHeader = request.nextUrl.searchParams.get("header") !== "0";
  const parts: string[] = [];
  const write = (text: string) => {
    parts.push(text);
  };
  let hasMore = false;
  let nextCursor = "";
  let totalCsvRows = 0;

  try {
    if (includeHeader) write(formatCsvHeaderLine(csvHeaders));
    if (request.signal.aborted) throw new Error("Historical export was interrupted before it completed");

    if (yearHistoryDump && adaptWhere) {
      const yearCursor = parseHistoricalDumpCursor(after);
      const refs = await loadDumpReferenceData(companyId);
      const {
        couponToMerchant,
        resignedCoupons,
        userToGroup,
        shopifyUserIdToEmail,
        erpnextUsernameToEmail,
        vendorNames,
        aliasToRoster,
      } = refs;
      let knownLiveRows: number | null = null;
      if (!after) {
        const [adaptInvoiceCount, countedLiveRows] = await Promise.all([
          prisma.adaptPurchaseHistory.count({ where: adaptWhere }),
          report === "invoice-item"
            ? prisma.orderLineItem.count({ where: { order: orderWhere } })
            : prisma.order.count({ where: orderWhere }),
        ]);
        knownLiveRows = countedLiveRows;
        totalCsvRows = adaptInvoiceCount + countedLiveRows;
      }
      const adaptPageSize =
        report === "invoice-item" ? ADAPT_DUMP_ITEM_PAGE_SIZE : ADAPT_DUMP_INVOICE_PAGE_SIZE;

      let orderPhase = yearCursor.phase === "order";
      let orderCursorId = yearCursor.phase === "order" ? yearCursor.id : "";

      if (!orderPhase) {
        const fetchedAdapt = await prisma.adaptPurchaseHistory.findMany({
          where: adaptWhere,
          orderBy: [{ invoiceDate: "asc" }, { id: "asc" }],
          take: adaptPageSize + 1,
          ...(yearCursor.id ? { skip: 1, cursor: { id: yearCursor.id } } : {}),
          select: YEAR_HISTORY_DUMP_SELECT,
        });
        const hasMoreAdapt = fetchedAdapt.length > adaptPageSize;
        const adaptPage = hasMoreAdapt ? fetchedAdapt.slice(0, adaptPageSize) : fetchedAdapt;

        if (adaptPage.length > 0) {
          const catalog = await loadCachedDumpBrandCatalog(companyId, refs);

          for (const invoice of adaptPage) {
            const location = invoice.companyLocation?.companyId === companyId ? invoice.companyLocation : null;
            const contact = invoice.contact?.companyId === companyId ? invoice.contact : null;
            const input = {
              salesInvoiceNo: invoice.salesInvoiceNo,
              salesInvoiceMasterId: invoice.salesInvoiceMasterId,
              invoiceDate: invoice.invoiceDate,
              ttlAmount: invoice.ttlAmount,
              locationName: invoice.locationName || location?.name || null,
              paymentMethod: invoice.paymentMethod,
              rawPaymentContext: invoice.rawPaymentContext,
              merchantKnownName: invoice.merchantKnownName,
              financialStatus: invoice.financialStatus,
              lineItems: invoice.lineItems,
              origin: invoice.origin,
              importBatchId: invoice.importBatchId,
              contact,
            };
            if (report === "invoice-item") {
              for (const row of mapAdaptInvoiceToDumpItemRows(input, catalog, vendorNames, aliasToRoster)) {
                write(formatCsvDataLine(csvHeaders, row));
              }
            } else {
              write(formatCsvDataLine(csvHeaders, mapAdaptInvoiceToDumpInvoiceRow(input, catalog, vendorNames, aliasToRoster)));
            }
          }

          if (hasMoreAdapt) {
            hasMore = true;
            nextCursor = adaptDumpCursor(adaptPage.at(-1)!.id);
          } else if (await historicalDumpHasLiveOrders(orderWhere, knownLiveRows)) {
            hasMore = true;
            nextCursor = orderDumpStartCursor();
          }
        } else if (await historicalDumpHasLiveOrders(orderWhere, knownLiveRows)) {
          orderPhase = true;
          orderCursorId = "";
        }
      }

      if (orderPhase) {
        const pagination: Pick<Prisma.OrderFindManyArgs, "skip" | "cursor"> = orderCursorId
          ? { skip: 1, cursor: { id: orderCursorId } }
          : {};

        if (report === "invoice-item") {
          const fetchedOrders = await attachSlimOrderRawPayloads(await prisma.order.findMany({
            where: orderWhere,
            orderBy: DUMP_ORDER_ORDER_BY,
            take: DUMP_ITEM_EXPORT_ORDERS + 1,
            ...pagination,
            omit: { rawPayload: true },
            include: ORDER_DUMP_ITEM_INCLUDE,
          }));
          hasMore = fetchedOrders.length > DUMP_ITEM_EXPORT_ORDERS;
          const orders = hasMore ? fetchedOrders.slice(0, DUMP_ITEM_EXPORT_ORDERS) : fetchedOrders;
          nextCursor = hasMore ? orderDumpCursor(orders.at(-1)?.id ?? "") : "";
          if (orders.length > 0) {
            const {
              manualCreatorEmails: orderIdToManualCreatorEmail,
              kokoRefNumbers: orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
              brandCatalog: catalog,
            } = await loadOrderDumpPageLookups({
              companyId,
              orders,
              refs,
              includeBrandCatalog: true,
            });
            await writeOrderedConcurrentLines(orders, write, async (order) => {
              const customerName =
                getCustomerName(order.shippingAddress) ||
                getCustomerName(order.billingAddress) ||
                order.customerEmail ||
                "";
              const paymentGateway = dumpOrderPaymentGateway(
                order,
                erpPaymentModes.get(order.id) ?? [],
              );
              const invoiceNo = order.name ?? order.orderNumber ?? order.shopifyOrderId;
              const customerPhone = resolveCustomerPhone(order) ?? null;
              const contactFields = dumpContactFieldsForPhone(contactByPhone, customerPhone);
              const createdBy = resolveOrderCreatedByEmail({
                sourceName: order.sourceName,
                shopifyUserId: order.shopifyUserId,
                customerEmail: order.customerEmail,
                assignedMerchantEmail: order.assignedMerchant?.email ?? null,
                rawPayload: order.rawPayload,
                auditLogEmail: orderIdToManualCreatorEmail.get(order.id) ?? null,
                shopifyUserIdToEmail,
                erpnextUsernameToEmail,
              });
              const merchantCouponCode = getMerchantCouponCode({
                sourceName: order.sourceName,
                discountCodes: order.discountCodes,
                rawPayload: order.rawPayload,
                assignedMerchantCouponCodes: order.assignedMerchant?.couponCodes ?? null,
              });
              const couponCode = getOrderDiscountCouponCode({
                sourceName: order.sourceName,
                discountCodes: order.discountCodes,
                rawPayload: order.rawPayload,
              });
              const merchantName = dumpMerchantName({
                merchantCouponCode,
                discountCouponCode: couponCode,
                couponToMerchant,
                resignedCoupons,
                orderDate: order.createdAt,
                assignedMerchant: order.assignedMerchant,
                userToGroup,
              });
              const linePricing = await resolveOrderLineItemsPricing({
                sourceName: order.sourceName,
                rawPayload: order.rawPayload,
                name: order.name,
                erpnextInvoiceId: order.erpnextInvoiceId,
                allowLiveErpLookup: false,
                lineItems: order.lineItems.map((item) => ({
                  sku: item.productItem.sku,
                  quantity: item.quantity,
                  price: item.price.toString(),
                })),
              });
              const hasLineLevelDiscount = linePricing.some(
                (pricing) => pricing.originalPrice != null || pricing.originalTotal != null,
              );
              const orderDiscount = !hasLineLevelDiscount && order.totalDiscounts?.gt(0)
                ? order.totalDiscounts
                : null;
              const orderItemSubtotal = orderDiscount
                ? linePricing.reduce(
                    (sum, pricing, index) => {
                      const fallbackTotal = new Prisma.Decimal(order.lineItems[index]?.price ?? 0)
                        .mul(order.lineItems[index]?.quantity ?? 0);
                      return sum.add(new Prisma.Decimal(pricing.originalTotal ?? pricing.saleTotal ?? fallbackTotal));
                    },
                    new Prisma.Decimal(0),
                  )
                : new Prisma.Decimal(0);

              const itemRows = order.lineItems.map((item, index) => {
                const pricing = linePricing[index];
                const unitPrice = pricing?.originalPrice ?? pricing?.salePrice ?? item.price.toString();
                const lineTotal = pricing?.originalTotal ?? pricing?.saleTotal ?? new Prisma.Decimal(item.price).mul(item.quantity).toString();
                const hasDiscount = pricing?.originalPrice != null || pricing?.originalTotal != null;
                let discountedPrice = hasDiscount ? (pricing?.salePrice ?? item.price.toString()) : null;
                let afterDiscountTotal = hasDiscount ? (pricing?.saleTotal ?? new Prisma.Decimal(item.price).mul(item.quantity).toString()) : null;

                if (!hasDiscount && orderDiscount && orderItemSubtotal.gt(0) && item.quantity > 0) {
                  const lineTotalDecimal = new Prisma.Decimal(lineTotal);
                  const allocatedDiscount = Prisma.Decimal.min(
                    lineTotalDecimal,
                    orderDiscount.mul(lineTotalDecimal).div(orderItemSubtotal),
                  );
                  const allocatedTotal = Prisma.Decimal.max(
                    new Prisma.Decimal(0),
                    lineTotalDecimal.minus(allocatedDiscount),
                  );
                  afterDiscountTotal = allocatedTotal.toDecimalPlaces(2).toString();
                  discountedPrice = allocatedTotal.div(item.quantity).toDecimalPlaces(2).toString();
                }

                return withCosmoDataSource(createOrderInvoiceItemRow({
                  invoiceNo,
                  erpInvoiceId: order.erpnextInvoiceId,
                  sourceName: order.sourceName,
                  merchantCouponCode,
                  couponCode,
                  createdAt: order.createdAt,
                  locationName: order.companyLocation.name,
                  customerName,
                  customerEmail: order.customerEmail,
                  customerPhone,
                  lastPurchaseDate: contactFields.lastPurchaseDate,
                  allocatedMerchant: contactFields.allocatedMerchant,
                  sku: item.productItem.sku,
                  barcode: item.productItem.barcode,
                  brand: dumpLineBrand({
                    sku: item.productItem.sku,
                    productTitle: item.productItem.productTitle,
                    vendorName: item.productItem.vendor?.name,
                    rawPayload: order.rawPayload,
                    shopifyLineItemId: item.shopifyLineItemId,
                    index,
                    vendorNames,
                    catalog,
                  }),
                  productTitle: item.productItem.productTitle,
                  quantity: item.quantity,
                  unitPrice,
                  discountedPrice,
                  afterDiscountTotal,
                  lineTotal,
                  fulfillmentStage: order.fulfillmentStage,
                  financialStatus: order.financialStatus,
                  cancelReason: order.cancelReason,
                  returnCancelRemark: order.returns[0]?.cancelRemark,
                  returnRemark: order.returns[0]?.returnRemark,
                  deliveryCompleteAt: order.deliveryCompleteAt,
                  deliveryCompleteBy: getUserDisplayName(order.deliveryCompleteBy),
                  invoiceCompleteAt: order.invoiceCompleteAt,
                  fulfillmentStatus: order.fulfillmentStatus,
                  paymentGateway,
                  merchantName,
                  createdBy,
                  kokoRefNumber: orderIdToKokoRefNumber.get(order.id) ?? "",
                }));
              });
              return itemRows.map((row) => formatCsvDataLine(csvHeaders, row)).join("");
            }, exportConcurrency);
          }
        } else {
          const fetchedOrders = await attachSlimOrderRawPayloads(await prisma.order.findMany({
            where: orderWhere,
            orderBy: DUMP_ORDER_ORDER_BY,
            take: DUMP_INVOICE_EXPORT_ORDERS + 1,
            ...pagination,
            omit: { rawPayload: true },
            include: ORDER_DUMP_INVOICE_INCLUDE,
          }));
          hasMore = fetchedOrders.length > DUMP_INVOICE_EXPORT_ORDERS;
          const orders = hasMore ? fetchedOrders.slice(0, DUMP_INVOICE_EXPORT_ORDERS) : fetchedOrders;
          nextCursor = hasMore ? orderDumpCursor(orders.at(-1)?.id ?? "") : "";
          if (orders.length > 0) {
            const {
              manualCreatorEmails: orderIdToManualCreatorEmail,
              kokoRefNumbers: orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
            } = await loadOrderDumpPageLookups({
              companyId,
              orders,
              refs,
              includeBrandCatalog: false,
            });
            await writeOrderedConcurrentLines(orders, write, async (order) => {
              const customerName =
                getCustomerName(order.shippingAddress) ||
                getCustomerName(order.billingAddress) ||
                order.customerEmail ||
                "";
              const paymentGateway = dumpOrderPaymentGateway(
                order,
                erpPaymentModes.get(order.id) ?? [],
              );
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
              const couponCode = joinDumpCouponCodes(merchantCouponCode, discountCoupon);
              const merchantName = dumpMerchantName({
                merchantCouponCode,
                discountCouponCode: discountCoupon,
                couponToMerchant,
                resignedCoupons,
                orderDate: order.createdAt,
                assignedMerchant: order.assignedMerchant,
                userToGroup,
              });
              const invoiceNo = order.name ?? order.orderNumber ?? order.shopifyOrderId;
              const customerPhone = resolveCustomerPhone(order) ?? null;
              const contactFields = dumpContactFieldsForPhone(contactByPhone, customerPhone);
              const createdBy = resolveOrderCreatedByEmail({
                sourceName: order.sourceName,
                shopifyUserId: order.shopifyUserId,
                customerEmail: order.customerEmail,
                assignedMerchantEmail: order.assignedMerchant?.email ?? null,
                rawPayload: order.rawPayload,
                auditLogEmail: orderIdToManualCreatorEmail.get(order.id) ?? null,
                shopifyUserIdToEmail,
                erpnextUsernameToEmail,
              });
              const shippingAddress = formatAddress(order.shippingAddress);
              const shippingRule = dumpInvoiceShippingRuleFromStored({
                totalShipping: decimalToString(order.totalShipping),
                shippingLines: order.shippingLines,
                rawPayload: order.rawPayload,
                sourceName: order.sourceName,
                discountCodes: order.discountCodes,
                dispatchedToCustomer: order.dispatchedToCustomer,
                shippingAddress,
              });

              return formatCsvDataLine(csvHeaders, withCosmoDataSource(createOrderInvoiceRow({
                invoiceNo,
                erpInvoiceId: order.erpnextInvoiceId,
                sourceName: order.sourceName,
                merchantCouponCode,
                couponCode,
                merchantName,
                fulfillmentStage: order.fulfillmentStage,
                shippingService: getShippingService({
                  ...order,
                  locationName: order.companyLocation.name,
                }),
                createdAt: order.createdAt,
                companyName: order.companyLocation.erpnextCompany ?? order.companyLocation.name,
                posProfile: order.posProfile ?? null,
                posWarehouse: order.erpnextWarehouse ?? null,
                customerName,
                customerEmail: order.customerEmail,
                customerPhone,
                lastPurchaseDate: contactFields.lastPurchaseDate,
                allocatedMerchant: contactFields.allocatedMerchant,
                shippingPhone: resolveShippingPhone(order) ?? null,
                billingAddress: formatAddress(order.billingAddress),
                shippingAddress,
                financialStatus: order.financialStatus,
                cancelReason: order.cancelReason,
                returnCancelRemark: order.returns[0]?.cancelRemark,
                returnRemark: order.returns[0]?.returnRemark,
                fulfillmentStatus: order.fulfillmentStatus,
                paymentGateway,
                subtotalPrice: decimalToString(order.subtotalPrice),
                discounts: decimalToString(order.totalDiscounts),
                shippingTotal: decimalToString(order.totalShipping),
                grandTotal: order.totalPrice.toString(),
                itemCount: order._count.lineItems,
                printCount: order.printCount,
                packageReadyAt: order.packageReadyAt,
                dispatchedAt: order.dispatchedAt,
                dispatchedBy: getUserDisplayName(order.dispatchedBy),
                lastPrintedAt: order.lastPrintedAt,
                lastPrintedBy: getUserDisplayName(order.lastPrintedBy),
                revertedFromInvoiceCompleteAt: order.revertedFromInvoiceCompleteAt,
                deliveryCompleteAt: order.deliveryCompleteAt,
                deliveryCompleteBy: getUserDisplayName(order.deliveryCompleteBy),
                invoiceCompleteAt: order.invoiceCompleteAt,
                invoiceCompleteBy: orderAlreadyPaidByCardCheckout(order)
                  ? getPaymentMethodInfo({
                      paymentGatewayPrimary: order.paymentGatewayPrimary,
                      paymentGatewayNames: order.paymentGatewayNames,
                    }).label
                  : getUserDisplayName(order.invoiceCompleteBy),
                shippingRule,
                createdBy,
                kokoRefNumber: orderIdToKokoRefNumber.get(order.id) ?? "",
              })));
            }, exportConcurrency);
          }
        }
      }
    } else {
      const refs = await loadDumpReferenceData(companyId);
      const {
        couponToMerchant,
        resignedCoupons,
        userToGroup,
        shopifyUserIdToEmail,
        erpnextUsernameToEmail,
      } = refs;
      if (!after && !dumpWindow) {
        const [totalOrders, totalLineItems] = await Promise.all([
          prisma.order.count({ where: orderWhere }),
          report === "invoice-item"
            ? prisma.orderLineItem.count({ where: { order: orderWhere } })
            : Promise.resolve(0),
        ]);
        totalCsvRows = report === "invoice-item" ? totalLineItems : totalOrders;
      }
      const brandCatalog = report === "invoice-item"
        ? await loadCachedDumpBrandCatalog(companyId, refs)
        : new Map<string, AdaptCatalogHit>();

        if (report === "invoice-item") {
            const fetchedOrders = await attachSlimOrderRawPayloads(await prisma.order.findMany({
              where: dumpWindow ? { AND: [orderWhere, dumpKeyWindowFilter(dumpWindow)] } : orderWhere,
              orderBy: DUMP_ORDER_ORDER_BY,
              ...(dumpWindow
                ? { take: DUMP_ITEM_EXPORT_ORDERS + DUMP_INVOICE_WINDOW_SLACK + 1 }
                : {
                    take: DUMP_ITEM_EXPORT_ORDERS + 1,
                    ...(after ? { skip: 1, cursor: { id: after } } : {}),
                  }),
              omit: { rawPayload: true },
              include: ORDER_DUMP_ITEM_INCLUDE,
            }));
            if (dumpWindow && fetchedOrders.length > DUMP_ITEM_EXPORT_ORDERS + DUMP_INVOICE_WINDOW_SLACK) {
              throw new Error("Dump page is too large. Please try again.");
            }
            const orders = dumpWindow || fetchedOrders.length <= DUMP_ITEM_EXPORT_ORDERS
              ? fetchedOrders
              : fetchedOrders.slice(0, DUMP_ITEM_EXPORT_ORDERS);
            if (!dumpWindow) {
              hasMore = fetchedOrders.length > DUMP_ITEM_EXPORT_ORDERS;
              nextCursor = orders.at(-1)?.id ?? "";
            }
            if (orders.length > 0) {
            const {
              manualCreatorEmails: orderIdToManualCreatorEmail,
              kokoRefNumbers: orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
            } = await loadOrderDumpPageLookups({
              companyId,
              orders,
              refs,
              includeBrandCatalog: false,
            });
            const ctx: LiveItemContext = {
              orderIdToManualCreatorEmail,
              orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
              refs,
              brandCatalog,
            };
            await writeOrderedConcurrentLines(orders, write, async (order) => {
              const itemRows = await buildLiveItemRows(order, ctx);
              return itemRows.map((row) => formatCsvDataLine(csvHeaders, row)).join("");
            }, exportConcurrency);
            }
        } else {
            const fetchedOrders = await attachSlimOrderRawPayloads(await prisma.order.findMany({
              where: dumpWindow ? { AND: [orderWhere, dumpKeyWindowFilter(dumpWindow)] } : orderWhere,
              orderBy: DUMP_ORDER_ORDER_BY,
              ...(dumpWindow
                ? { take: DUMP_INVOICE_EXPORT_ORDERS + DUMP_INVOICE_WINDOW_SLACK + 1 }
                : {
                    take: DUMP_INVOICE_EXPORT_ORDERS + 1,
                    ...(after ? { skip: 1, cursor: { id: after } } : {}),
                  }),
              omit: { rawPayload: true },
              include: ORDER_DUMP_INVOICE_INCLUDE,
            }));
            if (dumpWindow && fetchedOrders.length > DUMP_INVOICE_EXPORT_ORDERS + DUMP_INVOICE_WINDOW_SLACK) {
              throw new Error("Dump page is too large. Please try again.");
            }
            const orders = dumpWindow || fetchedOrders.length <= DUMP_INVOICE_EXPORT_ORDERS
              ? fetchedOrders
              : fetchedOrders.slice(0, DUMP_INVOICE_EXPORT_ORDERS);
            if (!dumpWindow) {
              hasMore = fetchedOrders.length > DUMP_INVOICE_EXPORT_ORDERS;
              nextCursor = orders.at(-1)?.id ?? "";
            }
            if (orders.length > 0) {
            const {
              manualCreatorEmails: orderIdToManualCreatorEmail,
              kokoRefNumbers: orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
            } = await loadOrderDumpPageLookups({
              companyId,
              orders,
              refs,
              includeBrandCatalog: false,
            });
            const invoiceCtx: LiveInvoiceContext = {
              orderIdToManualCreatorEmail,
              orderIdToKokoRefNumber,
              erpPaymentModes,
              contactByPhone,
              refs,
            };
            await writeOrderedConcurrentLines(orders, write, async (order) =>
              formatCsvDataLine(csvHeaders, buildLiveInvoiceRow(order, invoiceCtx)),
            exportConcurrency);
            }
        }

    }

    if (!request.signal.aborted && ((!hasMore && !dumpWindow) || (dumpWindow && finalizeDump))) {
      await logReportDownload({
        companyId,
        userId: auth.context?.user?.id,
        reportKey: `orders:${report}:${range}`,
        reportLabel,
        filters,
        fileName,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Dump failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const csv = parts.join("");
  const pageRows = countCsvDataRows(csv, includeHeader);

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      [DUMP_TOTAL_HEADER]: String(totalCsvRows),
      [DUMP_HAS_MORE_HEADER]: hasMore ? "1" : "0",
      [DUMP_NEXT_CURSOR_HEADER]: nextCursor,
      [DUMP_PAGE_CONTACTS_HEADER]: String(pageRows),
      "Access-Control-Expose-Headers": dumpExposeHeaders(),
    },
  });
}

export const GET = timedReport("orders", handleGet);
