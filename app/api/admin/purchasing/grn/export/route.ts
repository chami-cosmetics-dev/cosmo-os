import { grnInvoiceReceiptKey, loadGrnLinkedInvoiceKeys } from "@/lib/grn-linked-invoices";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";

import { prisma } from "@/lib/prisma";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { isGrnReadyForDownstream, isGrnReadyForReceipt } from "@/lib/grn-stage-readiness";
import { isIntercompanyPurchaseSupplier } from "@/lib/osf/erp-purchases";
import { getCurrentUserContext, hasPermission, requirePermission } from "@/lib/rbac";

/* eslint-disable @typescript-eslint/no-require-imports */
const pdfMake = require("pdfmake") as {
  virtualfs: { writeFileSync(filename: string, content: Buffer): void };
  addFonts(fonts: Record<string, Record<string, string>>): void;
  setUrlAccessPolicy(fn: (url: string) => boolean): void;
  setLocalAccessPolicy(fn: (path: string) => boolean): void;
  createPdf(docDef: unknown): { getBuffer(): Promise<Buffer> };
};
const vfsFonts = require("pdfmake/build/vfs_fonts") as Record<string, string>;
/* eslint-enable @typescript-eslint/no-require-imports */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

for (const [key, val] of Object.entries(vfsFonts)) {
  pdfMake.virtualfs.writeFileSync(key, Buffer.from(val, "base64"));
}
pdfMake.addFonts({
  Roboto: {
    normal: "Roboto-Regular.ttf",
    bold: "Roboto-Medium.ttf",
    italics: "Roboto-Italic.ttf",
    bolditalics: "Roboto-MediumItalic.ttf",
  },
});
pdfMake.setUrlAccessPolicy(() => false);
pdfMake.setLocalAccessPolicy(() => false);

function parseDateParam(value: string | null, endOfDay = false) {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value: Date | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-LK", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function grnWorkflowStatus(row: {
  handoverAt: Date | null;
  valuedAt: Date | null;
  valuationConfirmedAt: Date | null;
  requiresValuationConfirmation: boolean;
  receivedAt: Date | null;
  hasLinkedPurchaseInvoice?: boolean;
  supplier: string;
  supplierName: string | null;
}, supplierPrefixes: string[]) {
  if (isVaultOsDeployment()) {
    if (row.receivedAt) return "GRN Received";
    if (row.valuedAt) return "Valued";
    if (row.handoverAt) return "Handover";
    return "Pending";
  }
  const intercompanySupplier = isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, supplierPrefixes);
  if (isGrnReadyForDownstream(row, intercompanySupplier)) return "GRN Received";
  if (isGrnReadyForReceipt(row, intercompanySupplier)) return "GRN received pending";
  if (row.requiresValuationConfirmation && !row.valuationConfirmedAt && !intercompanySupplier) return "Pricing Review pending";
  return "Pricing Review pending";
}

function filenameDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function prCompanyName(rawPayload: unknown, fallback: string | null | undefined) {
  if (rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)) {
    const top = rawPayload as Record<string, unknown>;
    const payload = top.data && typeof top.data === "object" && !Array.isArray(top.data)
      ? top.data as Record<string, unknown>
      : top;
    if (typeof payload.company === "string" && payload.company.trim()) return payload.company.trim();
  }
  return fallback?.trim() || "Unassigned";
}

function exportRows(
  rows: Awaited<ReturnType<typeof loadRows>>,
  supplierPrefixes: string[],
) {
  return rows.map((row) => {
    const companyName = prCompanyName(row.rawPayload, row.companyLocation?.name);
    return {
    companyName,
    Company: companyName,
    "PR No": row.name,
    "Adjustment No": row.supplierStockReturnName ?? "",
    "GRN Date": formatDate(row.creation ?? row.postingDate),
    "GRN By": row.owner ?? "",
    Supplier: row.supplier,
    "Supplier Name": row.supplierName ?? "",
    ...(isVaultOsDeployment() ? { "Handover Date": formatDate(row.handoverAt), Valued: formatDate(row.valuedAt) }
      : { "Confirmed Date": formatDate(row.valuationConfirmedAt) }),
    "GRN Received": formatDate(row.receivedAt),
    Status: row.docstatus === 2 ? "Cancelled" : grnWorkflowStatus(row, supplierPrefixes),
    };
  });
}

type HistoryExportRow = {
  Type: "PR" | "SSR" | "PI";
  Document: string;
  Company: string;
  Supplier: string;
  "Document Date": string;
  "Deleted in ERP"?: string;
  Source: "Webhook" | "Backfill";
};

function historyExportRow(
  row: {
    name: string;
    supplier: string;
    supplierName: string | null;
    postingDate?: Date | null;
    returnDate?: Date | null;
    creation: Date | null;
    deletedAt?: Date | null;
    rawPayload: unknown;
  },
  type: HistoryExportRow["Type"],
  source: HistoryExportRow["Source"],
): HistoryExportRow {
  return {
    Type: type,
    Document: row.name,
    Company: prCompanyName(row.rawPayload, null),
    Supplier: row.supplierName ?? row.supplier,
    "Document Date": formatDate(row.postingDate ?? row.returnDate ?? row.creation),
    ...(row.deletedAt ? { "Deleted in ERP": formatDate(row.deletedAt) } : {}),
    Source: source,
  };
}

async function loadRows(from: Date | null, to: Date | null, companyId?: string) {
  const dateFilter = from || to ? { gte: from ?? undefined, lte: to ?? undefined } : undefined;
  const rows = await prisma.grnPurchaseReceipt.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      deletedAt: null,
      docstatus: { not: 2 },
      NOT: [
        { status: { equals: "cancelled", mode: "insensitive" } },
        { status: { equals: "canceled", mode: "insensitive" } },
      ],
      ...(dateFilter
        ? {
            OR: [
              { creation: dateFilter },
              { creation: null, postingDate: dateFilter },
            ],
          }
        : {}),
    },
    include: { companyLocation: { select: { name: true } } },
    orderBy: [{ creation: "desc" }, { createdAt: "desc" }],
    take: 5000,
  });
  const linkedInvoiceKeys = await loadGrnLinkedInvoiceKeys(rows.map((row) => ({ ...row, isBackfill: false })));
  return rows.map((row) => ({ ...row, hasLinkedPurchaseInvoice: linkedInvoiceKeys.has(grnInvoiceReceiptKey({ ...row, isBackfill: false })) }));
}

async function loadHistoryRows(from: Date | null, to: Date | null, companyId?: string) {
  const dateFilter = from || to ? { gte: from ?? undefined, lte: to ?? undefined } : undefined;
  const companyScope = companyId ? { companyId } : {};
  const cancelledDocumentWhere = {
    OR: [
      { docstatus: 2 },
      { status: { equals: "cancelled", mode: "insensitive" as const } },
      { status: { equals: "canceled", mode: "insensitive" as const } },
    ],
  };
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
        deletedAt: null,
        AND: [cancelledDocumentWhere, ...(dateFilter ? [{ OR: [{ creation: dateFilter }, { creation: null, postingDate: dateFilter }] }] : [])],
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnBackfillPurchaseReceipt.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        AND: [cancelledDocumentWhere, ...(dateFilter ? [{ OR: [{ creation: dateFilter }, { creation: null, postingDate: dateFilter }] }] : [])],
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        docstatus: 2,
        ...(dateFilter ? { OR: [{ returnDate: dateFilter }, { returnDate: null, creation: dateFilter }] } : {}),
      },
      orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnBackfillSupplierStockReturn.findMany({
      where: {
        ...companyScope,
        deletedAt: null,
        docstatus: 2,
        ...(dateFilter ? { OR: [{ returnDate: dateFilter }, { returnDate: null, creation: dateFilter }] } : {}),
      },
      orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnPurchaseInvoice.findMany({
      where: { ...companyScope, deletedAt: null, AND: [cancelledDocumentWhere, ...(dateFilter ? [{ postingDate: dateFilter }] : [])] },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnBackfillPurchaseInvoice.findMany({
      where: { ...companyScope, deletedAt: null, AND: [cancelledDocumentWhere, ...(dateFilter ? [{ postingDate: dateFilter }] : [])] },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.grnPurchaseReceipt.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
    prisma.grnBackfillPurchaseReceipt.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
    prisma.grnSupplierStockReturn.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
    prisma.grnBackfillSupplierStockReturn.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
    prisma.grnPurchaseInvoice.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
    prisma.grnBackfillPurchaseInvoice.findMany({ where: { ...companyScope, deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } }),
  ]);

  const cancelled = [
    ...cancelledPurchaseReceipts.map((row) => historyExportRow(row, "PR", "Webhook")),
    ...cancelledBackfillPurchaseReceipts.map((row) => historyExportRow(row, "PR", "Backfill")),
    ...cancelledStockReturns.map((row) => historyExportRow(row, "SSR", "Webhook")),
    ...cancelledBackfillStockReturns.map((row) => historyExportRow(row, "SSR", "Backfill")),
    ...cancelledPurchaseInvoices.map((row) => historyExportRow(row, "PI", "Webhook")),
    ...cancelledBackfillPurchaseInvoices.map((row) => historyExportRow(row, "PI", "Backfill")),
  ];
  const deleted = [
    ...deletedPurchaseReceipts.map((row) => historyExportRow(row, "PR", "Webhook")),
    ...deletedBackfillPurchaseReceipts.map((row) => historyExportRow(row, "PR", "Backfill")),
    ...deletedStockReturns.map((row) => historyExportRow(row, "SSR", "Webhook")),
    ...deletedBackfillStockReturns.map((row) => historyExportRow(row, "SSR", "Backfill")),
    ...deletedPurchaseInvoices.map((row) => historyExportRow(row, "PI", "Webhook")),
    ...deletedBackfillPurchaseInvoices.map((row) => historyExportRow(row, "PI", "Backfill")),
  ];
  return { cancelled, deleted };
}

function buildXlsx(
  rows: ReturnType<typeof exportRows>,
  history: Awaited<ReturnType<typeof loadHistoryRows>>,
) {
  const workbook = XLSX.utils.book_new();
  const rowsByCompany = new Map<string, Array<Record<string, string>>>();
  for (const { companyName, ...row } of rows) {
    const companyRows = rowsByCompany.get(companyName) ?? [];
    companyRows.push(
      Object.fromEntries(Object.entries(row).filter(([key]) => key !== "Company")),
    );
    rowsByCompany.set(companyName, companyRows);
  }

  const usedSheetNames = new Set<string>(["Cancelled records", "Deleted records"]);
  const sheetNameForCompany = (companyName: string) => {
    const base = companyName.replace(/[\\/?*\[\]:]/g, " ").trim().slice(0, 31) || "Unassigned";
    let sheetName = base;
    let suffix = 2;
    while (usedSheetNames.has(sheetName)) {
      const marker = ` (${suffix++})`;
      sheetName = `${base.slice(0, 31 - marker.length)}${marker}`;
    }
    usedSheetNames.add(sheetName);
    return sheetName;
  };

  if (rowsByCompany.size === 0) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([]), "GRN");
  } else {
    for (const [companyName, companyRows] of rowsByCompany) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(companyRows),
        sheetNameForCompany(companyName),
      );
    }
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(history.cancelled), "Cancelled records");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(history.deleted), "Deleted records");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

async function buildPdf(rows: ReturnType<typeof exportRows>, title: string) {
  const headers = [
    "PR No",
    "Adjustment No",
    "GRN Date",
    "GRN By",
    "Supplier",
    "Handover Date",
    "Valued",
    "GRN Received",
  ];
  const rowsByCompany = new Map<string, typeof rows>();
  for (const row of rows) {
    const companyRows = rowsByCompany.get(row.companyName) ?? [];
    companyRows.push(row);
    rowsByCompany.set(row.companyName, companyRows);
  }

  return pdfMake.createPdf({
    pageOrientation: "landscape",
    pageMargins: [18, 28, 18, 24],
    footer: (currentPage: number, pageCount: number) => ({
      text: `${currentPage} / ${pageCount}`,
      alignment: "right",
      fontSize: 8,
      margin: [18, 0, 18, 12],
    }),
    content: [
      { text: title, fontSize: 15, bold: true, margin: [0, 0, 0, 10] },
      ...(rows.length === 0
        ? [{ text: "No purchase receipts found.", fontSize: 9, italics: true }]
        : Array.from(rowsByCompany.entries()).map(([companyName, companyRows], index) => ({
            pageBreak: index === 0 ? undefined : "before",
            stack: [
              { text: companyName, fontSize: 11, bold: true, margin: [0, index === 0 ? 0 : 4, 0, 7] },
              {
                table: {
                  headerRows: 1,
                  widths: ["auto", "auto", "auto", "auto", "*", "auto", "auto", "auto"],
                  body: [
                    headers.map((header) => ({ text: header, bold: true, fontSize: 7 })),
                    ...companyRows.map((row) => headers.map((header) => ({
                      text: String(row[header as keyof typeof row] || "-"),
                      fontSize: 6,
                    }))),
                  ],
                },
                layout: "lightHorizontalLines",
              },
            ],
          }))),
    ],
  }).getBuffer();
}

export async function GET(request: NextRequest) {
  const auth = await requirePermission("purchasing.grn.read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const context = await getCurrentUserContext();
  const companyId = context?.user?.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const canViewHandover =
    hasPermission(context, "purchasing.grn.view_handover") ||
    hasPermission(context, "purchasing.grn.mark_handover");
  const canViewValued =
    hasPermission(context, "purchasing.grn.view_valued") ||
    hasPermission(context, "purchasing.grn.mark_valued");
  const canViewReceived =
    hasPermission(context, "purchasing.grn.view_received") ||
    hasPermission(context, "purchasing.grn.mark_received");
  const shouldScopeToUserCompany =
    canViewReceived &&
    !canViewHandover &&
    !canViewValued &&
    !hasPermission(context, "purchasing.grn.match_ssr");

  const from = parseDateParam(request.nextUrl.searchParams.get("from"));
  const to = parseDateParam(request.nextUrl.searchParams.get("to"), true);
  const format = request.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
  const scopedCompanyId = shouldScopeToUserCompany ? companyId : undefined;
  const [activeRows, history, supplierPrefixLocations] = await Promise.all([
    loadRows(from, to, scopedCompanyId),
    loadHistoryRows(from, to, scopedCompanyId),
    prisma.companyLocation.findMany({ where: { supplierPrefix: { not: null } }, select: { supplierPrefix: true } }),
  ]);
  const rows = exportRows(activeRows, supplierPrefixLocations.map((location) => location.supplierPrefix?.trim()).filter((prefix): prefix is string => Boolean(prefix)));
  const stamp = `${request.nextUrl.searchParams.get("from") ?? filenameDate(new Date())}-to-${
    request.nextUrl.searchParams.get("to") ?? filenameDate(new Date())
  }`;
  const base = `grn-table-${stamp}`;

  if (format === "pdf") {
    const buffer = await buildPdf(rows, `GRN table ${stamp}`);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${base}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const buffer = buildXlsx(rows, history);
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${base}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

