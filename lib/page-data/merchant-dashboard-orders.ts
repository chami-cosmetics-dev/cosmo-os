import { cache } from "react";

import {
  buildDashboardSalesDateFilter,
} from "@/lib/page-data/dashboard-sales";
import type { DashboardSalesDateType } from "@/lib/page-data/dashboard-overview-shared";
import { prisma } from "@/lib/prisma";

function parseDayStartUtc(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000+05:30`);
}

function parseDayEndUtc(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999+05:30`);
}

const merchantSalesOrderSelect = {
  companyLocationId: true,
  assignedMerchantId: true,
  totalPrice: true,
  totalShipping: true,
  shippingLines: true,
  sourceName: true,
  financialStatus: true,
  fulfillmentStatus: true,
  fulfillmentStage: true,
  deliveryCompleteAt: true,
  invoiceCompleteAt: true,
  discountCodes: true,
} as const;

/** One company-location read per request for merchant sales/cohort. */
export const loadMerchantSalesLocations = cache(async (companyId: string) =>
  prisma.companyLocation.findMany({
    where: { companyId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, defaultMerchantUserId: true },
  }),
);

/** One company order read per request for the same merchant sales range. */
export const loadMerchantSalesOrders = cache(
  async (
    companyId: string,
    fromYmd: string,
    toYmd: string,
    dateType: DashboardSalesDateType,
  ) => {
    const fromDate = parseDayStartUtc(fromYmd);
    const toDate = parseDayEndUtc(toYmd);
    return prisma.order.findMany({
      where: {
        companyId,
        ...buildDashboardSalesDateFilter({ fromDate, toDate, dateType }),
      },
      select: merchantSalesOrderSelect,
    });
  },
);

const merchantHistoryOrderSelect = {
  ...merchantSalesOrderSelect,
  createdAt: true,
  companyLocation: {
    select: { name: true, defaultMerchantUserId: true },
  },
} as const;

/** One history-window order read per request. */
export const loadMerchantHistoryOrders = cache(
  async (
    companyId: string,
    fromYmd: string,
    toYmd: string,
    dateType: DashboardSalesDateType,
  ) => {
    const fromDate = parseDayStartUtc(fromYmd);
    const toDate = parseDayEndUtc(toYmd);
    return prisma.order.findMany({
      where: {
        companyId,
        ...buildDashboardSalesDateFilter({ fromDate, toDate, dateType }),
      },
      select: merchantHistoryOrderSelect,
    });
  },
);
