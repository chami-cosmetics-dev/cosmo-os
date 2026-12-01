import type { PrismaClient } from "@prisma/client";
import { isIntercompanyPurchaseSupplier } from "@/lib/osf/erp-purchases";

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");

export async function isIntercompanyStorageSupplier(db: PrismaClient, supplierId: string | null, supplierName: string | null) {
  const prefixes = (await db.companyLocation.findMany({
    where: { supplierPrefix: { not: null } }, select: { supplierPrefix: true },
  })).flatMap((row) => row.supplierPrefix?.trim() ? [row.supplierPrefix.trim()] : []);
  return isIntercompanyPurchaseSupplier(supplierId, supplierName, prefixes);
}

export async function ensureIntercompanyStorageFolders(db: PrismaClient, supplier: {
  id: string; companyId: string; supplierErp1Id?: string | null; supplierErp2Id?: string | null; name: string;
}) {
  if (!await isIntercompanyStorageSupplier(db, supplier.supplierErp2Id || supplier.supplierErp1Id || null, supplier.name)) return null;
  for (const [type, name] of [["INVOICES", "Invoices"], ["CREDIT_NOTES", "Credit Notes"]]) {
    const existing = await db.grnStorageFolder.findFirst({ where: {
      parentId: supplier.id, type, status: "ACTIVE",
    }, select: { id: true } });
    if (!existing) await db.grnStorageFolder.createMany({ data: [{
      companyId: supplier.companyId, parentId: supplier.id, type, name, normalizedName: normalize(name),
    }], skipDuplicates: true });
  }
  const invoices = await db.grnStorageFolder.findFirstOrThrow({ where: { parentId: supplier.id, type: "INVOICES", status: "ACTIVE" } });
  const creditNotes = await db.grnStorageFolder.findFirstOrThrow({ where: { parentId: supplier.id, type: "CREDIT_NOTES", status: "ACTIVE" } });
  await db.grnStorageFolder.updateMany({ where: { parentId: supplier.id, type: { in: ["PI", "MANUAL"] }, status: "ACTIVE" },
    data: { parentId: invoices.id } });
  return { invoices, creditNotes };
}
