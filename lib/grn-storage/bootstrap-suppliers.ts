import { Prisma, type PrismaClient } from "@prisma/client";
import { normalizeGrnStorageSupplierKey } from "@/lib/grn-storage/sync-core";

type SupplierRelation = { companyId: string; supplierId: string; supplierName: string | null };

/** Existing PI history establishes company-supplier links without inventing combinations. */
export async function backfillGrnStorageSuppliers(db: PrismaClient, apply: boolean) {
  const locations = await db.companyLocation.findMany({
    where: { erpnextCompany: { not: null } },
    select: { id: true, erpnextCompany: true, erpnextInstance: { select: { label: true } } },
  });
  const locationIds = locations.map((location) => location.id);
  if (locationIds.length === 0) return { companyRoots: 0, supplierRelations: 0, missingSuppliers: 0, created: 0 };

  const relations = await db.$queryRaw<SupplierRelation[]>(Prisma.sql`
    SELECT DISTINCT l."id" AS "companyId", pi."supplier" AS "supplierId", pi."supplierName" AS "supplierName"
    FROM (
      SELECT "companyId", "supplier", "supplierName", "rawPayload", "isReturn", "returnAgainst" FROM "GrnPurchaseInvoice"
      UNION ALL
      SELECT "companyId", "supplier", "supplierName", "rawPayload", "isReturn", "returnAgainst" FROM "GrnBackfillPurchaseInvoice"
    ) pi
    JOIN "CompanyLocation" l ON l."companyId" = pi."companyId"
      AND LOWER(TRIM(l."erpnextCompany")) = LOWER(TRIM(COALESCE(
        pi."rawPayload"->>'company', pi."rawPayload"->'data'->>'company'
      )))
    WHERE l."id" IN (${Prisma.join(locationIds)}) AND TRIM(pi."supplier") <> ''
      AND COALESCE(pi."isReturn", 0) <> 1 AND NULLIF(TRIM(pi."returnAgainst"), '') IS NULL
  `);

  const existingRoots = await db.grnStorageFolder.findMany({
    where: { type: "COMPANY", companyId: { in: locationIds } },
    select: { id: true, companyId: true },
  });
  const rootsByCompany = new Map(existingRoots.map((root) => [root.companyId, root.id]));
  const missingRoots = locations.filter((location) => !rootsByCompany.has(location.id));
  if (apply && missingRoots.length) {
    await db.grnStorageFolder.createMany({ data: missingRoots.map((location) => ({
      companyId: location.id, type: "COMPANY", name: location.erpnextCompany!,
      normalizedName: normalizeGrnStorageSupplierKey(location.erpnextCompany!),
    })), skipDuplicates: true });
    const roots = await db.grnStorageFolder.findMany({
      where: { type: "COMPANY", companyId: { in: locationIds } }, select: { id: true, companyId: true },
    });
    for (const root of roots) rootsByCompany.set(root.companyId, root.id);
  }

  const existingSuppliers = await db.grnStorageFolder.findMany({
    where: { type: "SUPPLIER", companyId: { in: locationIds } },
    select: { companyId: true, supplierKey: true, supplierErp1Id: true, supplierErp2Id: true },
  });
  const existingKeys = new Set(existingSuppliers.flatMap((row) => [
    row.supplierKey ? `${row.companyId}:name:${row.supplierKey}` : "",
    row.supplierErp1Id ? `${row.companyId}:id:${row.supplierErp1Id}` : "",
    row.supplierErp2Id ? `${row.companyId}:id:${row.supplierErp2Id}` : "",
  ]).filter(Boolean));
  const locationById = new Map(locations.map((location) => [location.id, location]));
  const missing = new Map<string, { companyId: string; parentId: string; type: string; name: string;
    normalizedName: string; supplierKey: string; supplierErp1Id?: string; supplierErp2Id?: string }>();
  for (const relation of relations) {
    const location = locationById.get(relation.companyId);
    const supplierId = relation.supplierId?.trim();
    const name = (relation.supplierName || supplierId || "").trim();
    const supplierKey = normalizeGrnStorageSupplierKey(name);
    if (!location || !supplierId || !supplierKey) continue;
    const nameKey = `${relation.companyId}:name:${supplierKey}`;
    const idKey = `${relation.companyId}:id:${supplierId}`;
    if (existingKeys.has(nameKey) || existingKeys.has(idKey) || missing.has(nameKey)) continue;
    const parentId = rootsByCompany.get(relation.companyId);
    // Dry run may count a missing company root; parent IDs exist after apply.
    if (!parentId && apply) continue;
    const erp2 = /erp[\s_-]*2\b/i.test(location.erpnextInstance?.label || "");
    missing.set(nameKey, { companyId: relation.companyId, parentId: parentId || "",
      type: "SUPPLIER", name, normalizedName: supplierKey, supplierKey,
      ...(erp2 ? { supplierErp2Id: supplierId } : { supplierErp1Id: supplierId }) });
  }

  let created = 0;
  if (apply) {
    const rows = [...missing.values()];
    for (let i = 0; i < rows.length; i += 200) {
      const result = await db.grnStorageFolder.createMany({ data: rows.slice(i, i + 200), skipDuplicates: true });
      created += result.count;
    }
  }
  return { companyRoots: missingRoots.length, supplierRelations: relations.length,
    missingSuppliers: missing.size, created };
}
