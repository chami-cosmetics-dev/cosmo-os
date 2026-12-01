import { prisma } from "@/lib/prisma";
import { ensureIntercompanyStorageFolders, isIntercompanyStorageSupplier } from "@/lib/grn-storage/intercompany";
import { normalizeGrnStorageSupplierKey } from "@/lib/grn-storage/sync-core";

export async function syncGrnStorageStockReturn(input: {
  erpCompany: string; returnId: string; supplierId: string; supplierName?: string | null;
  creation?: string | null; docstatus?: number | null; companyLocationId?: string;
}) {
  if (input.docstatus === 2 || !input.returnId.trim() || !input.supplierId.trim()) return;
  const location = await prisma.companyLocation.findFirst({ where: { erpnextCompany: input.erpCompany,
    ...(input.companyLocationId ? { id: input.companyLocationId } : {}) },
    select: { id: true, erpnextInstanceId: true, erpnextInstance: { select: { label: true } } } });
  if (!location?.erpnextInstanceId) return;
  const erp2 = /erp[_\s-]*2/i.test(location.erpnextInstance?.label ?? "");
  const supplierName = (input.supplierName || input.supplierId).trim();
  if (!await isIntercompanyStorageSupplier(prisma, input.supplierId, supplierName)) return;
  let supplier = await prisma.grnStorageFolder.findFirst({ where: {
    companyId: location.id, type: "SUPPLIER", status: "ACTIVE",
    ...(erp2 ? { supplierErp2Id: input.supplierId } : { supplierErp1Id: input.supplierId }),
  } });
  if (!supplier) {
    await prisma.grnStorageFolder.createMany({ data: [{ companyId: location.id, type: "COMPANY",
      name: input.erpCompany, normalizedName: normalizeGrnStorageSupplierKey(input.erpCompany) }], skipDuplicates: true });
    const company = await prisma.grnStorageFolder.findFirstOrThrow({ where: { companyId: location.id, type: "COMPANY" } });
    await prisma.grnStorageFolder.createMany({ data: [{ companyId: location.id, parentId: company.id,
      type: "SUPPLIER", name: supplierName, normalizedName: normalizeGrnStorageSupplierKey(supplierName),
      supplierKey: normalizeGrnStorageSupplierKey(supplierName),
      ...(erp2 ? { supplierErp2Id: input.supplierId } : { supplierErp1Id: input.supplierId }) }], skipDuplicates: true });
    supplier = await prisma.grnStorageFolder.findFirstOrThrow({ where: { companyId: location.id,
      type: "SUPPLIER", supplierKey: normalizeGrnStorageSupplierKey(supplierName) } });
  }
  const sections = await ensureIntercompanyStorageFolders(prisma, supplier);
  if (!sections) return;
  await prisma.grnStorageFolder.upsert({
    where: { sourceErp_erpStockReturnId: { sourceErp: location.erpnextInstanceId, erpStockReturnId: input.returnId } },
    create: { companyId: location.id, parentId: sections.creditNotes.id, type: "SSR",
      name: input.returnId, normalizedName: normalizeGrnStorageSupplierKey(input.returnId),
      sourceErp: location.erpnextInstanceId, erpStockReturnId: input.returnId },
    update: { parentId: sections.creditNotes.id },
  });
}
