import type { PrismaClient } from "@prisma/client";
import { deletionDateForPurchaseInvoice, isPurchaseInvoiceRetained } from "@/lib/grn-storage/retention";
import { ensureIntercompanyStorageFolders } from "@/lib/grn-storage/intercompany";

export function normalizeGrnStorageSupplierKey(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

function erpDate(value: string | Date | null | undefined): Date {
  if (value instanceof Date) return value;
  if (!value) return new Date(NaN);
  const clean = value.trim().replace(" ", "T");
  return new Date(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.test(clean)
    ? `${clean}${clean.includes("T") ? "" : "T00:00:00"}+05:30` : clean);
}

/** Keeps virtual folders independent of the GRN receipt and valuation workflow. */
export async function syncGrnStorageInvoiceCore(prisma: PrismaClient, input: {
  erpCompany: string;
  invoiceId: string;
  supplierId: string;
  supplierName?: string | null;
  creation: string | Date | null | undefined;
  postingDate?: string | Date | null;
  isReturn?: number | boolean | null;
  returnAgainst?: string | null;
  sourceErpId?: string;
}) {
  if (input.isReturn === 1 || input.isReturn === true || input.returnAgainst?.trim()) return;
  const creation = erpDate(input.creation);
  if (!input.invoiceId.trim() || !input.supplierId.trim() || Number.isNaN(creation.getTime())) return;
  if (!isPurchaseInvoiceRetained(creation)) return;

  const location = await prisma.companyLocation.findFirst({
    where: { erpnextCompany: input.erpCompany,
      ...(input.sourceErpId ? { erpnextInstanceId: input.sourceErpId } : {}) },
    select: { id: true, erpnextCompany: true, erpnextInstanceId: true, erpnextInstance: { select: { label: true } } },
  });
  if (!location?.erpnextInstanceId) return;
  const sourceErp = location.erpnextInstanceId;
  const deleted = await prisma.grnStorageDeletedPi.findUnique({
    where: { sourceErp_erpInvoiceId: { sourceErp, erpInvoiceId: input.invoiceId } }, select: { id: true },
  });
  if (deleted) return;
  const existing = await prisma.grnStorageFolder.findUnique({
    where: { sourceErp_erpInvoiceId: { sourceErp, erpInvoiceId: input.invoiceId } },
    select: { id: true },
  });
  if (existing) return;

  const supplierName = (input.supplierName || input.supplierId).trim();
  const supplierKey = normalizeGrnStorageSupplierKey(supplierName);
  if (!supplierKey) return;
  const postingDate = input.postingDate ? erpDate(input.postingDate) : null;

  await prisma.grnStorageFolder.createMany({ data: [{
    companyId: location.id, type: "COMPANY", name: location.erpnextCompany || input.erpCompany,
    normalizedName: normalizeGrnStorageSupplierKey(location.erpnextCompany || input.erpCompany),
  }], skipDuplicates: true });
  const company = await prisma.grnStorageFolder.findFirstOrThrow({ where: { companyId: location.id, type: "COMPANY" } });
  const erp2 = /erp[_\s-]*2/i.test(location.erpnextInstance?.label ?? "");
  let supplier = await prisma.grnStorageFolder.findFirst({ where: {
    companyId: location.id, type: "SUPPLIER",
    ...(erp2 ? { supplierErp2Id: input.supplierId } : { supplierErp1Id: input.supplierId }),
  } });
  if (!supplier) {
    await prisma.grnStorageFolder.createMany({ data: [{
      companyId: location.id, parentId: company.id, type: "SUPPLIER", name: supplierName,
      normalizedName: supplierKey, supplierKey,
      ...(erp2 ? { supplierErp2Id: input.supplierId } : { supplierErp1Id: input.supplierId }),
    }], skipDuplicates: true });
    supplier = await prisma.grnStorageFolder.findFirstOrThrow({ where: {
      companyId: location.id, type: "SUPPLIER", supplierKey,
    } });
  }
  if (supplier.name !== supplierName || (erp2 ? supplier.supplierErp2Id : supplier.supplierErp1Id) !== input.supplierId) {
    await prisma.grnStorageFolder.update({ where: { id: supplier.id }, data: {
      name: supplierName,
      ...(erp2 ? { supplierErp2Id: input.supplierId } : { supplierErp1Id: input.supplierId }),
    } });
  }
  const sections = await ensureIntercompanyStorageFolders(prisma, supplier);
  await prisma.grnStorageFolder.upsert({
      where: { sourceErp_erpInvoiceId: { sourceErp, erpInvoiceId: input.invoiceId } },
      create: {
        companyId: location.id, parentId: sections?.invoices.id || supplier.id, type: "PI",
        name: input.invoiceId, normalizedName: normalizeGrnStorageSupplierKey(input.invoiceId), sourceErp,
        erpInvoiceId: input.invoiceId, invoiceCreatedAt: creation,
        invoicePostingDate: postingDate && !Number.isNaN(postingDate.getTime()) ? postingDate : null,
        scheduledDeleteAt: deletionDateForPurchaseInvoice(creation),
      },
      update: {},
  });
}
