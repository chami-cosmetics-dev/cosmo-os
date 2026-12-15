import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { autoMatchIntercompanyGrn, tallyPurchaseInvoicePrices } from "@/lib/grn";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { isIntercompanyPurchaseSupplier } from "@/lib/osf/erp-purchases";
import { erpDocumentOwner } from "@/lib/erp-payment-entry-owner";
import { isGrnReadyForReceipt } from "@/lib/grn-stage-readiness";
import { grnInvoiceReceiptKey, loadGrnLinkedInvoiceKeys } from "@/lib/grn-linked-invoices";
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
  if (!requiresVerificationBeforeValuation &&
      (parsed.data.action === "not_received" || parsed.data.action === "handover_received" || parsed.data.field === "handoverAt" || (parsed.data.field === "valuedAt" && ["mark", "revert"].includes(parsed.data.action)))) {
    return NextResponse.json({ error: "This GRN stage is not used in Cosmo OS" }, { status: 409 });
  }
  const intercompanySupplierPrefixes = requiresVerificationBeforeValuation
    ? []
    : (await prisma.companyLocation.findMany({
        where: { companyId },
        select: { supplierPrefix: true },
      }))
        .map((location) => location.supplierPrefix?.trim())
        .filter((prefix): prefix is string => Boolean(prefix));
  const readyForReceipt = async (row: Parameters<typeof isGrnReadyForReceipt>[0] & { supplier: string; supplierName: string | null; handoverReceivedAt: Date | null }) => {
    if (requiresVerificationBeforeValuation) return Boolean(row.handoverAt && row.handoverReceivedAt && row.valuedAt);
    const identity = { companyId: targetCompanyId, name: decodedName, isBackfill: parsed.data.isBackfill };
    const intercompany = isIntercompanyPurchaseSupplier(row.supplier, row.supplierName, intercompanySupplierPrefixes);
    const keys = intercompany ? await loadGrnLinkedInvoiceKeys([identity]) : new Set<string>();
    return isGrnReadyForReceipt({ ...row, hasLinkedPurchaseInvoice: keys.has(grnInvoiceReceiptKey(identity)) }, intercompany);
  };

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
      if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || row.valuationConfirmedAt) {
        return NextResponse.json({ error: "This GRN cannot be confirmed" }, { status: 409 });
      }
      await update({ valuationConfirmedAt: now, valuationConfirmedById: user.id, valuationConfirmRevertedAt: null, valuationConfirmRevertedById: null });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "valuation_unconfirmed") {
    if (row.receivedAt) return NextResponse.json({ error: "Revert GRN Received before reverting pricing review" }, { status: 409 });
      if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuationConfirmedAt) {
        return NextResponse.json({ error: "Only a confirmed valuation can be reverted" }, { status: 409 });
      }
      const approvalWhere = { companyId: targetCompanyId, purchaseReceiptName: decodedName, purchaseReceiptIsBackfill: true };
      const [marginCount, paymentCount] = await Promise.all([
        prisma.grnMarginApproval.count({ where: approvalWhere }),
        prisma.grnPaymentApproval.count({ where: approvalWhere }),
      ]);
      if (marginCount || paymentCount) return NextResponse.json({ error: "Revert margin and payment approvals before reverting pricing review" }, { status: 409 });
      await update({ valuationConfirmedAt: null, valuationConfirmedById: null, valuationConfirmRevertedAt: now, valuationConfirmRevertedById: user.id });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.action === "revert") {
    if (parsed.data.field === "receivedAt") {
      const where = { companyId: targetCompanyId, purchaseReceiptName: decodedName, purchaseReceiptIsBackfill: parsed.data.isBackfill };
      const [margin, payment] = await Promise.all([prisma.grnMarginApproval.count({ where }), prisma.grnPaymentApproval.count({ where })]);
      if (margin || payment) return NextResponse.json({ error: "Revert margin and payment approvals before reverting GRN Received" }, { status: 409 });
    }
      if (!row[parsed.data.field]) return NextResponse.json({ error: "This stage is not marked yet" }, { status: 409 });
      const stageOrder = STAGE_ORDER;
      const stageIndex = stageOrder.indexOf(parsed.data.field);
      const data: Record<string, Date | string | null> = {};
      for (const field of stageOrder.slice(stageIndex)) {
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
    if (parsed.data.field === "valuedAt" && (!row.handoverAt || (requiresVerificationBeforeValuation && !row.handoverReceivedAt))) {
      return NextResponse.json({ error: requiresVerificationBeforeValuation ? "Mark handover received before marking valued" : "Mark handover before marking valued" }, { status: 409 });
    }
    if (parsed.data.field === "receivedAt" && !(await readyForReceipt(row))) {
      return NextResponse.json({ error: requiresVerificationBeforeValuation ? "Mark handover received and valued before marking GRN received" : "Complete pricing review or link the intercompany purchase invoice before marking GRN received" }, { status: 409 });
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
    if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || row.valuationConfirmedAt) {
      return NextResponse.json({ error: "This GRN cannot be confirmed" }, { status: 409 });
    }
    const instance = row.companyLocation?.erpnextInstance;
    if (!instance || !row.companyLocation?.erpnextCompany) {
      return NextResponse.json({ error: "ERP connection is missing for this GRN" }, { status: 409 });
    }
    const erpOwner = erpDocumentOwner(user);
    if (!erpOwner) return NextResponse.json({ error: "Your ERP username is not set" }, { status: 409 });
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
    const erpBaseUrl = instance.baseUrl.replace(/\/$/, "");
    const loadErpInvoice = async (invoiceName: string) => {
      const response = await fetch(`${erpBaseUrl}/api/resource/Purchase%20Invoice/${encodeURIComponent(invoiceName)}`, {
        headers: authHeader, cache: "no-store", signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const document = (await response.json() as { data?: Record<string, unknown> }).data;
      if (!document || document.name !== invoiceName) throw new Error("ERP returned an invalid Purchase Invoice");
      return document;
    };
    const selectedInvoices: Array<{ name: string; document: Record<string, unknown> }> = [];
    for (const invoiceName of invoiceNames) {
      const known = linkedInvoices.find((invoice) => invoice.name === invoiceName);
      if (!known) return NextResponse.json({ error: `${invoiceName} is not linked to this GRN` }, { status: 409 });
      let document: Record<string, unknown>;
      try {
        document = await loadErpInvoice(invoiceName);
      } catch (error) {
        return recordSubmitError(`Could not load ${invoiceName} from ERP: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (document.company !== row.companyLocation.erpnextCompany ||
          !Array.isArray(document.items) ||
          !document.items.some((item) => typeof item === "object" && item !== null && (item as { purchase_receipt?: string }).purchase_receipt === row.name)) {
        return recordSubmitError(`${invoiceName} does not belong to this GRN`, 409);
      }
      if (document.docstatus !== 0 && document.docstatus !== 1) {
        return recordSubmitError(`${invoiceName} is neither a draft nor submitted in ERP`, 409);
      }
      if (document.docstatus === 0) {
        const invalidItem = document.items.find((item) => {
          if (!item || typeof item !== "object") return true;
          const rate = Number((item as { rate?: unknown }).rate);
          return !Number.isFinite(rate) || rate <= 0;
        });
        if (document.items.length === 0 || invalidItem) {
          const itemName = invalidItem && typeof invalidItem === "object" ? (invalidItem as { item_code?: string }).item_code : null;
          return recordSubmitError(`${invoiceName} has an item with an invalid rate${itemName ? ` (${itemName})` : ""}; update the Draft PI in ERP before confirming`, 409);
        }
      }
      selectedInvoices.push({ name: invoiceName, document });
    }
    for (const { name: invoiceName, document } of selectedInvoices) {
      let latest = document;
      if (latest.docstatus === 0) {
        try {
          latest = await loadErpInvoice(invoiceName);
        } catch (error) {
          return recordSubmitError(`Could not refresh ${invoiceName} before submission: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (latest.company !== row.companyLocation.erpnextCompany || !Array.isArray(latest.items) ||
            !latest.items.some((item) => typeof item === "object" && item !== null && (item as { purchase_receipt?: string }).purchase_receipt === row.name)) {
          return recordSubmitError(`${invoiceName} no longer belongs to this GRN`, 409);
        }
        if (latest.docstatus !== 0 && latest.docstatus !== 1) {
          return recordSubmitError(`${invoiceName} is no longer a draft in ERP`, 409);
        }
        if (latest.docstatus === 0 && (latest.items.length === 0 || latest.items.some((item) =>
          !item || typeof item !== "object" || !Number.isFinite(Number((item as { rate?: unknown }).rate)) || Number((item as { rate?: unknown }).rate) <= 0
        ))) {
          return recordSubmitError(`${invoiceName} has an invalid item rate after ERP refresh; update the Draft PI before confirming`, 409);
        }
      }
      if (latest.docstatus === 0) {
        let submitError: string | null = null;
        try {
          const submitted = await fetch(`${erpBaseUrl}/api/method/cosmo_save_doc`, {
            method: "POST", headers: authHeader, body: JSON.stringify({
              owner: erpOwner,
              action: "submit",
              doc: {
                doctype: "Purchase Invoice",
                name: invoiceName,
                company: row.companyLocation.erpnextCompany,
                purchase_receipt: row.name,
              },
            }), signal: AbortSignal.timeout(30000),
          });
          if (!submitted.ok) submitError = `ERP rejected ${invoiceName}: ${(await submitted.text()).slice(0, 700)}`;
        } catch (error) {
          submitError = `Could not submit ${invoiceName} in ERP: ${error instanceof Error ? error.message : String(error)}`;
        }
        // The submit response can be lost after ERP commits. Always read ERP before reporting failure or retrying.
        let current: Record<string, unknown>;
        try {
          current = await loadErpInvoice(invoiceName);
        } catch (error) {
          return recordSubmitError(`${submitError ?? `Could not verify ${invoiceName} in ERP`}; status lookup failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (current.docstatus !== 1) {
          return recordSubmitError(submitError ?? `${invoiceName} was not submitted in ERP (docstatus ${String(current.docstatus)})`);
        }
      }
    }
    let pendingDrafts = false;
    if (parsed.data.purchaseInvoiceName) {
      for (const invoice of linkedInvoices) {
        if (invoice.name === parsed.data.purchaseInvoiceName) continue;
        let current: Record<string, unknown>;
        try {
          current = await loadErpInvoice(invoice.name);
        } catch (error) {
          return recordSubmitError(`Could not verify ${invoice.name} in ERP: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (current.docstatus === 0) pendingDrafts = true;
        else if (current.docstatus !== 1) return recordSubmitError(`${invoice.name} is not an active Purchase Invoice in ERP`, 409);
      }
    }
    await prisma.grnPurchaseReceipt.update({ where: { id: row.id }, data: { piSubmitError: null, piSubmitErrorAt: null } });
    if (pendingDrafts) {
      return NextResponse.json({ ok: true, pendingDrafts: true });
    }
    await prisma.grnPurchaseReceipt.update({
      where: { companyId_name: { companyId: targetCompanyId, name: decodedName } },
      data: { valuationConfirmedAt: new Date(), valuationConfirmedById: user.id, valuationConfirmRevertedAt: null, valuationConfirmRevertedById: null },
    });
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "valuation_unconfirmed") {
    if (row.receivedAt) return NextResponse.json({ error: "Revert GRN Received before reverting pricing review" }, { status: 409 });
    if (requiresVerificationBeforeValuation || parsed.data.field !== "valuedAt" || !row.valuationConfirmedAt) {
      return NextResponse.json({ error: "Only a confirmed valuation can be reverted" }, { status: 409 });
    }
    const approvalWhere = { companyId: targetCompanyId, purchaseReceiptName: decodedName, purchaseReceiptIsBackfill: false };
    const [marginCount, paymentCount] = await Promise.all([
      prisma.grnMarginApproval.count({ where: approvalWhere }),
      prisma.grnPaymentApproval.count({ where: approvalWhere }),
    ]);
    if (marginCount || paymentCount) return NextResponse.json({ error: "Revert margin and payment approvals before reverting pricing review" }, { status: 409 });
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
    if (parsed.data.field === "receivedAt") {
      const where = { companyId: targetCompanyId, purchaseReceiptName: decodedName, purchaseReceiptIsBackfill: parsed.data.isBackfill };
      const [margin, payment] = await Promise.all([prisma.grnMarginApproval.count({ where }), prisma.grnPaymentApproval.count({ where })]);
      if (margin || payment) return NextResponse.json({ error: "Revert margin and payment approvals before reverting GRN Received" }, { status: 409 });
    }
    const stageOrder = STAGE_ORDER;
    const stageIndex = stageOrder.indexOf(parsed.data.field);
    const now = new Date();
    const data: Record<string, Date | string | null> = {};
    for (const field of stageOrder.slice(stageIndex)) {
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
  if (parsed.data.field === "valuedAt" && (!row.handoverAt || (requiresVerificationBeforeValuation && !row.handoverReceivedAt))) {
    return NextResponse.json({ error: requiresVerificationBeforeValuation ? "Mark handover received before marking valued" : "Mark handover before marking valued" }, { status: 409 });
  }
  if (parsed.data.field === "receivedAt" && !(await readyForReceipt(row))) {
    return NextResponse.json({ error: requiresVerificationBeforeValuation ? "Mark handover received and valued before marking GRN received" : "Complete pricing review or link the intercompany purchase invoice before marking GRN received" }, { status: 409 });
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





