import { grnInvoiceReceiptKey, loadGrnLinkedInvoiceKeys } from "@/lib/grn-linked-invoices";
import { gzipJson } from "@/lib/gzip-json";
import { NextRequest, NextResponse } from "next/server";

import { resolveViewerFinanceLocationIds } from "@/lib/approval-workflow";
import { buildGrnCompanyResolver } from "@/lib/grn-company-resolver";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { autoMatchBackfillIntercompanyGrn, autoMatchIntercompanyGrn, bestGrnMatchForStockReturn, calculateGrnMatchPercentage, isWithinGrnMatchCreationWindow, tallyLinkedItems } from "@/lib/grn";
import { isGrnReadyForDownstream } from "@/lib/grn-stage-readiness";
import { isIntercompanyPurchaseSupplier } from "@/lib/osf/erp-purchases";
import { prisma } from "@/lib/prisma";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

function iso(value: Date | null) {
  return value?.toISOString() ?? null;
}

function parseDateParam(value: string | null, endOfDay = false) {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function erpDocUrl(baseUrl: string | null | undefined, doctypeSlug: string, name: string) {
  const base = baseUrl?.replace(/\/$/, "");
  return base ? `${base}/app/${doctypeSlug}/${encodeURIComponent(name)}` : null;
}

function erpCompanyFromPayload(rawPayload: unknown) {
  if (!rawPayload || typeof rawPayload !== "object") return null;
  const top = rawPayload as Record<string, unknown>;
  const payload =
    top.data && typeof top.data === "object" && !Array.isArray(top.data)
      ? (top.data as Record<string, unknown>)
      : top;
  return typeof payload.company === "string" && payload.company.trim()
    ? payload.company.trim()
    : null;
}

function erpPayloadFromRaw(rawPayload: unknown) {
  if (!rawPayload || typeof rawPayload !== "object") return null;
  const top = rawPayload as Record<string, unknown>;
  return top.data && typeof top.data === "object" && !Array.isArray(top.data)
    ? (top.data as Record<string, unknown>)
    : top;
}

function erpPayloadIndicatesCancelled(rawPayload: unknown) {
  const payload = erpPayloadFromRaw(rawPayload);
  if (!payload) return false;
  const docstatus = Number(payload.docstatus);
  const status = typeof payload.status === "string" ? payload.status.trim().toLowerCase() : "";
  return docstatus === 2 || status === "cancelled" || status === "canceled";
}

function erpBaseUrlForPayload(
  rawPayload: unknown,
  locations: Array<{
    erpnextCompany: string | null;
    erpnextInstance: { baseUrl: string } | null;
  }>,
) {
  const erpCompany = erpCompanyFromPayload(rawPayload);
  if (!erpCompany) return null;
  return (
    locations.find((location) => location.erpnextCompany === erpCompany)
      ?.erpnextInstance?.baseUrl ?? null
  );
}

function buildTallyIssues(
  prItems: Array<{ itemCode: string; itemName: string | null; stockQty: unknown; qty: unknown }>,
  ssrItems: Array<{ itemCode: string; itemName: string | null; qty: unknown }>,
) {
  const prTotals = new Map<string, { itemName: string | null; qty: number }>();
  const ssrTotals = new Map<string, { itemName: string | null; qty: number }>();

  for (const item of prItems) {
    const qty = Number(item.stockQty ?? item.qty);
    const current = prTotals.get(item.itemCode);
    prTotals.set(item.itemCode, {
      itemName: current?.itemName ?? item.itemName,
      qty: (current?.qty ?? 0) + qty,
    });
  }
  for (const item of ssrItems) {
    const qty = Number(item.qty);
    const current = ssrTotals.get(item.itemCode);
    ssrTotals.set(item.itemCode, {
      itemName: current?.itemName ?? item.itemName,
      qty: (current?.qty ?? 0) + qty,
    });
  }

  const codes = new Set([...prTotals.keys(), ...ssrTotals.keys()]);
  return Array.from(codes)
    .map((itemCode) => {
      const pr = prTotals.get(itemCode);
      const ssr = ssrTotals.get(itemCode);
      return {
        itemCode,
        itemName: pr?.itemName ?? ssr?.itemName ?? null,
        prQty: pr?.qty ?? 0,
        ssrQty: ssr?.qty ?? 0,
      };
    })
    .filter((row) => Math.abs(row.prQty - row.ssrQty) > 0.000001)
    .sort((a, b) => a.itemCode.localeCompare(b.itemCode));
}

function normalizeSupplierMatchValue(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

export async function GET(request: NextRequest) {
  const context = await getCurrentUserContext();
  const user = context?.user;
  if (!user?.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }
  const userCompanyId = user.companyId;
  const canViewHandover =
    hasPermission(context, "purchasing.grn.view_handover") ||
    hasPermission(context, "purchasing.grn.mark_handover");
  const canViewValued =
    hasPermission(context, "purchasing.grn.view_valued") ||
    hasPermission(context, "purchasing.grn.mark_valued");
  const canViewReceived =
    hasPermission(context, "purchasing.grn.view_received") ||
    hasPermission(context, "purchasing.grn.mark_received");
  const canUseGrn =
    hasPermission(context, "purchasing.grn.read") ||
    hasPermission(context, "purchasing.grn.margin_approval") ||
    hasPermission(context, "purchasing.grn.payment_approval.read") ||
    hasPermission(context, "purchasing.grn.payment_approval.manage");
  if (!canUseGrn) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const canManagePayment = hasPermission(context, "purchasing.grn.payment_approval.manage");
  const roleNames = context?.roleNames ?? [];
  const shouldScopeToUserCompany =
    !canViewReceived &&
    !canViewHandover &&
    !canViewValued &&
    !hasPermission(context, "purchasing.grn.match_ssr") &&
    !canManagePayment;
  const shouldShowOnlyHandoveredForValued =
    canViewValued &&
    !canViewHandover &&
    !hasPermission(context, "purchasing.grn.match_ssr");
  const shouldShowOnlyValuedForReceived =
    canViewReceived &&
    !canViewHandover &&
    !canViewValued &&
    !hasPermission(context, "purchasing.grn.match_ssr");
  const financeLocationIds = shouldScopeToUserCompany
    ? await resolveViewerFinanceLocationIds(user.id, userCompanyId, roleNames)
    : null;
  const companyScope = shouldScopeToUserCompany ? { companyId: userCompanyId } : {};
  const locationScope =
    shouldScopeToUserCompany && financeLocationIds !== null
      ? financeLocationIds.length === 0
        ? { id: "__no_finance_locations__" }
        : { companyLocationId: { in: financeLocationIds } }
      : {};
  const stageVisibilityScope =
    !isVaultOsDeployment() ? {} : shouldShowOnlyValuedForReceived
      ? !isVaultOsDeployment()
        ? {
            valuedAt: { not: null },
            handoverAt: { not: null },
          }
        : { valuedAt: { not: null } }
      : shouldShowOnlyHandoveredForValued
        ? { handoverAt: { not: null } }
        : {};

  const from = parseDateParam(request.nextUrl.searchParams.get("from"));
  const to = parseDateParam(request.nextUrl.searchParams.get("to"), true);
  const dateFilter = from || to ? { gte: from ?? undefined, lte: to ?? undefined } : undefined;

  await Promise.all([autoMatchIntercompanyGrn(), autoMatchBackfillIntercompanyGrn()]);

  const [
    purchaseReceipts,
    backfillPurchaseReceipts,
    stockReturns,
    backfillStockReturns,
    backfillPurchaseInvoices,
    livePurchaseInvoices,
    legacyMaterialIssueLinks,
    supplierPrefixLocations,
  ] = await Promise.all([
    prisma.grnPurchaseReceipt.findMany({
      where: {
        ...companyScope,
        ...locationScope,
        ...stageVisibilityScope,
        deletedAt: null,
        ...(dateFilter
          ? {
              OR: [
                { creation: dateFilter },
                { creation: null, postingDate: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ creation: "desc" }, { createdAt: "desc" }],
      include: {
        items: true,
        supplierStockReturnLinks: {
          where: { supplierStockReturn: { deletedAt: null } },
          include: { supplierStockReturn: { select: { name: true } } },
        },
        handoverBy: { select: { id: true, name: true, email: true } },
        handoverRevertedBy: { select: { id: true, name: true, email: true } },
        handoverReceivedBy: { select: { id: true, name: true, email: true } },
        valuationConfirmedBy: { select: { id: true, name: true, email: true } },
        valuationConfirmRevertedBy: { select: { id: true, name: true, email: true } },
        notReceivedBy: { select: { id: true, name: true, email: true } },
        valuedBy: { select: { id: true, name: true, email: true } },
        valuedRevertedBy: { select: { id: true, name: true, email: true } },
        receivedBy: { select: { id: true, name: true, email: true } },
        receivedRevertedBy: { select: { id: true, name: true, email: true } },
        purchaseInvoices: {
          where: { docstatus: { not: 2 } },
          orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
          take: 5,
          include: { items: true },
        },
        company: {
          select: {
            name: true,
            locations: {
              where: { erpnextCompany: { not: null } },
              select: {
                erpnextCompany: true,
                erpnextInstance: { select: { baseUrl: true } },
              },
            },
          },
        },
        companyLocation: { select: { name: true, erpnextCompany: true } },
      },
    }),
    prisma.grnBackfillPurchaseReceipt.findMany({
      where: {
        ...companyScope,
        ...locationScope,
        ...stageVisibilityScope,
        deletedAt: null,
        ...(dateFilter
          ? {
              OR: [
                { creation: dateFilter },
                { creation: null, postingDate: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ creation: "desc" }, { createdAt: "desc" }],
      include: {
        items: true,
        supplierStockReturnLinks: {
          where: { supplierStockReturn: { deletedAt: null } },
          include: { supplierStockReturn: { select: { name: true } } },
        },
        handoverBy: { select: { id: true, name: true, email: true } },
        handoverRevertedBy: { select: { id: true, name: true, email: true } },
        handoverReceivedBy: { select: { id: true, name: true, email: true } },
        valuationConfirmedBy: { select: { id: true, name: true, email: true } },
        valuationConfirmRevertedBy: { select: { id: true, name: true, email: true } },
        notReceivedBy: { select: { id: true, name: true, email: true } },
        valuedBy: { select: { id: true, name: true, email: true } },
        valuedRevertedBy: { select: { id: true, name: true, email: true } },
        receivedBy: { select: { id: true, name: true, email: true } },
        receivedRevertedBy: { select: { id: true, name: true, email: true } },
        company: {
          select: {
            name: true,
            locations: {
              where: { erpnextCompany: { not: null } },
              select: {
                erpnextCompany: true,
                erpnextInstance: { select: { baseUrl: true } },
              },
            },
          },
        },
        companyLocation: { select: { name: true, erpnextCompany: true } },
      },
    }),
    prisma.grnSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        ...(dateFilter
          ? {
              OR: [
                { returnDate: dateFilter },
                { returnDate: null, creation: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ creation: "desc" }, { createdAt: "desc" }],
      include: {
        items: true,
        purchaseReceiptLinks: {
          where: { purchaseReceipt: { deletedAt: null } },
          include: { purchaseReceipt: { select: { name: true } } },
        },
        company: {
          select: {
            name: true,
            locations: {
              where: { erpnextCompany: { not: null } },
              select: {
                erpnextCompany: true,
                erpnextInstance: { select: { baseUrl: true } },
              },
            },
          },
        },
      },
    }),
    prisma.grnBackfillSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        ...(dateFilter
          ? {
              OR: [
                { returnDate: dateFilter },
                { returnDate: null, creation: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ creation: "desc" }, { createdAt: "desc" }],
      include: {
        items: true,
        purchaseReceiptLinks: {
          where: { purchaseReceipt: { deletedAt: null } },
          include: { purchaseReceipt: { select: { name: true } } },
        },
        company: {
          select: {
            name: true,
            locations: {
              where: { erpnextCompany: { not: null } },
              select: {
                erpnextCompany: true,
                erpnextInstance: { select: { baseUrl: true } },
              },
            },
          },
        },
      },
    }),
    prisma.grnBackfillPurchaseInvoice.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        // Amended invoices retain the active replacement row; cancelled
        // originals and intermediary amendments must never affect the tally.
        docstatus: { not: 2 },
        ...(dateFilter ? { postingDate: dateFilter } : {}),
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
      include: { items: true },
    }),
    prisma.grnPurchaseInvoice.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        docstatus: { not: 2 },
        OR: [
          { purchaseReceiptName: { not: null } },
          { items: { some: { purchaseReceipt: { not: null } } } },
          { supplierStockReturnName: { not: null } },
          { items: { some: { supplierStockReturn: { not: null } } } },
          { isReturn: 1 },
          { billNo: { startsWith: "SSR-" } },
        ],
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
      include: { items: true },
    }),
    prisma.grnSupplierStockReturnMaterialIssueLink.findMany({
      where: {
        ...companyScope,
        materialIssue: { docstatus: { not: 2 } },
      },
      include: {
        materialIssue: {
          include: { items: true },
        },
      },
    }),
    prisma.companyLocation.findMany({
      where: { companyId: userCompanyId },
      orderBy: [{ name: "asc" }],
      select: {
        id: true,
        name: true,
        companyId: true,
        supplierPrefix: true,
        shortName: true,
        erpnextCompany: true,
        isMainCompany: true,
      },
    }),
  ]);

  const specialLinks = await prisma.grnSpecialLink.findMany({
    where: { companyId: userCompanyId },
    select: {
      purchaseReceiptName: true,
      purchaseReceiptIsBackfill: true,
      supplierStockReturnName: true,
      supplierStockReturnIsBackfill: true,
      reason: true,
    },
  });

  const receiptNamesForMarginApproval = [
    ...new Set([...purchaseReceipts, ...backfillPurchaseReceipts].map((receipt) => receipt.name)),
  ];
  const companyIdsForMarginApproval = [
    ...new Set([...purchaseReceipts, ...backfillPurchaseReceipts].map((receipt) => receipt.companyId)),
  ];
  const intercompanySupplierPrefixes = [
    ...new Set(
      supplierPrefixLocations
        .map((location) => location.supplierPrefix?.trim())
        .filter((prefix): prefix is string => Boolean(prefix)),
    ),
  ];
  const isIntercompanyPurchaseReceipt = (row: { supplier: string; supplierName: string | null }) =>
    isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, intercompanySupplierPrefixes);
  type ReadyReceipt = Parameters<typeof isGrnReadyForDownstream>[0] & { supplier: string; supplierName: string | null };
  const linkedInvoiceKeys = await loadGrnLinkedInvoiceKeys([...purchaseReceipts.map((row) => ({ ...row, isBackfill: false })), ...backfillPurchaseReceipts.map((row) => ({ ...row, isBackfill: true }))]);
  const isReady = (row: ReadyReceipt & { companyId: string; name: string }, isBackfill: boolean) => isGrnReadyForDownstream({ ...row, hasLinkedPurchaseInvoice: linkedInvoiceKeys.has(grnInvoiceReceiptKey({ ...row, isBackfill })) }, isIntercompanyPurchaseReceipt(row));
  const marginApprovals = receiptNamesForMarginApproval.length === 0
    ? []
    : await prisma.grnMarginApproval.findMany({
        where: {
          companyId: { in: companyIdsForMarginApproval },
          purchaseReceiptName: { in: receiptNamesForMarginApproval },
        },
        select: {
          companyId: true,
          purchaseReceiptName: true,
          purchaseReceiptIsBackfill: true,
          itemCode: true,
          approvedAt: true,
        },
      });
  const paymentApprovals = receiptNamesForMarginApproval.length === 0
    ? []
    : await prisma.grnPaymentApproval.findMany({
        where: {
          companyId: { in: companyIdsForMarginApproval },
          purchaseReceiptName: { in: receiptNamesForMarginApproval },
        },
        select: {
          companyId: true,
          purchaseReceiptName: true,
          purchaseReceiptIsBackfill: true,
          approvedAt: true,
          paidAt: true,
          paymentEntryName: !isVaultOsDeployment(),
        },
      });
  const marginApprovalByItem = new Map(
    marginApprovals.map((approval) => [
      `${approval.companyId}:${approval.purchaseReceiptName}:${approval.purchaseReceiptIsBackfill}:${approval.itemCode}`,
      approval.approvedAt,
    ]),
  );
  const marginApprovedAtForReceipt = (
    row: ReadyReceipt & { companyId: string; name: string; items: Array<{ itemCode: string }> },
    isBackfill: boolean,
  ) => {
    if (!isReady(row, isBackfill)) return null;
    const itemCodes = [...new Set(row.items.map((item) => item.itemCode))];
    if (itemCodes.length === 0) return null;
    const approvals = itemCodes.map((itemCode) =>
      marginApprovalByItem.get(`${row.companyId}:${row.name}:${isBackfill}:${itemCode}`) ?? null,
    );
    if (approvals.some((approval) => !approval)) return null;
    return approvals.reduce<Date | null>(
      (latest, approval) => !latest || (approval && approval > latest) ? approval : latest,
      null,
    );
  };
  const paymentApprovalByReceipt = new Map(
    paymentApprovals.map((approval) => [
      `${approval.companyId}:${approval.purchaseReceiptName}:${approval.purchaseReceiptIsBackfill}`,
      approval.approvedAt,
    ]),
  );
  const paymentPaidByReceipt = new Map(
    paymentApprovals.map((approval) => [
      `${approval.companyId}:${approval.purchaseReceiptName}:${approval.purchaseReceiptIsBackfill}`,
      approval.paidAt,
    ]),
  );
  const paymentEntryByReceipt = new Map(
    paymentApprovals.map((approval) => [
      `${approval.companyId}:${approval.purchaseReceiptName}:${approval.purchaseReceiptIsBackfill}`,
      approval.paymentEntryName,
    ]),
  );
  const paymentApprovedAtForReceipt = (
    row: ReadyReceipt & { companyId: string; name: string },
    isBackfill: boolean,
  ) => isReady(row, isBackfill)
    ? paymentApprovalByReceipt.get(`${row.companyId}:${row.name}:${isBackfill}`) ?? null
    : null;
  const paymentPaidAtForReceipt = (
    row: ReadyReceipt & { companyId: string; name: string },
    isBackfill: boolean,
  ) => isReady(row, isBackfill)
    ? paymentPaidByReceipt.get(`${row.companyId}:${row.name}:${isBackfill}`) ?? null
    : null;
  const paymentEntryForReceipt = (row: { companyId: string; name: string }, isBackfill: boolean) =>
    paymentEntryByReceipt.get(`${row.companyId}:${row.name}:${isBackfill}`) ?? null;

  const [
    cancelledPurchaseReceipts,
    cancelledBackfillPurchaseReceipts,
    cancelledStockReturns,
    cancelledBackfillStockReturns,
    cancelledPurchaseInvoices,
    cancelledBackfillPurchaseInvoices,
    deletedPurchaseReceipts,
    deletedBackfillPurchaseReceipts,
    deletedStockReturns,
    deletedBackfillStockReturns,
    deletedPurchaseInvoices,
    deletedBackfillPurchaseInvoices,
  ] = await Promise.all([
    prisma.grnPurchaseReceipt.findMany({
      where: {
        ...companyScope,
        ...locationScope,
        deletedAt: null,
        AND: [
          { OR: [{ docstatus: 2 }, { status: { equals: "cancelled", mode: "insensitive" } }, { status: { equals: "canceled", mode: "insensitive" } }] },
          ...(dateFilter ? [{ OR: [{ creation: dateFilter }, { creation: null, postingDate: dateFilter }] }] : []),
        ],
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnBackfillPurchaseReceipt.findMany({
      where: {
        ...companyScope,
        ...locationScope,
        deletedAt: null,
        AND: [
          { OR: [{ docstatus: 2 }, { status: { equals: "cancelled", mode: "insensitive" } }, { status: { equals: "canceled", mode: "insensitive" } }] },
          ...(dateFilter ? [{ OR: [{ creation: dateFilter }, { creation: null, postingDate: dateFilter }] }] : []),
        ],
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        docstatus: 2,
        ...(dateFilter
          ? {
              OR: [
                { returnDate: dateFilter },
                { returnDate: null, creation: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnBackfillSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        docstatus: 2,
        ...(dateFilter
          ? {
              OR: [
                { returnDate: dateFilter },
                { returnDate: null, creation: dateFilter },
              ],
            }
          : {}),
      },
      orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnPurchaseInvoice.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        OR: [{ docstatus: 2 }, { status: { equals: "cancelled", mode: "insensitive" } }, { status: { equals: "canceled", mode: "insensitive" } }],
        ...(dateFilter ? { postingDate: dateFilter } : {}),
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnBackfillPurchaseInvoice.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        OR: [{ docstatus: 2 }, { status: { equals: "cancelled", mode: "insensitive" } }, { status: { equals: "canceled", mode: "insensitive" } }],
        ...(dateFilter ? { postingDate: dateFilter } : {}),
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnPurchaseReceipt.findMany({
      where: { ...companyScope, ...locationScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnBackfillPurchaseReceipt.findMany({
      where: { ...companyScope, ...locationScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnSupplierStockReturn.findMany({
      where: { ...companyScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnBackfillSupplierStockReturn.findMany({
      where: { ...companyScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      include: {
        company: {
          select: {
            name: true,
            locations: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true } } } },
          },
        },
      },
    }),
    prisma.grnPurchaseInvoice.findMany({
      where: { ...companyScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
    }),
    prisma.grnBackfillPurchaseInvoice.findMany({
      where: { ...companyScope, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
    }),
  ]);

  const companyResolver = buildGrnCompanyResolver(supplierPrefixLocations);
  const supplierPrefixRules = supplierPrefixLocations
    .map((row) => ({
      locationId: row.id,
      locationName: row.name,
      companyId: row.companyId,
      supplier: row.supplierPrefix?.trim() ?? "",
      supplierName: row.name,
      key: normalizeSupplierMatchValue(row.supplierPrefix),
    }))
    .filter((row) => row.key.length > 0);

  const cancelledSsrNames = [...new Set([...cancelledStockReturns, ...cancelledBackfillStockReturns].map((row) => row.name))];
  const [liveSsrSuccessors, backfillSsrSuccessors] = cancelledSsrNames.length > 0
    ? await Promise.all([
        prisma.grnSupplierStockReturn.findMany({
          where: { ...companyScope, deletedAt: null, amendedFrom: { in: cancelledSsrNames } },
          select: { companyId: true, name: true, amendedFrom: true },
        }),
        prisma.grnBackfillSupplierStockReturn.findMany({
          where: { ...companyScope, deletedAt: null, amendedFrom: { in: cancelledSsrNames } },
          select: { companyId: true, name: true, amendedFrom: true },
        }),
      ])
    : [[], []];
  const amendedSsrSuccessors = new Map<string, string[]>();
  for (const row of [...liveSsrSuccessors, ...backfillSsrSuccessors]) {
    if (!row.amendedFrom) continue;
    const key = `${row.companyId}:${row.amendedFrom}`;
    const names = amendedSsrSuccessors.get(key) ?? [];
    if (!names.includes(row.name)) names.push(row.name);
    amendedSsrSuccessors.set(key, names);
  }

  const serializeDeletedRecord = (
    row: {
      companyId: string;
      name: string;
      supplier: string;
      supplierName: string | null;
      postingDate?: Date | null;
      returnDate?: Date | null;
      creation: Date | null;
      deletedAt: Date | null;
      rawPayload: unknown;
      company?: { name: string; locations: Array<{ erpnextCompany: string | null; erpnextInstance: { baseUrl: string } | null }> };
    },
    documentType: "PR" | "SSR" | "PI",
    isBackfill: boolean,
  ) => ({
    documentType,
    name: row.name,
    amendedTo: documentType === "SSR" ? amendedSsrSuccessors.get(`${row.companyId}:${row.name}`)?.join(", ") ?? null : null,
    companyName: companyResolver.displayName({
      documentName: row.name,
      rawCompany: erpCompanyFromPayload(row.rawPayload),
      fallback: row.company?.name ?? "Unknown company",
    }),
    supplier: row.supplier,
    supplierName: row.supplierName,
    documentDate: iso(row.postingDate ?? row.returnDate ?? row.creation),
    deletedAt: iso(row.deletedAt),
    isBackfill,
    erpUrl: erpDocUrl(
      erpBaseUrlForPayload(row.rawPayload, row.company?.locations ?? []),
      documentType === "PR" ? "purchase-receipt" : documentType === "SSR" ? "supplier-stock-return" : "purchase-invoice",
      row.name,
    ),
  });
  const deletedRecords = [
    ...deletedPurchaseReceipts.map((row) => serializeDeletedRecord(row, "PR", false)),
    ...deletedBackfillPurchaseReceipts.map((row) => serializeDeletedRecord(row, "PR", true)),
    ...deletedStockReturns.map((row) => serializeDeletedRecord(row, "SSR", false)),
    ...deletedBackfillStockReturns.map((row) => serializeDeletedRecord(row, "SSR", true)),
    ...deletedPurchaseInvoices.map((row) => serializeDeletedRecord(row, "PI", false)),
    ...deletedBackfillPurchaseInvoices.map((row) => serializeDeletedRecord(row, "PI", true)),
  ].sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""));
  const cancelledRecords = [
    ...cancelledPurchaseReceipts.map((row) => serializeDeletedRecord(row, "PR", false)),
    ...cancelledBackfillPurchaseReceipts.map((row) => serializeDeletedRecord(row, "PR", true)),
    ...cancelledStockReturns.map((row) => serializeDeletedRecord(row, "SSR", false)),
    ...cancelledBackfillStockReturns.map((row) => serializeDeletedRecord(row, "SSR", true)),
    ...cancelledPurchaseInvoices.map((row) => serializeDeletedRecord(row, "PI", false)),
    ...cancelledBackfillPurchaseInvoices.map((row) => serializeDeletedRecord(row, "PI", true)),
  ]
    .map(({ deletedAt: _deletedAt, ...record }) => record)
    .sort((a, b) => (b.documentDate ?? "").localeCompare(a.documentDate ?? ""));
  const supplierPrefixRuleForSupplier = (
    supplier: string | null | undefined,
    supplierName?: string | null,
  ) => {
    const values = [
      normalizeSupplierMatchValue(supplier),
      normalizeSupplierMatchValue(supplierName),
    ].filter(Boolean);
    return supplierPrefixRules.find((rule) => values.some((value) => value.includes(rule.key))) ?? null;
  };
  const allStockReturnsForLookup = [...stockReturns, ...backfillStockReturns];
  const backfillStockReturnIds = new Set(backfillStockReturns.map((row) => row.id));
  const legacyMaterialIssueByStockReturnKey = new Map(
    legacyMaterialIssueLinks.map((link) => [
      `${link.companyId}:${link.supplierStockReturnName}:${link.supplierStockReturnIsBackfill}`,
      link.materialIssue,
    ]),
  );
  const legacyMaterialIssueForStockReturn = (
    row: {
      id: string;
      companyId: string;
      name: string;
      rawPayload: unknown;
      company?: {
        locations: Array<{
          erpnextCompany: string | null;
          erpnextInstance: { baseUrl: string } | null;
        }>;
      } | null;
    },
  ) => {
    const isBackfill = backfillStockReturnIds.has(row.id);
    const materialIssue = legacyMaterialIssueByStockReturnKey.get(
      `${row.companyId}:${row.name}:${isBackfill}`,
    );
    return materialIssue
      ? {
          name: materialIssue.name,
          stockReturnName: row.name,
          erpUrl: erpDocUrl(
            erpBaseUrlForPayload(materialIssue.rawPayload, row.company?.locations ?? []),
            "stock-entry",
            materialIssue.name,
          ),
          docstatus: materialIssue.docstatus,
          items: materialIssue.items.map((item) => ({
            name: item.name,
            itemCode: item.itemCode,
            itemName: item.itemName,
            qty: Number(item.qty),
            stockUom: item.stockUom,
            effectiveRate: item.effectiveRate == null ? null : Number(item.effectiveRate),
          })),
        }
      : null;
  };
  const backfillPurchaseReceiptsForMatching = backfillPurchaseReceipts.map((row) => ({
    ...row,
    supplierStockReturnName: null as string | null,
  }));
  const stockReturnByName = new Map(allStockReturnsForLookup.map((row) => [row.name, row]));
  const crossLinkedStockReturnNamesForPurchaseReceipt = (row: { companyId: string; name: string }, isBackfill = false) =>
    [
      ...allStockReturnsForLookup
      .filter((stockReturn) => stockReturn.companyId === row.companyId && stockReturn.purchaseReceiptName === row.name)
      .map((stockReturn) => stockReturn.name),
      ...specialLinks
        .filter((link) => link.purchaseReceiptName === row.name && link.purchaseReceiptIsBackfill === isBackfill)
        .map((link) => link.supplierStockReturnName),
    ];
  const crossLinkedPurchaseReceiptNamesForStockReturn = (row: { companyId: string; name: string }, isBackfill = false) =>
    [
      ...purchaseReceipts
        .filter((purchaseReceipt) => purchaseReceipt.companyId === row.companyId && purchaseReceipt.supplierStockReturnName === row.name)
        .map((purchaseReceipt) => purchaseReceipt.name),
      ...backfillPurchaseReceipts
        .filter((purchaseReceipt) => purchaseReceipt.companyId === row.companyId && specialLinks.some((link) => link.supplierStockReturnName === row.name && link.supplierStockReturnIsBackfill === isBackfill && link.purchaseReceiptName === purchaseReceipt.name && link.purchaseReceiptIsBackfill))
        .map((purchaseReceipt) => purchaseReceipt.name),
      ...specialLinks
        .filter((link) => link.supplierStockReturnName === row.name && link.supplierStockReturnIsBackfill === isBackfill)
        .map((link) => link.purchaseReceiptName),
    ];
  const invoiceMatchesLinkedStockReturn = (
    invoice: {
      supplierStockReturnName: string | null;
      billNo: string | null;
      rawPayload: unknown;
      items: Array<{ supplierStockReturn: string | null }>;
    },
    names: Set<string>,
  ) => {
    if (names.size === 0) return false;
    if (invoice.supplierStockReturnName && names.has(invoice.supplierStockReturnName)) return true;
    if (invoice.items.some((item) => item.supplierStockReturn && names.has(item.supplierStockReturn))) return true;
    const payload = erpPayloadFromRaw(invoice.rawPayload);
    const billNo = typeof payload?.bill_no === "string" ? payload.bill_no.trim() : invoice.billNo?.trim() ?? "";
    if (billNo.startsWith("SSR-") && names.has(billNo.slice(4).trim())) return true;
    const payloadItems = Array.isArray(payload?.items) ? payload.items : [];
    return payloadItems.some((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const supplierStockReturn = (item as Record<string, unknown>).supplier_stock_return;
      return typeof supplierStockReturn === "string" && names.has(supplierStockReturn.trim());
    });
  };
  const invoiceMatchesPurchaseReceipt = (
    invoice: {
      isReturn: number | null;
      purchaseReceiptName: string | null;
      items: Array<{ purchaseReceipt: string | null }>;
    },
    names: Set<string>,
  ) =>
    invoice.isReturn !== 1 &&
    (Boolean(invoice.purchaseReceiptName && names.has(invoice.purchaseReceiptName)) ||
      invoice.items.some((item) => item.purchaseReceipt && names.has(item.purchaseReceipt)));
  const usedPurchaseReceiptNames = new Set(
    allStockReturnsForLookup
      .filter((row) => row.docstatus === 1)
      .flatMap((row) => [
        row.purchaseReceiptName,
        ...row.purchaseReceiptLinks.map((link) => link.purchaseReceipt.name),
      ])
      .filter((name): name is string => Boolean(name)),
  );
  for (const purchaseReceipt of purchaseReceipts) {
    if (purchaseReceipt.supplierStockReturnName) usedPurchaseReceiptNames.add(purchaseReceipt.name);
  }
  const amendedPurchaseReceiptNames = new Set(
    [...purchaseReceipts, ...backfillPurchaseReceipts]
      .map((row) => row.amendedFrom)
      .filter((name): name is string => Boolean(name)),
  );
  const isPurchaseReceiptCancelled = (row: {
    name: string;
    docstatus: number | null;
    status?: string | null;
    rawPayload: unknown;
  }) => {
    const status = row.status?.trim().toLowerCase();
    return (
      row.docstatus === 2 ||
      status === "cancelled" ||
      status === "canceled" ||
    erpPayloadIndicatesCancelled(row.rawPayload) ||
      amendedPurchaseReceiptNames.has(row.name)
    );
  };
  const allPurchaseReceiptsForMatching = [...purchaseReceipts, ...backfillPurchaseReceiptsForMatching];
  const isMatchingIntercompanyPair = (
    receipt: (typeof allPurchaseReceiptsForMatching)[number],
    stockReturn: (typeof allStockReturnsForLookup)[number],
  ) =>
    receipt.companyId === stockReturn.companyId &&
    companyResolver.isMatchingIntercompanyPair({
      purchaseReceiptCompanyLocationId: receipt.companyLocationId,
      purchaseReceiptSupplier: receipt.supplier,
      purchaseReceiptSupplierName: receipt.supplierName,
      stockReturnName: stockReturn.name,
      stockReturnCompany: erpCompanyFromPayload(stockReturn.rawPayload),
      stockReturnSupplier: stockReturn.supplier,
      stockReturnSupplierName: stockReturn.supplierName,
    });
  const activePurchaseReceiptsForMatching = allPurchaseReceiptsForMatching.filter((row) => !isPurchaseReceiptCancelled(row));
  const activePurchaseReceiptNames = new Set(activePurchaseReceiptsForMatching.map((row) => row.name));
  const activePurchaseReceiptByName = new Map(activePurchaseReceiptsForMatching.map((row) => [row.name, row]));
  const activePurchaseReceiptByCompanyName = new Map(
    activePurchaseReceiptsForMatching.map((row) => [`${row.companyId}:${row.name}`, row]),
  );
  const linkedPurchaseReceiptsForStockReturn = (row: (typeof allStockReturnsForLookup)[number]) => {
    const names = [...new Set([
      row.purchaseReceiptName,
      ...row.purchaseReceiptLinks.map((link) => link.purchaseReceipt.name),
      ...crossLinkedPurchaseReceiptNamesForStockReturn(row),
    ].filter((name): name is string => Boolean(name)))];
    return names.flatMap((name) => {
      const receipt = activePurchaseReceiptByCompanyName.get(`${row.companyId}:${name}`) ?? activePurchaseReceiptByName.get(name);
      return receipt ? [receipt] : [];
    });
  };
  const activeIntercompanyPurchaseReceipts = allPurchaseReceiptsForMatching.filter(
    (row) =>
      supplierPrefixRules.some((rule) => rule.locationId === row.companyLocationId) &&
      !isPurchaseReceiptCancelled(row) &&
      !row.supplierStockReturnName &&
      !usedPurchaseReceiptNames.has(row.name),
  );
  const serializeBackfillPurchaseInvoice = (invoice: (typeof backfillPurchaseInvoices)[number] | null) =>
    invoice
      ? {
          name: invoice.name,
          purchaseReceiptName: invoice.purchaseReceiptName,
          supplierStockReturnName: invoice.supplierStockReturnName,
          billNo: invoice.billNo,
          erpUrl: null,
          postingDate: iso(invoice.postingDate),
          docstatus: invoice.docstatus,
          status: invoice.status,
          items: invoice.items.map((item) => ({
            name: item.name,
            itemCode: item.itemCode,
            itemName: item.itemName,
            qty: Number(item.qty),
            rate: Number(item.rate),
            amount: Number(item.amount),
            purchaseReceipt: item.purchaseReceipt,
            purchaseReceiptItem: item.purchaseReceiptItem,
            supplierStockReturn: item.supplierStockReturn,
            supplierStockReturnItem: item.supplierStockReturnItem,
            stockUom: item.stockUom,
          })),
        }
      : null;
  const candidateMatchesByStockReturn = new Map<string, Array<{ companyId: string; name: string; percentage: number }>>();
  const claimCountByPurchaseReceipt = new Map<string, number>();
  for (const stockReturn of allStockReturnsForLookup) {
    if (
      stockReturn.docstatus !== 1 ||
      stockReturn.purchaseReceiptName ||
      stockReturn.purchaseReceiptLinks.length > 0 ||
      crossLinkedPurchaseReceiptNamesForStockReturn(stockReturn).length > 0
    ) continue;
    const supplierPrefixRule = supplierPrefixRuleForSupplier(stockReturn.supplier, stockReturn.supplierName);
    if (!supplierPrefixRule) continue;
    const candidates = activeIntercompanyPurchaseReceipts
      .filter(
        (receipt) =>
          receipt.companyLocationId === supplierPrefixRule.locationId &&
          isMatchingIntercompanyPair(receipt, stockReturn) &&
          isWithinGrnMatchCreationWindow(receipt, stockReturn),
      )
      .map((receipt) => ({
        companyId: receipt.companyId,
        name: receipt.name,
        percentage: calculateGrnMatchPercentage(receipt.items, stockReturn.items),
      }))
      .filter((candidate) => candidate.percentage >= 100)
      .sort((a, b) => b.percentage - a.percentage || a.name.localeCompare(b.name));
    if (candidates.length === 0) continue;
    candidateMatchesByStockReturn.set(stockReturn.name, candidates);
    for (const candidate of candidates) {
      const key = `${candidate.companyId}:${candidate.name}`;
      claimCountByPurchaseReceipt.set(key, (claimCountByPurchaseReceipt.get(key) ?? 0) + 1);
    }
  }
  const recommendationForStockReturn = (
    row: (typeof allStockReturnsForLookup)[number],
    linkedPurchaseReceipts: Array<(typeof activePurchaseReceiptsForMatching)[number]>,
  ) => {
    if (linkedPurchaseReceipts.length > 0) {
      const linkedPurchaseReceipt = linkedPurchaseReceipts[0];
      return {
        recommendation: {
          companyId: linkedPurchaseReceipt.companyId,
          name: linkedPurchaseReceipt.name,
          percentage: calculateGrnMatchPercentage(linkedPurchaseReceipts.flatMap((receipt) => receipt.items), row.items),
        },
        conflict: false,
        conflictMatches: [],
      };
    }
    const cleanCandidates = candidateMatchesByStockReturn.get(row.name) ?? [];
    const recommendation =
      cleanCandidates[0] ??
      (() => {
        const supplierPrefixRule = supplierPrefixRuleForSupplier(row.supplier, row.supplierName);
        return row.docstatus !== 2 && supplierPrefixRule
          ? bestGrnMatchForStockReturn(
              row,
              activeIntercompanyPurchaseReceipts.filter(
                (receipt) =>
                  receipt.companyLocationId === supplierPrefixRule.locationId &&
                  isMatchingIntercompanyPair(receipt, row),
              ),
            )
          : null;
      })();
    const conflict = cleanCandidates.some(
      (candidate) =>
        cleanCandidates.length > 1 ||
        (claimCountByPurchaseReceipt.get(`${candidate.companyId}:${candidate.name}`) ?? 0) > 1,
    );
    return { recommendation, conflict, conflictMatches: conflict ? cleanCandidates : [] };
  };

  return gzipJson({
    purchaseReceipts: [...purchaseReceipts.map((row) => {
      const linkedStockReturnNames = [...new Set([
        row.supplierStockReturnName,
        ...row.supplierStockReturnLinks.map((link) => link.supplierStockReturn.name),
        ...crossLinkedStockReturnNamesForPurchaseReceipt(row),
      ].filter((name): name is string => Boolean(name)))];
      const linkedStockReturns = linkedStockReturnNames
        .map((name) => stockReturnByName.get(name))
        .filter((stockReturn): stockReturn is (typeof allStockReturnsForLookup)[number] => Boolean(stockReturn));
      const linked = linkedStockReturns[0] ?? null;
      const activeLinkedStockReturns = !isPurchaseReceiptCancelled(row)
        ? linkedStockReturns.filter((stockReturn) => stockReturn.docstatus !== 2)
        : [];
      const combinedStockReturnItems = activeLinkedStockReturns.flatMap((stockReturn) => stockReturn.items);
      const combinedPurchaseReceipts = [
        ...new Map(
          activeLinkedStockReturns
            .flatMap((stockReturn) => linkedPurchaseReceiptsForStockReturn(stockReturn))
            .map((receipt) => [`${receipt.companyId}:${receipt.name}`, receipt] as const),
        ).values(),
      ];
      const combinedPurchaseReceiptItems = combinedPurchaseReceipts.flatMap((receipt) => receipt.items);
      const linkedPurchaseReceiptNameSet = new Set(combinedPurchaseReceipts.map((receipt) => receipt.name));
      linkedPurchaseReceiptNameSet.add(row.name);
      const tally = activeLinkedStockReturns.length > 0
        ? tallyLinkedItems(combinedPurchaseReceiptItems, combinedStockReturnItems)
        : { status: "not_linked" as const, issueItems: [] };
      const tallyIssues = activeLinkedStockReturns.length > 0
        ? buildTallyIssues(combinedPurchaseReceiptItems, combinedStockReturnItems)
        : [];
      const purchaseReceiptInvoices = [
        ...row.purchaseInvoices,
        ...livePurchaseInvoices.filter((invoice) =>
          invoice.purchaseReceiptName === row.name ||
          invoice.items.some((item) => item.purchaseReceipt === row.name),
        ),
      ].filter((invoice, index, invoices) =>
        invoices.findIndex((candidate) => candidate.name === invoice.name) === index,
      );
      const linkedStockReturnNameSet = new Set(activeLinkedStockReturns.map((stockReturn) => stockReturn.name));
      const liveSupplierStockReturnPurchaseInvoices = linkedStockReturnNameSet.size > 0
        ? [
            ...row.purchaseInvoices.filter((invoice) =>
              invoiceMatchesLinkedStockReturn(invoice, linkedStockReturnNameSet) &&
              !invoiceMatchesPurchaseReceipt(invoice, linkedPurchaseReceiptNameSet),
            ),
            ...livePurchaseInvoices.filter((invoice) =>
              invoiceMatchesLinkedStockReturn(invoice, linkedStockReturnNameSet) &&
              !invoiceMatchesPurchaseReceipt(invoice, linkedPurchaseReceiptNameSet),
            ),
          ]
        : [];
      const backfillSupplierStockReturnPurchaseInvoices = linkedStockReturnNameSet.size > 0
        ? backfillPurchaseInvoices.filter((invoice) =>
            invoiceMatchesLinkedStockReturn(invoice, linkedStockReturnNameSet) &&
            !invoiceMatchesPurchaseReceipt(invoice, linkedPurchaseReceiptNameSet),
          )
        : [];
      const serializePurchaseInvoice = (invoice: (typeof row.purchaseInvoices)[number] | null) =>
        invoice
          ? {
              name: invoice.name,
              supplier: invoice.supplier,
              supplierName: invoice.supplierName,
              purchaseReceiptName: invoice.purchaseReceiptName,
              supplierStockReturnName: invoice.supplierStockReturnName,
              billNo: invoice.billNo,
              erpUrl: erpDocUrl(
                erpBaseUrlForPayload(invoice.rawPayload, row.company.locations),
                "purchase-invoice",
                invoice.name,
              ),
              postingDate: iso(invoice.postingDate),
              docstatus: invoice.docstatus,
              status: invoice.status,
              items: invoice.items.map((item) => ({
                name: item.name,
                itemCode: item.itemCode,
                itemName: item.itemName,
                qty: Number(item.qty),
                rate: Number(item.rate),
                amount: Number(item.amount),
                purchaseReceipt: item.purchaseReceipt,
                purchaseReceiptItem: item.purchaseReceiptItem,
                supplierStockReturn: item.supplierStockReturn,
                supplierStockReturnItem: item.supplierStockReturnItem,
                stockUom: item.stockUom,
              })),
            }
          : null;
      const supplierStockReturnPurchaseInvoices = [
        ...liveSupplierStockReturnPurchaseInvoices.map((invoice) => serializePurchaseInvoice(invoice)),
        ...backfillSupplierStockReturnPurchaseInvoices.map((invoice) => serializeBackfillPurchaseInvoice(invoice)),
      ].filter((invoice, index, invoices) =>
        invoice && invoices.findIndex((candidate) => candidate?.name === invoice.name) === index,
      );
      const supplierStockReturnMaterialIssues = activeLinkedStockReturns
        .map((stockReturn) => legacyMaterialIssueForStockReturn(stockReturn))
        .filter((materialIssue): materialIssue is NonNullable<typeof materialIssue> => Boolean(materialIssue));
      const purchaseInvoices = purchaseReceiptInvoices
        .filter((invoice) => invoiceMatchesPurchaseReceipt(invoice, new Set([row.name])))
        .map((invoice) => serializePurchaseInvoice(invoice))
        .filter((invoice): invoice is NonNullable<typeof invoice> => Boolean(invoice));
      return {
        companyId: row.companyId,
        companyLocationId: row.companyLocationId,
        companyName: companyResolver.displayName({
          documentName: row.name,
          rawCompany: erpCompanyFromPayload(row.rawPayload),
          companyLocationId: row.companyLocationId,
          fallback: row.company.name,
        }),
        name: row.name,
        erpUrl: erpDocUrl(
          erpBaseUrlForPayload(row.rawPayload, row.company.locations),
          "purchase-receipt",
          row.name,
        ),
        adjustmentNo: linkedStockReturnNames[0] ?? null,
        adjustmentNos: linkedStockReturnNames,
        adjustmentDocstatus: linked?.docstatus ?? null,
        specialLinkReasons: specialLinks.filter((link) => link.purchaseReceiptName === row.name && !link.purchaseReceiptIsBackfill).map((link) => ({
          stockReturnName: link.supplierStockReturnName,
          reason: link.reason,
        })),
        amendedFrom: row.amendedFrom,
        grnDate: iso(row.creation ?? row.postingDate),
        grnBy: row.owner,
        supplier: row.supplier,
        supplierName: row.supplierName,
        handoverAt: iso(row.handoverAt),
        handoverBy: row.handoverBy,
        handoverRevertedAt: iso(row.handoverRevertedAt),
        handoverRevertedBy: row.handoverRevertedBy,
        handoverReceivedAt: iso(row.handoverReceivedAt),
        handoverReceivedBy: row.handoverReceivedBy,
        valuationConfirmedAt: iso(row.valuationConfirmedAt),
        valuationConfirmedBy: row.valuationConfirmedBy,
        piSubmitError: row.piSubmitError,
        piSubmitErrorAt: iso(row.piSubmitErrorAt),
        valuationConfirmRevertedAt: iso(row.valuationConfirmRevertedAt),
        valuationConfirmRevertedBy: row.valuationConfirmRevertedBy,
        requiresValuationConfirmation: row.requiresValuationConfirmation,
        notReceivedAt: iso(row.notReceivedAt),
        notReceivedBy: row.notReceivedBy,
        valuedAt: iso(row.valuedAt),
        valuedBy: row.valuedBy,
        valuedRevertedAt: iso(row.valuedRevertedAt),
        valuedRevertedBy: row.valuedRevertedBy,
        valuationRejectedAt: iso(row.valuationRejectedAt),
        receivedAt: iso(row.receivedAt),
        receivedBy: row.receivedBy,
        receivedRevertedAt: iso(row.receivedRevertedAt),
        receivedRevertedBy: row.receivedRevertedBy,
        marginApprovedAt: iso(marginApprovedAtForReceipt(row, false)),
        paymentApprovedAt: iso(paymentApprovedAtForReceipt(row, false)),
        paymentPaidAt: iso(paymentPaidAtForReceipt(row, false)),
        paymentEntryName: paymentEntryForReceipt(row, false),
        paymentEntryUrl: paymentEntryForReceipt(row, false) ? erpDocUrl(erpBaseUrlForPayload(row.rawPayload, row.company.locations), "payment-entry", paymentEntryForReceipt(row, false)!) : null,
        isIntercompanySupplier: isIntercompanyPurchaseReceipt(row),
        canMarkReceived: true,
        status: row.status,
        docstatus: row.docstatus,
        isCancelled: isPurchaseReceiptCancelled(row),
        isBackfill: false,
        itemCount: row.items.length,
        items: row.items.map((item) => ({
          name: item.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: Number(item.qty),
          stockQty: item.stockQty == null ? null : Number(item.stockQty),
          warehouse: item.warehouse,
          stockUom: item.stockUom,
        })),
        tallyStatus: tally.status,
        tallyPercentage: activeLinkedStockReturns.length > 0
          ? calculateGrnMatchPercentage(combinedPurchaseReceiptItems, combinedStockReturnItems)
          : null,
        tallyIssueItems: tally.issueItems,
        tallyIssues,
        hasLinkedPurchaseInvoice: linkedInvoiceKeys.has(grnInvoiceReceiptKey({ ...row, isBackfill: false })),
        purchaseInvoice: purchaseInvoices[0] ?? null,
        purchaseInvoices,
        supplierStockReturnPurchaseInvoice: supplierStockReturnPurchaseInvoices[0] ?? null,
        supplierStockReturnPurchaseInvoices,
        supplierStockReturnMaterialIssues,
      };
    }), ...backfillPurchaseReceipts.map((row) => {
      const linkedStockReturnNames = [...new Set([
        ...row.supplierStockReturnLinks.map((link) => link.supplierStockReturn.name),
        ...crossLinkedStockReturnNamesForPurchaseReceipt(row),
      ].filter((name): name is string => Boolean(name)))];
      const linkedStockReturns = linkedStockReturnNames
        .map((name) => stockReturnByName.get(name))
        .filter((stockReturn): stockReturn is (typeof allStockReturnsForLookup)[number] => Boolean(stockReturn));
      const linked = linkedStockReturns[0] ?? null;
      const activeLinkedStockReturns = !isPurchaseReceiptCancelled(row)
        ? linkedStockReturns.filter((stockReturn) => stockReturn.docstatus !== 2)
        : [];
      const combinedStockReturnItems = activeLinkedStockReturns.flatMap((stockReturn) => stockReturn.items);
      const combinedPurchaseReceipts = [
        ...new Map(
          activeLinkedStockReturns
            .flatMap((stockReturn) => linkedPurchaseReceiptsForStockReturn(stockReturn))
            .map((receipt) => [`${receipt.companyId}:${receipt.name}`, receipt] as const),
        ).values(),
      ];
      const combinedPurchaseReceiptItems = combinedPurchaseReceipts.flatMap((receipt) => receipt.items);
      const linkedPurchaseReceiptNameSet = new Set(combinedPurchaseReceipts.map((receipt) => receipt.name));
      linkedPurchaseReceiptNameSet.add(row.name);
      const tally = activeLinkedStockReturns.length > 0
        ? tallyLinkedItems(combinedPurchaseReceiptItems, combinedStockReturnItems)
        : { status: "not_linked" as const, issueItems: [] };
      const tallyIssues = activeLinkedStockReturns.length > 0
        ? buildTallyIssues(combinedPurchaseReceiptItems, combinedStockReturnItems)
        : [];
      const linkedStockReturnNameSet = new Set(activeLinkedStockReturns.map((stockReturn) => stockReturn.name));
      const liveSupplierStockReturnPurchaseInvoices = linkedStockReturnNameSet.size > 0
        ? livePurchaseInvoices.filter((invoice) =>
            invoiceMatchesLinkedStockReturn(invoice, linkedStockReturnNameSet) &&
            !invoiceMatchesPurchaseReceipt(invoice, linkedPurchaseReceiptNameSet),
          )
        : [];
      const backfillSupplierStockReturnPurchaseInvoices = linkedStockReturnNameSet.size > 0
        ? backfillPurchaseInvoices.filter((invoice) =>
            invoiceMatchesLinkedStockReturn(invoice, linkedStockReturnNameSet) &&
            !invoiceMatchesPurchaseReceipt(invoice, linkedPurchaseReceiptNameSet),
          )
        : [];
      const serializeLivePurchaseInvoice = (invoice: (typeof livePurchaseInvoices)[number] | null) =>
        invoice
          ? {
              name: invoice.name,
              supplier: invoice.supplier,
              supplierName: invoice.supplierName,
              purchaseReceiptName: invoice.purchaseReceiptName,
              supplierStockReturnName: invoice.supplierStockReturnName,
              billNo: invoice.billNo,
              erpUrl: erpDocUrl(
                erpBaseUrlForPayload(invoice.rawPayload, row.company?.locations ?? []),
                "purchase-invoice",
                invoice.name,
              ),
              postingDate: iso(invoice.postingDate),
              docstatus: invoice.docstatus,
              status: invoice.status,
              items: invoice.items.map((item) => ({
                name: item.name,
                itemCode: item.itemCode,
                itemName: item.itemName,
                qty: Number(item.qty),
                rate: Number(item.rate),
                amount: Number(item.amount),
                purchaseReceipt: item.purchaseReceipt,
                purchaseReceiptItem: item.purchaseReceiptItem,
                supplierStockReturn: item.supplierStockReturn,
                supplierStockReturnItem: item.supplierStockReturnItem,
                stockUom: item.stockUom,
              })),
            }
          : null;
      const supplierStockReturnPurchaseInvoices = [
        ...liveSupplierStockReturnPurchaseInvoices.map((invoice) => serializeLivePurchaseInvoice(invoice)),
        ...backfillSupplierStockReturnPurchaseInvoices.map((invoice) => serializeBackfillPurchaseInvoice(invoice)),
      ].filter((invoice, index, invoices) =>
        invoice && invoices.findIndex((candidate) => candidate?.name === invoice.name) === index,
      );
      const supplierStockReturnMaterialIssues = activeLinkedStockReturns
        .map((stockReturn) => legacyMaterialIssueForStockReturn(stockReturn))
        .filter((materialIssue): materialIssue is NonNullable<typeof materialIssue> => Boolean(materialIssue));
      const purchaseInvoices = backfillPurchaseInvoices
        .filter((invoice) => invoiceMatchesPurchaseReceipt(invoice, new Set([row.name])))
        .map((invoice) => serializeBackfillPurchaseInvoice(invoice))
        .filter((invoice): invoice is NonNullable<typeof invoice> => Boolean(invoice));
      return {
        companyId: row.companyId,
        companyLocationId: row.companyLocationId,
        companyName: companyResolver.displayName({
          documentName: row.name,
          rawCompany: erpCompanyFromPayload(row.rawPayload),
          companyLocationId: row.companyLocationId,
          fallback: row.company?.name,
        }),
        name: row.name,
        erpUrl: erpDocUrl(
          erpBaseUrlForPayload(row.rawPayload, row.company?.locations ?? []),
          "purchase-receipt",
          row.name,
        ),
        adjustmentNo: linkedStockReturnNames[0] ?? null,
        adjustmentNos: linkedStockReturnNames,
        adjustmentDocstatus: linked?.docstatus ?? null,
        specialLinkReasons: specialLinks.filter((link) => link.purchaseReceiptName === row.name && link.purchaseReceiptIsBackfill).map((link) => ({ stockReturnName: link.supplierStockReturnName, reason: link.reason })),
        amendedFrom: row.amendedFrom,
        grnDate: iso(row.creation ?? row.postingDate),
        grnBy: row.owner,
        supplier: row.supplier,
        supplierName: row.supplierName,
        handoverAt: iso(row.handoverAt),
        handoverBy: row.handoverBy,
        handoverRevertedAt: iso(row.handoverRevertedAt),
        handoverRevertedBy: row.handoverRevertedBy,
        handoverReceivedAt: iso(row.handoverReceivedAt),
        handoverReceivedBy: row.handoverReceivedBy,
        valuationConfirmedAt: iso(row.valuationConfirmedAt),
        valuationConfirmedBy: row.valuationConfirmedBy,
        piSubmitError: null,
        piSubmitErrorAt: null,
        valuationConfirmRevertedAt: iso(row.valuationConfirmRevertedAt),
        valuationConfirmRevertedBy: row.valuationConfirmRevertedBy,
        requiresValuationConfirmation: row.requiresValuationConfirmation,
        notReceivedAt: iso(row.notReceivedAt),
        notReceivedBy: row.notReceivedBy,
        valuedAt: iso(row.valuedAt),
        valuedBy: row.valuedBy,
        valuedRevertedAt: iso(row.valuedRevertedAt),
        valuedRevertedBy: row.valuedRevertedBy,
        valuationRejectedAt: iso(row.valuationRejectedAt),
        receivedAt: iso(row.receivedAt),
        receivedBy: row.receivedBy,
        receivedRevertedAt: iso(row.receivedRevertedAt),
        receivedRevertedBy: row.receivedRevertedBy,
        marginApprovedAt: iso(marginApprovedAtForReceipt(row, true)),
        paymentApprovedAt: iso(paymentApprovedAtForReceipt(row, true)),
        paymentPaidAt: iso(paymentPaidAtForReceipt(row, true)),
        paymentEntryName: paymentEntryForReceipt(row, true),
        paymentEntryUrl: paymentEntryForReceipt(row, true) ? erpDocUrl(erpBaseUrlForPayload(row.rawPayload, row.company?.locations ?? []), "payment-entry", paymentEntryForReceipt(row, true)!) : null,
        isIntercompanySupplier: isIntercompanyPurchaseReceipt(row),
        canMarkReceived: true,
        status: row.status,
        docstatus: row.docstatus,
        isCancelled: isPurchaseReceiptCancelled(row),
        isBackfill: true,
        itemCount: row.items.length,
        items: row.items.map((item) => ({
          name: item.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: Number(item.qty),
          stockQty: item.stockQty == null ? null : Number(item.stockQty),
          warehouse: item.warehouse,
          stockUom: item.stockUom,
        })),
        tallyStatus: tally.status,
        tallyPercentage: activeLinkedStockReturns.length > 0
          ? calculateGrnMatchPercentage(combinedPurchaseReceiptItems, combinedStockReturnItems)
          : null,
        tallyIssueItems: tally.issueItems,
        tallyIssues,
        hasLinkedPurchaseInvoice: linkedInvoiceKeys.has(grnInvoiceReceiptKey({ ...row, isBackfill: true })),
        purchaseInvoice: purchaseInvoices[0] ?? null,
        purchaseInvoices,
        supplierStockReturnPurchaseInvoice: supplierStockReturnPurchaseInvoices[0] ?? null,
        supplierStockReturnPurchaseInvoices,
        supplierStockReturnMaterialIssues,
      };
    })],
    supplierStockReturns: [...stockReturns.map((row) => {
      const linkedPurchaseReceipts = linkedPurchaseReceiptsForStockReturn(row);
      const linkedPurchaseReceipt = linkedPurchaseReceipts[0] ?? null;
      const { recommendation, conflict, conflictMatches } = recommendationForStockReturn(row, linkedPurchaseReceipts);
      return {
        companyId: row.companyId,
        erpCompany: erpCompanyFromPayload(row.rawPayload),
        companyName: companyResolver.displayName({
          documentName: row.name,
          rawCompany: erpCompanyFromPayload(row.rawPayload),
          fallback: row.company?.name,
        }),
        name: row.name,
        erpUrl: erpDocUrl(
          erpBaseUrlForPayload(row.rawPayload, row.company?.locations ?? []),
          "supplier-stock-return",
          row.name,
        ),
        supplier: row.supplier,
        supplierName: row.supplierName,
        returnDate: iso(row.returnDate),
        docstatus: row.docstatus,
        owner: row.owner,
        creation: iso(row.creation),
        amendedFrom: row.amendedFrom,
        purchaseReceiptName: row.purchaseReceiptName,
        purchaseReceiptNames: [...new Set([
          row.purchaseReceiptName,
          ...row.purchaseReceiptLinks.map((link) => link.purchaseReceipt.name),
          ...crossLinkedPurchaseReceiptNamesForStockReturn(row),
        ].filter((name): name is string => Boolean(name)))],
        specialLinkReasons: specialLinks.filter((link) => link.supplierStockReturnName === row.name && !link.supplierStockReturnIsBackfill).map((link) => ({
          purchaseReceiptName: link.purchaseReceiptName,
          reason: link.reason,
        })),
        canTally: row.docstatus !== 2 && (linkedPurchaseReceipts.length > 0 || !row.purchaseReceiptName || activePurchaseReceiptNames.has(row.purchaseReceiptName)),
        isBackfill: false,
        itemCount: row.items.length,
        materialIssue: legacyMaterialIssueForStockReturn(row),
        matchRecommendation: recommendation,
        conflictMatches,
        matchReviewStatus: linkedPurchaseReceipt && recommendation && recommendation.percentage >= 100
          ? "matched"
          : linkedPurchaseReceipt
            ? recommendation && recommendation.percentage > 0
              ? "review"
              : "waiting"
          : recommendation
            ? conflict
              ? "conflict"
              : recommendation.percentage > 90
              ? "review"
              : "waiting"
            : null,
        items: row.items.map((item) => ({
          name: item.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: Number(item.qty),
          stockUom: item.stockUom,
        })),
      };
    }), ...backfillStockReturns.map((row) => {
      const linkedPurchaseReceipts = linkedPurchaseReceiptsForStockReturn(row);
      const linkedPurchaseReceipt = linkedPurchaseReceipts[0] ?? null;
      const { recommendation, conflict, conflictMatches } = recommendationForStockReturn(row, linkedPurchaseReceipts);
      return {
        companyId: row.companyId,
        erpCompany: erpCompanyFromPayload(row.rawPayload),
        companyName: companyResolver.displayName({
          documentName: row.name,
          rawCompany: erpCompanyFromPayload(row.rawPayload),
          fallback: row.company?.name,
        }),
        name: row.name,
        erpUrl: erpDocUrl(
          erpBaseUrlForPayload(row.rawPayload, row.company?.locations ?? []),
          "supplier-stock-return",
          row.name,
        ),
        supplier: row.supplier,
        supplierName: row.supplierName,
        returnDate: iso(row.returnDate),
        docstatus: row.docstatus,
        owner: row.owner,
        creation: iso(row.creation),
        amendedFrom: row.amendedFrom,
        purchaseReceiptName: row.purchaseReceiptName,
        purchaseReceiptNames: [...new Set([
          row.purchaseReceiptName,
          ...row.purchaseReceiptLinks.map((link) => link.purchaseReceipt.name),
          ...crossLinkedPurchaseReceiptNamesForStockReturn(row),
        ].filter((name): name is string => Boolean(name)))],
        specialLinkReasons: specialLinks.filter((link) => link.supplierStockReturnName === row.name && link.supplierStockReturnIsBackfill).map((link) => ({ purchaseReceiptName: link.purchaseReceiptName, reason: link.reason })),
        canTally: row.docstatus !== 2 && (linkedPurchaseReceipts.length > 0 || !row.purchaseReceiptName || activePurchaseReceiptNames.has(row.purchaseReceiptName)),
        isBackfill: true,
        itemCount: row.items.length,
        materialIssue: legacyMaterialIssueForStockReturn(row),
        matchRecommendation: recommendation,
        conflictMatches,
        matchReviewStatus: linkedPurchaseReceipt && recommendation && recommendation.percentage >= 100
          ? "matched"
          : linkedPurchaseReceipt
            ? recommendation && recommendation.percentage > 0
              ? "review"
              : "waiting"
          : recommendation
            ? conflict
              ? "conflict"
              : recommendation.percentage > 90
              ? "review"
              : "waiting"
            : null,
        items: row.items.map((item) => ({
          name: item.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: Number(item.qty),
          stockUom: item.stockUom,
        })),
      };
    })],
    intercompanySuppliers: supplierPrefixRules.map((row) => ({
      id: row.locationId,
      supplier: row.supplier,
      supplierName: row.supplierName,
    })),
    deletedRecords,
    cancelledRecords,
  });
}

