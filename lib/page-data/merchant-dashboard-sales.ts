import {
  buildDashboardSalesDateFilter,
  isDashboardSalesOrderEligible,
} from "@/lib/page-data/dashboard-sales";
import {
  loadMerchantSalesLocations,
  loadMerchantSalesOrders,
} from "@/lib/page-data/merchant-dashboard-orders";
import type { DashboardSalesDateType } from "@/lib/page-data/dashboard-overview-shared";
import { matchesMerchantAllocation } from "@/lib/customer-insight/ownership";
import { normalizeContactEmail } from "@/lib/contact-identifiers";
import { buildPhoneLookupVariants, phoneDigitsOnly } from "@/lib/phone-lookup";
import { findContactMastersByPhones } from "@/lib/contacts/find-by-phones";
import { prisma } from "@/lib/prisma";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import {
  classifyMerchantSalesBucket,
  parseOrderCouponList,
  splitMerchantCouponSets,
} from "@/lib/merchant-dm-sales";
import {
  buildWholesaleCouponSet,
  collectMerchantWholesaleCodes,
  isWholesaleTrackingCode,
  orderIsWholesale,
  wholesaleMerchantMatchesOrder,
} from "@/lib/merchant-wholesale";
import { salesAmountExcludingShipping } from "@/lib/sales-amount-excluding-shipping";

export type MerchantSalesLocationRow = {
  locationId: string;
  locationName: string;
  total: number;
  orderCount: number;
};

export type MerchantDashboardSales = {
  total: number;
  orderCount: number;
  byLocation: MerchantSalesLocationRow[];
  /** True when this user holds a DM MER (e.g. MER115) plus personal MER. */
  hasDmSplit: boolean;
  merTotal: number;
  merOrderCount: number;
  dmTotal: number;
  dmOrderCount: number;
  /** True when user has wholesale WH codes configured. */
  hasWholesale: boolean;
  wholesaleTotal: number;
  wholesaleOrderCount: number;
};

function parseDayStartUtc(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000+05:30`);
}

function parseDayEndUtc(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999+05:30`);
}

function emptySales(): MerchantDashboardSales {
  return {
    total: 0,
    orderCount: 0,
    byLocation: [],
    hasDmSplit: false,
    merTotal: 0,
    merOrderCount: 0,
    dmTotal: 0,
    dmOrderCount: 0,
    hasWholesale: false,
    wholesaleTotal: 0,
    wholesaleOrderCount: 0,
  };
}

function orderTrackingCoupons(order: {
  sourceName: string | null;
  discountCodes: unknown;
  rawPayload?: unknown;
}): string[] {
  const merchantCouponCode = getMerchantCouponCode({
    sourceName: order.sourceName,
    discountCodes: order.discountCodes,
    rawPayload: order.rawPayload ?? null,
    assignedMerchantCouponCodes: null,
    joinAllDiscountCodes: true,
  });
  return parseOrderCouponList(merchantCouponCode);
}

/**
 * Whether a non-wholesale order is this merchant's sale, by the same rule as the sales cards:
 * a MER code on the order decides, over both assignedMerchantId and the contact's allocation.
 */
export function isMerchantAttributedOrder(
  order: {
    sourceName: string | null;
    discountCodes: unknown;
    rawPayload?: unknown;
    assignedMerchantId: string | null;
  },
  merchant: { id: string; couponCodes: string[] },
): boolean {
  const orderCoupons = orderTrackingCoupons(order);
  if (orderIsWholesale(orderCoupons)) return false;
  const sets = splitMerchantCouponSets(
    merchant.couponCodes.filter((code) => !isWholesaleTrackingCode(code)),
  );
  return (
    classifyMerchantSalesBucket({
      orderCoupons,
      ...sets,
      assignedToViewer: order.assignedMerchantId === merchant.id,
    }) !== null
  );
}

/**
 * MTD (or range) sales for one merchant user.
 * Attribution: coupon match to this user, else assignedMerchantId === userId.
 * DM MER holders also receive orders with no MER code in the DM bucket.
 * Does not collapse merchant groups so individual targets stay personal.
 */
export async function fetchMerchantUserSales(
  companyId: string,
  merchantUserId: string,
  params: {
    fromYmd: string;
    toYmd: string;
    dateType?: DashboardSalesDateType;
  },
): Promise<MerchantDashboardSales> {
  const dateType: DashboardSalesDateType = params.dateType ?? "all_orders";
  const fromDate = parseDayStartUtc(params.fromYmd);
  const toDate = parseDayEndUtc(params.toYmd);
  if (fromDate > toDate) {
    return emptySales();
  }

  const merchant = await prisma.user.findFirst({
    where: { id: merchantUserId, companyId },
    select: { id: true, couponCodes: true, wholesaleCouponCodes: true },
  });
  if (!merchant) {
    return emptySales();
  }

  const personalCoupons = (merchant.couponCodes ?? []).filter(
    (code) => !isWholesaleTrackingCode(code),
  );
  const sets = splitMerchantCouponSets(personalCoupons);
  const wholesaleCodes = buildWholesaleCouponSet(
    collectMerchantWholesaleCodes(merchant),
  );
  const hasWholesale = wholesaleCodes.size > 0;

  const [locations, orders] = await Promise.all([
    loadMerchantSalesLocations(companyId),
    loadMerchantSalesOrders(companyId, params.fromYmd, params.toYmd, dateType),
  ]);

  const locationById = new Map(locations.map((loc) => [loc.id, loc]));
  const byLocation = new Map<string, MerchantSalesLocationRow>();
  for (const loc of locations) {
    byLocation.set(loc.id, {
      locationId: loc.id,
      locationName: loc.name,
      total: 0,
      orderCount: 0,
    });
  }

  let merTotal = 0;
  let merOrderCount = 0;
  let dmTotal = 0;
  let dmOrderCount = 0;
  let wholesaleTotal = 0;
  let wholesaleOrderCount = 0;

  for (const order of orders) {
    if (!isDashboardSalesOrderEligible(order, dateType)) continue;

    const orderCoupons = orderTrackingCoupons(order);
    const amount = salesAmountExcludingShipping(order) ?? 0;

    if (orderIsWholesale(orderCoupons)) {
      if (wholesaleMerchantMatchesOrder(orderCoupons, wholesaleCodes)) {
        wholesaleTotal += amount;
        wholesaleOrderCount += 1;
      }
      continue;
    }

    const loc = locationById.get(order.companyLocationId);
    const bucket = classifyMerchantSalesBucket({
      orderCoupons,
      personal: sets.personal,
      dm: sets.dm,
      hasDm: sets.hasDm,
      assignedToViewer: order.assignedMerchantId === merchantUserId,
      locationName: loc?.name,
      locationDefaultIsViewer: loc?.defaultMerchantUserId === merchantUserId,
    });
    if (!bucket) continue;

    if (bucket === "dm") {
      dmTotal += amount;
      dmOrderCount += 1;
    } else {
      merTotal += amount;
      merOrderCount += 1;
    }

    const locRow = byLocation.get(order.companyLocationId);
    if (locRow) {
      locRow.total += amount;
      locRow.orderCount += 1;
    }
  }

  const total = merTotal + dmTotal;
  const orderCount = merOrderCount + dmOrderCount;

  return {
    total,
    orderCount,
    byLocation: [...byLocation.values()]
      .filter((row) => row.orderCount > 0)
      .sort((a, b) => b.total - a.total),
    hasDmSplit: sets.hasDm,
    merTotal,
    merOrderCount,
    dmTotal,
    dmOrderCount,
    hasWholesale,
    wholesaleTotal,
    wholesaleOrderCount,
  };
}

function looksLikeInvoiceOrOrderRef(value: string | null | undefined) {
  const v = (value ?? "").trim();
  if (!v) return false;
  // e.g. 800-000025, 900-000354, SI refs — not a person name
  return /^\d{3,}-\d+$/.test(v) || /^#?\d{4,}$/.test(v);
}

function pickPersonName(order: {
  name: string | null;
  shippingAddress: unknown;
  customer?: { firstName: string | null; lastName: string | null } | null;
}): string | null {
  if (order.shippingAddress && typeof order.shippingAddress === "object") {
    const s = order.shippingAddress as Record<string, unknown>;
    const raw = s.name ?? [s.first_name, s.last_name].filter(Boolean).join(" ").trim();
    if (typeof raw === "string" && raw.trim() && !looksLikeInvoiceOrOrderRef(raw)) {
      return raw.trim();
    }
  }
  if (order.customer?.firstName || order.customer?.lastName) {
    const joined = [order.customer.firstName, order.customer.lastName]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (joined) return joined;
  }
  if (order.name?.trim() && !looksLikeInvoiceOrOrderRef(order.name)) {
    return order.name.trim();
  }
  return null;
}

export type MerchantDailyInvoiceRow = {
  orderId: string;
  invoiceLabel: string;
  createdAt: string;
  customerName: string;
  customerPhone: string | null;
  amount: number;
  locationName: string;
  discountCouponCode: string | null;
  merchantCouponCode: string | null;
  allocatedMerchant: string | null;
  allocationMismatch: boolean;
};

export type MerchantDailyInvoicesResult = {
  dayYmd: string;
  total: number;
  orderCount: number;
  rows: MerchantDailyInvoiceRow[];
};

const DAILY_INVOICES_CAP = 500;

/**
 * Daily invoice list for one merchant.
 * Attribution matches sales cards (isMerchantAttributedOrder).
 * Allocated merchant is display-only from Contact Master (phone/email join).
 */
export async function fetchMerchantDailyInvoices(
  companyId: string,
  merchantUserId: string,
  params: {
    dayYmd: string;
    dateType?: DashboardSalesDateType;
  },
): Promise<MerchantDailyInvoicesResult> {
  const dayYmd = params.dayYmd;
  const dateType: DashboardSalesDateType = params.dateType ?? "all_orders";
  const fromDate = parseDayStartUtc(dayYmd);
  const toDate = parseDayEndUtc(dayYmd);
  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate > toDate) {
    return { dayYmd, total: 0, orderCount: 0, rows: [] };
  }

  const merchant = await prisma.user.findFirst({
    where: { id: merchantUserId, companyId },
    select: {
      id: true,
      knownName: true,
      name: true,
      email: true,
      couponCodes: true,
    },
  });
  if (!merchant) {
    return { dayYmd, total: 0, orderCount: 0, rows: [] };
  }

  const dateFilter = buildDashboardSalesDateFilter({
    fromDate,
    toDate,
    dateType,
  });

  const [locations, orders] = await Promise.all([
    prisma.companyLocation.findMany({
      where: { companyId },
      select: { id: true, name: true },
    }),
    prisma.order.findMany({
      where: {
        companyId,
        ...dateFilter,
      },
      select: {
        id: true,
        erpnextInvoiceId: true,
        name: true,
        orderNumber: true,
        createdAt: true,
        totalPrice: true,
        totalShipping: true,
        shippingLines: true,
        customerPhone: true,
        customerEmail: true,
        companyLocationId: true,
        assignedMerchantId: true,
        sourceName: true,
        financialStatus: true,
        fulfillmentStatus: true,
        fulfillmentStage: true,
        deliveryCompleteAt: true,
        invoiceCompleteAt: true,
        discountCodes: true,
        shippingAddress: true,
        customer: { select: { firstName: true, lastName: true } },
        assignedMerchant: { select: { couponCodes: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 5_000,
    }),
  ]);

  const locationNameById = new Map(locations.map((loc) => [loc.id, loc.name]));

  const attributed = orders.filter(
    (order) =>
      isDashboardSalesOrderEligible(order, dateType) &&
      isMerchantAttributedOrder(order, merchant),
  );

  const capped = attributed.slice(0, DAILY_INVOICES_CAP);

  const phoneVariants = new Set<string>();
  const emails = new Set<string>();
  for (const order of capped) {
    if (order.customerPhone?.trim()) {
      for (const variant of buildPhoneLookupVariants(order.customerPhone)) {
        if (variant.trim()) phoneVariants.add(variant.trim());
      }
    }
    const email = normalizeContactEmail(order.customerEmail);
    if (email?.includes("@")) emails.add(email);
  }

  const contactSelect = {
    assignedMerchant: true,
    phoneNumber: true,
    email: true,
    phones: { select: { phoneNumber: true } },
    emails: { select: { email: true } },
  } as const;
  const contactById = new Map<string, {
    assignedMerchant: string | null;
    phoneNumber: string | null;
    email: string | null;
    phones: Array<{ phoneNumber: string }>;
    emails: Array<{ email: string }>;
  }>();
  if (phoneVariants.size > 0) {
    for (const row of await findContactMastersByPhones(companyId, [...phoneVariants], contactSelect)) {
      contactById.set(row.id, row);
    }
  }
  if (emails.size > 0) {
    const emailList = [...emails];
    const emailRows = await prisma.contactMaster.findMany({
      where: {
        companyId,
        OR: [
          { email: { in: emailList, mode: "insensitive" } },
          { emails: { some: { email: { in: emailList, mode: "insensitive" } } } },
        ],
      },
      select: { id: true, ...contactSelect },
      take: 2_000,
    });
    for (const row of emailRows) contactById.set(row.id, row);
  }
  const contacts = [...contactById.values()].slice(0, 2_000);

  const allocatedByPhone = new Map<string, string>();
  const allocatedByEmail = new Map<string, string>();
  for (const contact of contacts) {
    const label = (contact.assignedMerchant ?? "").trim();
    if (!label) continue;

    const addPhone = (raw: string | null | undefined) => {
      if (!raw?.trim()) return;
      for (const variant of buildPhoneLookupVariants(raw)) {
        const digits = phoneDigitsOnly(variant);
        if (digits.length >= 7 && !allocatedByPhone.has(digits)) {
          allocatedByPhone.set(digits, label);
        }
      }
    };
    const addEmail = (raw: string | null | undefined) => {
      const email = normalizeContactEmail(raw);
      if (email?.includes("@") && !allocatedByEmail.has(email)) {
        allocatedByEmail.set(email, label);
      }
    };

    addPhone(contact.phoneNumber);
    addEmail(contact.email);
    for (const row of contact.phones ?? []) addPhone(row.phoneNumber);
    for (const row of contact.emails ?? []) addEmail(row.email);
  }

  function resolveAllocatedMerchant(order: {
    customerPhone: string | null;
    customerEmail: string | null;
  }): string | null {
    if (order.customerPhone?.trim()) {
      for (const variant of buildPhoneLookupVariants(order.customerPhone)) {
        const digits = phoneDigitsOnly(variant);
        if (digits.length >= 7) {
          const label = allocatedByPhone.get(digits);
          if (label) return label;
        }
      }
    }
    const email = normalizeContactEmail(order.customerEmail);
    if (email?.includes("@")) {
      return allocatedByEmail.get(email) ?? null;
    }
    return null;
  }

  const viewerIdentity = {
    knownName: merchant.knownName,
    name: merchant.name,
    email: merchant.email,
    couponCodes: merchant.couponCodes,
  };

  let total = 0;
  const rows: MerchantDailyInvoiceRow[] = capped.map((order) => {
    const amount = salesAmountExcludingShipping(order) ?? 0;
    total += amount;
    const allocatedMerchant = resolveAllocatedMerchant(order);
    const allocationMismatch = Boolean(
      allocatedMerchant &&
        !matchesMerchantAllocation(viewerIdentity, allocatedMerchant),
    );
    const invoiceLabel =
      (order.erpnextInvoiceId ?? "").trim() ||
      (order.name ?? "").trim() ||
      (order.orderNumber ?? "").trim() ||
      order.id;
    const customerName =
      pickPersonName(order) ||
      order.customerPhone ||
      order.customerEmail ||
      "Customer";

    return {
      orderId: order.id,
      invoiceLabel,
      createdAt: order.createdAt.toISOString(),
      customerName,
      customerPhone: order.customerPhone,
      amount,
      locationName: locationNameById.get(order.companyLocationId) ?? "—",
      discountCouponCode: getOrderDiscountCouponCode({
        sourceName: order.sourceName,
        discountCodes: order.discountCodes,
        rawPayload: null,
      }),
      merchantCouponCode: getMerchantCouponCode({
        sourceName: order.sourceName,
        discountCodes: order.discountCodes,
        rawPayload: null,
        assignedMerchantCouponCodes: order.assignedMerchant?.couponCodes ?? null,
      }),
      allocatedMerchant,
      allocationMismatch,
    };
  });

  return {
    dayYmd,
    total,
    orderCount: rows.length,
    rows,
  };
}

export type MerchantReturnStats = {
  returnOrderCount: number;
  orderCount: number;
  returnRatePct: number | null;
};

/** MTD return % = distinct returned orders / attributed order count for the period. */
export async function fetchMerchantReturnStats(
  companyId: string,
  merchantUserId: string,
  params: { fromYmd: string; toYmd: string; orderCount: number },
): Promise<MerchantReturnStats> {
  const fromDate = parseDayStartUtc(params.fromYmd);
  const toDate = parseDayEndUtc(params.toYmd);
  if (fromDate > toDate) {
    return { returnOrderCount: 0, orderCount: params.orderCount, returnRatePct: null };
  }

  const returns = await prisma.orderReturn.findMany({
    where: {
      companyId,
      merchantUserId,
      returnDate: { gte: fromDate, lte: toDate },
    },
    select: { orderId: true },
  });

  const returnOrderCount = new Set(returns.map((row) => row.orderId)).size;
  const orderCount = params.orderCount;
  const returnRatePct =
    orderCount > 0
      ? Math.round((returnOrderCount / orderCount) * 1000) / 10
      : null;

  return { returnOrderCount, orderCount, returnRatePct };
}
