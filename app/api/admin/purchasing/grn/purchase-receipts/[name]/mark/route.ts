import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { autoMatchIntercompanyGrn, tallyPurchaseInvoicePrices } from "@/lib/grn";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { isIntercompanyPurchaseSupplier } from "@/lib/osf/erp-purchases";
import { prisma } from "@/lib/prisma";
import { getCurrentUserContext, requirePermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const schema = z.object({
  field: z.enum(["handoverAt", "valuedAt", "receivedAt"]),
  action: z.enum(["mark", "revert", "not_received", "handover_received", "valuation_confirmed", "valuation_unconfirmed"]).optional().default("mark"),
  companyId: z.string().min(1).optional(),
  isBackfill: z.boolean().optional().default(false),
  purchaseInvoiceName: z.string().min(1).optional(),
});

const FIELD_PERMISSIONS: Record<z.infer<typeof schema>["field"], string> = {
  handoverAt: "purchasing.grn.mark_handover",
  valuedAt: "purchasing.grn.mark_valued",
  receivedAt: "purchasing.grn.mark_received",
};

const FIELD_ACTOR_COLUMNS: Record<z.infer<typeof schema>["field"], string> = {
  handoverAt: "handoverById",
  valuedAt: "valuedById",
  receivedAt: "receivedById",
};

const FIELD_REVERTED_AT_COLUMNS: Record<z.infer<typeof schema>["field"], string> = {
  handoverAt: "handoverRevertedAt",
  valuedAt: "valuedRevertedAt",
  receivedAt: "receivedRevertedAt",
};

const FIELD_REVERTED_BY_COLUMNS: Record<z.infer<typeof schema>["field"], string> = {
  handoverAt: "handoverRevertedById",
  valuedAt: "valuedRevertedById",
  receivedAt: "receivedRevertedById",
};

const STAGE_ORDER: z.infer<typeof schema>["field"][] = ["handoverAt", "valuedAt", "receivedAt"];

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const auth = await requirePermission(
    parsed.data.action === "not_received" || parsed.data.action === "handover_received" ||
    parsed.data.action === "valuation_confirmed" || parsed.data.action === "valuation_unconfirmed"
      ? "purchasing.grn.mark_valued"
      : FIELD_PERMISSIONS[parsed.data.field],
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const context = await getCurrentUserContext();
  const user = context?.user;
  const companyId = user?.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const { name } = await params;
  const decodedName = decodeURIComponent(name);
  const targetCompanyId = parsed.data.companyId ?? companyId;
  const requiresVerificationBeforeValuation = isVaultOsDeployment();
  const requiresValuationConfirmationBeforeGrnReceived = !isVaultOsDeployment();
  const intercompanySupplierPrefixes = requiresVerificationBeforeValuation
    ? []
    : (await prisma.companyLocation.findMany({
        where: { companyId },
        select: { supplierPrefix: true },
      }))
        .map((location) => location.supplierPrefix?.trim())
        .filter((prefix): prefix is string => Boolean(prefix));
  const requiresPricingReview = (row: {
    supplier: string;
    supplierName: string | null;
    requiresValuationConfirmation: boolean;
  }) =>
    requiresValuationConfirmationBeforeGrnReceived &&
    row.requiresValuationConfirmation &&
    !isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, intercompanySupplierPrefixes);

  if (parsed.data.isBackfill) {
    const row = await prisma.grnBackfillPurchaseReceipt.findUnique({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      select: {
        docstatus: true,
        supplier: true,
        supplierName: true,
        handoverAt: true,
        handoverReceivedAt: true,
        valuedAt: true,
        valuationConfirmedAt: true,
        requiresValuationConfirmation: true,
        receivedAt: true,
      },
    });
    if (!row) return NextResponse.json({ error: "Purchase receipt not found" }, { status: 404 });
    if (row.docstatus === 2) return NextResponse.json({ error: "Cancelled purchase receipts cannot be marked" }, { status: 409 });

    const now = new Date();
    const update = async (data: Record<string, Date | string | boolean | null>) =>
      prisma.grnBackfillPurchaseReceipt.update({
        where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
        data,
      });

    if (parsed.data.action === "not_received") {
      if (parsed.data.field !== "handoverAt" || !row.handoverAt || row.receivedAt) {
        return NextResponse.json({ error: "Only an unreceived handover can be marked not received" }, { status: 409 });
      }
      await update({ handoverAt: null, handoverById: null, handoverReceivedAt: null, handoverReceivedById: null, valuedAt: null, valuedById: null, valuationConfirmedAt: null, valuationConfirmedById: null, receivedAt: null, receivedById: null, notReceivedAt: now, notReceivedById: user.id });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "handover_received") {
      if (parsed.data.field !== "handoverAt" || !row.handoverAt || row.receivedAt) {
        return NextResponse.json({ error: "Mark handover before marking it received" }, { status: 409 });
      }
      await update({ handoverReceivedAt: now, handoverReceivedById: user.id, notReceivedAt: null, notReceivedById: null, handoverRevertedAt: null, handoverRevertedById: null });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "valuation_confirmed") {
      if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuedAt || row.receivedAt) {
        return NextResponse.json({ error: "Only an unreceived valued GRN can be confirmed" }, { status: 409 });
      }
      await update({ valuationConfirmedAt: now, valuationConfirmedById: user.id, valuationConfirmRevertedAt: null, valuationConfirmRevertedById: null });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "valuation_unconfirmed") {
      if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuationConfirmedAt || row.receivedAt) {
        return NextResponse.json({ error: "Only an unreceived valuation confirmation can be reverted" }, { status: 409 });
      }
      await update({ valuationConfirmedAt: null, valuationConfirmedById: null, valuationConfirmRevertedAt: now, valuationConfirmRevertedById: user.id });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "revert") {
      if (!row[parsed.data.field]) return NextResponse.json({ error: "This stage is not marked yet" }, { status: 409 });
      const stageIndex = STAGE_ORDER.indexOf(parsed.data.field);
      const data: Record<string, Date | string | null> = {};
      for (const field of STAGE_ORDER.slice(stageIndex)) {
        if (!row[field]) continue;
        data[field] = null;
        data[FIELD_ACTOR_COLUMNS[field]] = null;
        data[FIELD_REVERTED_AT_COLUMNS[field]] = now;
        data[FIELD_REVERTED_BY_COLUMNS[field]] = user.id;
      }
      if (parsed.data.field === "handoverAt") {
        data.handoverReceivedAt = null;
        data.handoverReceivedById = null;
      }
      if (!requiresVerificationBeforeValuation && (parsed.data.field === "handoverAt" || parsed.data.field === "valuedAt")) {
        data.valuationConfirmedAt = null;
        data.valuationConfirmedById = null;
      }
      await update(data);
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.field === "valuedAt" && (!row.handoverAt || !row.handoverReceivedAt)) {
      return NextResponse.json({ error: "Mark handover received before marking valued" }, { status: 409 });
    }
    if (parsed.data.field === "receivedAt" && (!row.handoverAt || !row.valuedAt || !row.handoverReceivedAt || (requiresPricingReview(row) && !row.valuationConfirmedAt))) {
      return NextResponse.json({ error: requiresPricingReview(row) ? "Mark handover received, valued, and confirmed before marking GRN received" : "Mark handover received and valued before marking GRN received" }, { status: 409 });
    }
    await update({
      [parsed.data.field]: now,
      [FIELD_ACTOR_COLUMNS[parsed.data.field]]: user.id,
      [FIELD_REVERTED_AT_COLUMNS[parsed.data.field]]: null,
      [FIELD_REVERTED_BY_COLUMNS[parsed.data.field]]: null,
      ...(parsed.data.field === "valuedAt" && { valuationRejectedAt: null, valuationRejectedById: null, valuationConfirmedAt: null, valuationConfirmedById: null }),
      ...(parsed.data.field === "handoverAt" && { notReceivedAt: null, notReceivedById: null, handoverReceivedAt: null, handoverReceivedById: null, valuationConfirmedAt: null, valuationConfirmedById: null }),
      ...(parsed.data.field === "handoverAt" && !requiresVerificationBeforeValuation && {
        requiresValuationConfirmation: !isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, intercompanySupplierPrefixes),
      }),
    });
    return NextResponse.json({ ok: true });
  }

  const row = await prisma.grnPurchaseReceipt.findUnique({
    where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
    select: {
      id: true,
      name: true,
      docstatus: true,
      supplier: true,
      supplierName: true,
      handoverAt: true,
      handoverReceivedAt: true,
      valuedAt: true,
      valuationConfirmedAt: true,
      requiresValuationConfirmation: true,
      receivedAt: true,
      supplierStockReturnName: true,
      purchaseInvoices: {
        where: { docstatus: { not: 2 } },
        orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
        take: 5,
        include: { items: true },
      },
      companyLocation: { select: { erpnextCompany: true, erpnextInstance: { select: { baseUrl: true, apiKey: true, apiSecret: true } } } },
    },
  });

  if (!row) {
    return NextResponse.json({ error: "Purchase receipt not found" }, { status: 404 });
  }
  if (row.docstatus === 2) {
    return NextResponse.json({ error: "Cancelled purchase receipts cannot be marked" }, { status: 409 });
  }
  if (parsed.data.action === "not_received") {
    if (parsed.data.field !== "handoverAt") {
      return NextResponse.json({ error: "Only handover can be marked not received" }, { status: 400 });
    }
    if (!row.handoverAt) {
      return NextResponse.json({ error: "Only handovered rows can be marked not received" }, { status: 409 });
    }
    if (row.receivedAt) {
      return NextResponse.json({ error: "GRN received rows cannot be marked not received" }, { status: 409 });
    }
    await prisma.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data: {
        handoverAt: null,
        handoverById: null,
        handoverReceivedAt: null,
        handoverReceivedById: null,
        valuedAt: null,
        valuedById: null,
        valuationConfirmedAt: null,
        valuationConfirmedById: null,
        receivedAt: null,
        receivedById: null,
        notReceivedAt: new Date(),
        notReceivedById: user.id,
      },
    });
    await autoMatchIntercompanyGrn();
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "handover_received") {
    if (parsed.data.field !== "handoverAt") {
      return NextResponse.json({ error: "Only handover can be marked received by purchasing" }, { status: 400 });
    }
    if (!row.handoverAt) {
      return NextResponse.json({ error: "Mark handover before marking it received" }, { status: 409 });
    }
    if (row.receivedAt) {
      return NextResponse.json({ error: "GRN received rows cannot be marked not received" }, { status: 409 });
    }
    await prisma.$transaction(async (tx) => {
      await tx.grnPurchaseReceipt.update({
        where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
        data: {
          handoverReceivedAt: new Date(),
          handoverReceivedById: user.id,
          notReceivedAt: null,
          notReceivedById: null,
          handoverRevertedAt: null,
          handoverRevertedById: null,
        },
      });

      if (row.valuedAt) return;

      const purchaseInvoice =
        row.purchaseInvoices.find((invoice) =>
          invoice.items.some((item) => item.purchaseReceipt === row.name),
        ) ?? row.purchaseInvoices[0] ?? null;
      if (!purchaseInvoice) return;
      if (!row.supplierStockReturnName) {
        await tx.grnPurchaseReceipt.update({
          where: { id: row.id },
          data: {
            valuedAt: new Date(),
            valuedById: null,
            valuedRevertedAt: null,
            valuedRevertedById: null,
            valuationRejectedAt: null,
            valuationRejectedById: null,
          },
        });
        return;
      }
      const stockReturnInvoice = await tx.grnPurchaseInvoice.findFirst({
        where: {
          purchaseReceiptId: row.id,
          docstatus: { not: 2 },
          items: { some: { supplierStockReturn: row.supplierStockReturnName } },
        },
        orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
        include: { items: true },
      });
      if (!stockReturnInvoice) return;
      const priceTally = tallyPurchaseInvoicePrices(
        purchaseInvoice.items.filter((item) => item.purchaseReceipt === row.name),
        stockReturnInvoice.items.filter((item) => item.supplierStockReturn === row.supplierStockReturnName),
      );
      if (priceTally.status !== "matched") return;
      await tx.grnPurchaseReceipt.update({
        where: { id: row.id },
        data: {
          valuedAt: new Date(),
          valuedById: null,
          valuedRevertedAt: null,
          valuedRevertedById: null,
          valuationRejectedAt: null,
          valuationRejectedById: null,
        },
      });
    });
    await autoMatchIntercompanyGrn();
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "valuation_confirmed") {
    if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuedAt || row.receivedAt) {
      return NextResponse.json({ error: "Only an unreceived valued GRN can be confirmed" }, { status: 409 });
    }
    const instance = row.companyLocation?.erpnextInstance;
    if (!instance || !row.companyLocation?.erpnextCompany) {
      return NextResponse.json({ error: "ERP connection is missing for this GRN" }, { status: 409 });
    }
    const authHeader = { Authorization: `token ${instance.apiKey}:${instance.apiSecret}`, "Content-Type": "application/json" };
    const recordSubmitError = async (message: string, status = 502) => {
      await prisma.grnPurchaseReceipt.update({
        where: { id: row.id },
        data: { piSubmitError: message.slice(0, 1000), piSubmitErrorAt: new Date() },
      });
      return NextResponse.json({ error: message }, { status });
    };
    const linkedInvoices = await prisma.grnPurchaseInvoice.findMany({
      where: { companyId: targetCompanyId, purchaseReceiptId: row.id, deletedAt: null, docstatus: { not: 2 }, isReturn: { not: 1 } },
      select: { name: true, docstatus: true },
    });
    const invoiceNames = parsed.data.purchaseInvoiceName
      ? [parsed.data.purchaseInvoiceName]
      : linkedInvoices.map((invoice) => invoice.name);
    if (!linkedInvoices.length) return NextResponse.json({ error: "No linked Purchase Invoice found" }, { status: 409 });
    for (const invoiceName of invoiceNames) {
      const known = linkedInvoices.find((invoice) => invoice.name === invoiceName);
      if (!known) return NextResponse.json({ error: `${invoiceName} is not linked to this GRN` }, { status: 409 });
      const url = `${instance.baseUrl.replace(/\/$/, "")}/api/resource/Purchase%20Invoice/${encodeURIComponent(invoiceName)}`;
      let response: Response;
      try {
        response = await fetch(url, { headers: authHeader, cache: "no-store", signal: AbortSignal.timeout(20000) });
      } catch (error) {
        return recordSubmitError(`Could not load ${invoiceName} from ERP: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!response.ok) return recordSubmitError(`Could not load ${invoiceName} from ERP (HTTP ${response.status})`);
      const document = (await response.json() as { data?: Record<string, unknown> }).data;
      if (!document || document.company !== row.companyLocation.erpnextCompany ||
          !Array.isArray(document.items) ||
          !document.items.some((item) => typeof item === "object" && item !== null && (item as { purchase_receipt?: string }).purchase_receipt === row.name)) {
        return NextResponse.json({ error: `${invoiceName} does not belong to this GRN` }, { status: 409 });
      }
      if (document.docstatus === 1) {
        if (known.docstatus !== 1) await prisma.grnPurchaseInvoice.update({ where: { companyId_name: { companyId: targetCompanyId, name: invoiceName } }, data: { docstatus: 1, status: "Submitted" } });
        continue;
      }
      if (document.docstatus !== 0) return NextResponse.json({ error: `${invoiceName} is not a draft in ERP` }, { status: 409 });
      let submitted: Response;
      try {
        submitted = await fetch(`${instance.baseUrl.replace(/\/$/, "")}/api/method/frappe.client.submit`, {
          method: "POST", headers: authHeader, body: JSON.stringify({ doc: { ...document, doctype: "Purchase Invoice" } }), signal: AbortSignal.timeout(30000),
        });
      } catch (error) {
        return recordSubmitError(`Could not submit ${invoiceName} in ERP: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!submitted.ok) return recordSubmitError(`ERP rejected ${invoiceName}: ${(await submitted.text()).slice(0, 700)}`);
      await prisma.grnPurchaseInvoice.update({ where: { companyId_name: { companyId: targetCompanyId, name: invoiceName } }, data: { docstatus: 1, status: "Submitted" } });
    }
    await prisma.grnPurchaseReceipt.update({ where: { id: row.id }, data: { piSubmitError: null, piSubmitErrorAt: null } });
    if (parsed.data.purchaseInvoiceName && await prisma.grnPurchaseInvoice.count({ where: { companyId: targetCompanyId, purchaseReceiptId: row.id, deletedAt: null, docstatus: 0, isReturn: { not: 1 } } })) {
      return NextResponse.json({ ok: true, pendingDrafts: true });
    }
    await prisma.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data: { valuationConfirmedAt: new Date(), valuationConfirmedById: user.id, valuationConfirmRevertedAt: null, valuationConfirmRevertedById: null },
    });
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "valuation_unconfirmed") {
    if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuationConfirmedAt || row.receivedAt) {
      return NextResponse.json({ error: "Only an unreceived valuation confirmation can be reverted" }, { status: 409 });
    }
    await prisma.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data: { valuationConfirmedAt: null, valuationConfirmedById: null, valuationConfirmRevertedAt: new Date(), valuationConfirmRevertedById: user.id },
    });
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "revert" && !row[parsed.data.field]) {
    return NextResponse.json({ error: "This stage is not marked yet" }, { status: 409 });
  }
  if (parsed.data.action === "revert") {
    const stageIndex = STAGE_ORDER.indexOf(parsed.data.field);
    const now = new Date();
    const data: Record<string, Date | string | null> = {};
    for (const field of STAGE_ORDER.slice(stageIndex)) {
      if (!row[field]) continue;
      data[field] = null;
      data[FIELD_ACTOR_COLUMNS[field]] = null;
      data[FIELD_REVERTED_AT_COLUMNS[field]] = now;
      data[FIELD_REVERTED_BY_COLUMNS[field]] = user.id;
    }
    if (parsed.data.field === "handoverAt") {
      data.handoverReceivedAt = null;
      data.handoverReceivedById = null;
    }
    if (!requiresVerificationBeforeValuation && (parsed.data.field === "handoverAt" || parsed.data.field === "valuedAt")) {
      data.valuationConfirmedAt = null;
      data.valuationConfirmedById = null;
    }
    await prisma.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data,
    });
    await autoMatchIntercompanyGrn();
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.field === "valuedAt" && (!row.handoverAt || !row.handoverReceivedAt)) {
    return NextResponse.json({ error: "Mark handover received before marking valued" }, { status: 409 });
  }
  if (parsed.data.field === "receivedAt" && (!row.handoverAt || !row.valuedAt || !row.handoverReceivedAt || (requiresPricingReview(row) && !row.valuationConfirmedAt))) {
    return NextResponse.json({ error: requiresPricingReview(row) ? "Mark handover received, valued, and confirmed before marking GRN received" : "Mark handover received and valued before marking GRN received" }, { status: 409 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data: {
        [parsed.data.field]: new Date(),
        [FIELD_ACTOR_COLUMNS[parsed.data.field]]: user.id,
        [FIELD_REVERTED_AT_COLUMNS[parsed.data.field]]: null,
        [FIELD_REVERTED_BY_COLUMNS[parsed.data.field]]: null,
        ...(parsed.data.field === "valuedAt" && { valuationRejectedAt: null, valuationRejectedById: null, valuationConfirmedAt: null, valuationConfirmedById: null }),
        ...(parsed.data.field === "handoverAt" && {
          notReceivedAt: null,
          notReceivedById: null,
          handoverReceivedAt: null,
          handoverReceivedById: null,
          valuationConfirmedAt: null,
          valuationConfirmedById: null,
        }),
        ...(parsed.data.field === "handoverAt" && !requiresVerificationBeforeValuation && {
          requiresValuationConfirmation: !isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, intercompanySupplierPrefixes),
        }),
      },
    });
  });

  return NextResponse.json({ ok: true });
}





