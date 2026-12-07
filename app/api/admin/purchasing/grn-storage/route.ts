import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getGrnStorageAccess, locationWhere } from "@/lib/grn-storage/access";
import { deleteStoredFile, isStoredFileInFolder, storageFolder } from "@/lib/file-storage";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { ensureIntercompanyStorageFolders } from "@/lib/grn-storage/intercompany";
import { syncGrnStorageStockReturn } from "@/lib/grn-storage/sync-return";

export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const normalized = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");

function validFolderName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 120 &&
    !/[\\/\x00-\x1f<>:"|?*]/.test(value) && value !== "." && value !== "..";
}

function dateWindow(params: URLSearchParams) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const first = new Date(Date.UTC(year, month - 1, 1) - 330 * 60000);
  const last = new Date(Date.UTC(year, month, 1) - 330 * 60000);
  const from = params.get("from") ? new Date(`${params.get("from")}T00:00:00+05:30`) : first;
  const to = params.get("to") ? new Date(new Date(`${params.get("to")}T00:00:00+05:30`).getTime() + 86400000) : last;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return null;
  return { gte: from, lt: to };
}

export async function GET(request: NextRequest) {
  const access = await getGrnStorageAccess();
  if (!access.ok) return jsonError(access.error, access.status);
  const params = request.nextUrl.searchParams;
  const dates = dateWindow(params);
  if (!dates) return jsonError("Invalid date range", 400);
  const page = Math.max(1, Math.min(10000, Number(params.get("page")) || 1));
  const take = Math.max(1, Math.min(100, Number(params.get("limit")) || 50));
  const search = params.get("search")?.trim();
  const folderId = params.get("folderId")?.trim();

  if (!folderId && !search) {
    const locations = await prisma.companyLocation.findMany({
      where: { companyId: access.tenantId, erpnextCompany: { not: null },
        ...(access.locationIds ? { id: { in: access.locationIds } } : {}) },
      select: { id: true, erpnextCompany: true },
    });
    await prisma.grnStorageFolder.createMany({
      data: locations.map((location) => ({ companyId: location.id, type: "COMPANY",
        name: location.erpnextCompany!, normalizedName: normalized(location.erpnextCompany!) })),
      skipDuplicates: true,
    });
    const roots = await prisma.grnStorageFolder.findMany({ where: {
      type: "COMPANY", companyId: { in: locations.map((location) => location.id) },
    }, select: { id: true, companyId: true, name: true } });
    const names = new Map(locations.map((location) => [location.id, location.erpnextCompany!]));
    for (const root of roots) {
      const name = names.get(root.companyId);
      if (name && root.name !== name) await prisma.grnStorageFolder.update({ where: { id: root.id },
        data: { name, normalizedName: normalized(name) } });
    }
  }

  const parent = folderId ? await prisma.grnStorageFolder.findFirst({
    where: { id: folderId, ...locationWhere(access), status: "ACTIVE" },
    select: { id: true, companyId: true, parentId: true, type: true, name: true,
      erpInvoiceId: true, sourceErp: true, scheduledDeleteAt: true },
  }) : null;
  if (folderId && !parent) return jsonError("Folder not found", 404);
  if (parent?.type === "SUPPLIER") {
    const supplier = await prisma.grnStorageFolder.findUniqueOrThrow({ where: { id: parent.id } });
    const sections = await ensureIntercompanyStorageFolders(prisma, supplier);
    if (sections) {
      const location = await prisma.companyLocation.findUnique({ where: { id: supplier.companyId },
        select: { erpnextCompany: true } });
      const ids = [supplier.supplierErp1Id, supplier.supplierErp2Id].filter((id): id is string => Boolean(id));
      if (location?.erpnextCompany && ids.length) {
        const returnWhere = {
          companyId: access.tenantId, supplier: { in: ids }, deletedAt: null, docstatus: { not: 2 },
        };
        const returnSelect = { name: true, supplier: true, supplierName: true, creation: true, rawPayload: true } as const;
        const [liveReturns, backfillReturns] = await Promise.all([
          prisma.grnSupplierStockReturn.findMany({ where: returnWhere, select: returnSelect }),
          prisma.grnBackfillSupplierStockReturn.findMany({ where: returnWhere, select: returnSelect }),
        ]);
        const returns = [...liveReturns, ...backfillReturns];
        for (const row of returns) {
          const payload = row.rawPayload as Record<string, unknown>;
          const company = typeof payload.company === "string" ? payload.company :
            (payload.data as Record<string, unknown> | undefined)?.company;
          if (company !== location.erpnextCompany) continue;
          await syncGrnStorageStockReturn({ erpCompany: location.erpnextCompany,
            returnId: row.name, supplierId: row.supplier, supplierName: row.supplierName,
            creation: row.creation?.toISOString() });
        }
      }
    }
  }
  const breadcrumbs: Array<{ id: string; name: string; type: string }> = [];
  let current = parent;
  for (let depth = 0; current && depth < 4; depth++) {
    breadcrumbs.unshift({ id: current.id, name: current.name, type: current.type });
    current = current.parentId ? await prisma.grnStorageFolder.findFirst({
      where: { id: current.parentId, ...locationWhere(access), status: "ACTIVE" },
      select: { id: true, companyId: true, parentId: true, type: true, name: true,
        erpInvoiceId: true, sourceErp: true, scheduledDeleteAt: true },
    }) : null;
  }
  const where = {
    ...locationWhere(access), status: "ACTIVE",
    ...(search ? { type: "PI", erpInvoiceId: { contains: search, mode: "insensitive" as const } }
      : { parentId: folderId || null }),
    ...((search || parent?.type === "INVOICES") ? { OR: [
      { type: "MANUAL", createdAt: dates }, { type: "PI", invoiceCreatedAt: dates },
    ] } : {}),
  };
  const [folders, folderTotal, files, fileTotal] = await Promise.all([
    prisma.grnStorageFolder.findMany({ where, orderBy: [{ type: "asc" }, { name: "asc" }], skip: (page - 1) * take, take,
      select: { id: true, companyId: true, parentId: true, type: true, name: true,
        erpInvoiceId: true, sourceErp: true, invoiceCreatedAt: true, scheduledDeleteAt: true,
        createdAt: true, _count: { select: { files: true, children: true } } } }),
    prisma.grnStorageFolder.count({ where }),
    parent && (["PI", "MANUAL", "SSR"].includes(parent.type))
      ? prisma.grnStorageFile.findMany({ where: { folderId: parent.id, status: { in: ["ACTIVE", "DELETE_FAILED"] } },
          orderBy: { createdAt: "desc" }, skip: (page - 1) * take, take,
          select: { id: true, displayName: true, extension: true, mimeType: true, sizeBytes: true, status: true,
            uploadedById: true, createdAt: true, updatedAt: true } })
      : Promise.resolve([]),
    parent && (["PI", "MANUAL", "SSR"].includes(parent.type))
      ? prisma.grnStorageFile.count({ where: { folderId: parent.id, status: { in: ["ACTIVE", "DELETE_FAILED"] } } })
      : Promise.resolve(0),
  ]);
  type Stats = { groupId: string; piFolders: bigint; fileCount: bigint; bytes: bigint };
  const aggregate = async (column: "companyId" | "parentId", ids: string[]): Promise<Stats[]> => {
    if (ids.length === 0) return [];
    const group = column === "companyId" ? Prisma.raw('f."companyId"') :
      Prisma.raw('CASE WHEN p."type" IN (\'INVOICES\', \'CREDIT_NOTES\') THEN p."parentId" ELSE f."parentId" END');
    return prisma.$queryRaw<Stats[]>(Prisma.sql`
      SELECT ${group} AS "groupId",
        COUNT(DISTINCT f."id") FILTER (WHERE f."type" = 'PI' AND f."invoiceCreatedAt" >= ${dates.gte} AND f."invoiceCreatedAt" < ${dates.lt}) AS "piFolders",
        COUNT(sf."id") FILTER (WHERE (f."type" = 'PI' AND f."invoiceCreatedAt" >= ${dates.gte} AND f."invoiceCreatedAt" < ${dates.lt}) OR (f."type" = 'MANUAL' AND f."createdAt" >= ${dates.gte} AND f."createdAt" < ${dates.lt})) AS "fileCount",
        COALESCE(SUM(sf."sizeBytes") FILTER (WHERE (f."type" = 'PI' AND f."invoiceCreatedAt" >= ${dates.gte} AND f."invoiceCreatedAt" < ${dates.lt}) OR (f."type" = 'MANUAL' AND f."createdAt" >= ${dates.gte} AND f."createdAt" < ${dates.lt})), 0) AS "bytes"
      FROM "grn_storage_folders" f LEFT JOIN "grn_storage_folders" p ON p."id" = f."parentId"
      LEFT JOIN "grn_storage_files" sf ON sf."folderId" = f."id" AND sf."status" = 'ACTIVE'
      WHERE ${group} IN (${Prisma.join(ids)}) AND f."status" = 'ACTIVE' AND f."type" IN ('PI', 'MANUAL')
      GROUP BY ${group}`);
  };
  const companyStats = await aggregate("companyId", folders.filter((row) => row.type === "COMPANY").map((row) => row.companyId));
  const supplierStats = await aggregate("parentId", folders.filter((row) => row.type === "SUPPLIER").map((row) => row.id));
  const stats = new Map([...companyStats, ...supplierStats].map((row) => [row.groupId, row]));
  const instances = await prisma.erpnextInstance.findMany({ where: {
    id: { in: folders.flatMap((row) => row.sourceErp ? [row.sourceErp] : []) },
  }, select: { id: true, label: true } });
  const erpNames = new Map(instances.map((instance) => [instance.id, instance.label]));
  const piFolder = parent?.type === "PI" && parent.erpInvoiceId ? parent : null;
  const piName = piFolder?.erpInvoiceId;
  const piSelect = { name: true, companyId: true, docstatus: true, supplier: true, supplierName: true, postingDate: true,
    items: { select: { id: true, itemCode: true, itemName: true, qty: true, rate: true } } } as const;
  const livePi = piFolder && piName ? await prisma.grnPurchaseInvoice.findFirst({ where: {
    companyId: access.tenantId, name: piName, docstatus: { not: 2 }, isReturn: { not: 1 }, deletedAt: null,
    purchaseReceipt: { companyLocationId: piFolder.companyId, deletedAt: null, docstatus: { not: 2 } },
  }, select: { ...piSelect, purchaseReceipt: { select: {
    name: true, handoverReceivedAt: true, valuedAt: true, valuationConfirmedAt: true,
    requiresValuationConfirmation: true, receivedAt: true, piSubmitError: true,
  } } } }) : null;
  const backfillPi = !livePi && piFolder && piName ? await prisma.grnBackfillPurchaseInvoice.findFirst({ where: {
    companyId: access.tenantId, name: piName, isReturn: { not: 1 }, deletedAt: null,
  }, select: piSelect }) : null;
  const pi = livePi || backfillPi;
  const grn = livePi?.purchaseReceipt;
  const canConfirm = Boolean(!isVaultOsDeployment() && grn?.handoverReceivedAt && grn.valuedAt && !grn.valuationConfirmedAt &&
    !grn.receivedAt && grn.requiresValuationConfirmation &&
    hasPermission(await getCurrentUserContext(), "purchasing.grn.mark_valued"));
  return NextResponse.json({ parent, breadcrumbs, folders: folders.map((folder) => {
    const summary = stats.get(folder.type === "COMPANY" ? folder.companyId : folder.id);
    return { ...folder, sourceErpLabel: folder.sourceErp ? erpNames.get(folder.sourceErp) ?? folder.sourceErp : null,
      fileCount: folder._count.files, childCount: folder._count.children,
      piFolderCount: Number(summary?.piFolders ?? 0), totalFileCount: Number(summary?.fileCount ?? 0),
      totalBytes: String(summary?.bytes ?? 0), _count: undefined };
  }),
    files: files.map((file) => ({ ...file, sizeBytes: String(file.sizeBytes) })),
    pi: pi ? { ...pi, postingDate: pi.postingDate?.toISOString() ?? null,
      items: pi.items.map((item) => ({ ...item, qty: Number(item.qty), rate: Number(item.rate) })) } : null,
    confirmation: canConfirm ? { companyId: access.tenantId, purchaseReceiptName: grn!.name,
      purchaseInvoiceName: livePi!.name, error: grn!.piSubmitError } : null,
    total: fileTotal || folderTotal, page, limit: take,
    canManage: access.canManage });
}

export async function POST(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return jsonError(access.error, access.status);
  const body = await request.json().catch(() => null) as { parentId?: string; name?: string } | null;
  if (!body?.parentId || !validFolderName(body.name)) return jsonError("Invalid folder name or parent", 400);
  const parent = await prisma.grnStorageFolder.findFirst({ where: {
    id: body.parentId, type: { in: ["SUPPLIER", "INVOICES"] }, status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, companyId: true, type: true } });
  if (!parent) return jsonError("Supplier folder not found", 404);
  if (parent.type === "SUPPLIER" && await prisma.grnStorageFolder.count({ where: {
    parentId: parent.id, type: "INVOICES", status: "ACTIVE",
  } })) return jsonError("Create invoice folders inside Invoices", 409);
  const name = body.name.trim();
  const duplicate = await prisma.grnStorageFolder.findFirst({ where: {
    parentId: parent.id, normalizedName: normalized(name), status: "ACTIVE",
  }, select: { id: true } });
  if (duplicate) return jsonError("A folder with this name already exists", 409);
  try {
    const folder = await prisma.grnStorageFolder.create({ data: {
      companyId: parent.companyId, parentId: parent.id, type: "MANUAL", name,
      normalizedName: normalized(name), createdById: access.userId,
    } });
    await prisma.auditLog.create({ data: { companyId: access.tenantId, actorUserId: access.userId,
      module: "grn_storage", action: "create_folder", entityType: "GrnStorageFolder", entityId: folder.id,
      summary: "Created manual GRN Storage folder" } }).catch((cause) => console.error("[GRN Storage] Folder audit failed", cause));
    return NextResponse.json({ folder }, { status: 201 });
  } catch {
    return jsonError("Could not create folder", 409);
  }
}

export async function PATCH(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return jsonError(access.error, access.status);
  const body = await request.json().catch(() => null) as { id?: string; name?: string } | null;
  if (!body?.id || !validFolderName(body.name)) return jsonError("Invalid folder name", 400);
  const folder = await prisma.grnStorageFolder.findFirst({ where: {
    id: body.id, type: "MANUAL", status: "ACTIVE", ...locationWhere(access),
  } });
  if (!folder) return jsonError("Manual folder not found", 404);
  const name = body.name.trim();
  const duplicate = await prisma.grnStorageFolder.findFirst({ where: {
    id: { not: folder.id }, parentId: folder.parentId, normalizedName: normalized(name), status: "ACTIVE",
  } });
  if (duplicate) return jsonError("A folder with this name already exists", 409);
  const updated = await prisma.grnStorageFolder.update({ where: { id: folder.id },
    data: { name, normalizedName: normalized(name) } });
  await prisma.auditLog.create({ data: { companyId: access.tenantId, actorUserId: access.userId,
    module: "grn_storage", action: "rename_folder", entityType: "GrnStorageFolder", entityId: folder.id,
    summary: "Renamed manual GRN Storage folder" } }).catch((cause) => console.error("[GRN Storage] Folder audit failed", cause));
  return NextResponse.json({ folder: updated });
}

export async function DELETE(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return jsonError(access.error, access.status);
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Folder ID required", 400);
  const folder = await prisma.grnStorageFolder.findFirst({ where: {
    id, type: { in: ["MANUAL", "PI"] }, status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, type: true, sourceErp: true, erpInvoiceId: true, scheduledDeleteAt: true,
    files: { select: { id: true, cloudinaryUrl: true } } } });
  if (!folder) return jsonError("Folder not found", 404);
  if (folder.type === "PI") {
    if (!folder.sourceErp || !folder.erpInvoiceId || !folder.scheduledDeleteAt) return jsonError("PI identity is incomplete", 409);
    await prisma.grnStorageDeletedPi.upsert({ where: {
      sourceErp_erpInvoiceId: { sourceErp: folder.sourceErp, erpInvoiceId: folder.erpInvoiceId },
    }, create: { sourceErp: folder.sourceErp, erpInvoiceId: folder.erpInvoiceId,
      expiresAt: folder.scheduledDeleteAt }, update: {} });
  }
  await prisma.grnStorageFolder.update({ where: { id }, data: { status: "PENDING_DELETION" } });
  for (const file of folder.files) {
    if (!isStoredFileInFolder(file.cloudinaryUrl, storageFolder("grn-storage"))) {
      await prisma.grnStorageFolder.update({ where: { id }, data: { status: "ACTIVE" } });
      return jsonError("Folder contains an invalid asset reference", 500);
    }
    try {
      await deleteStoredFile(file.cloudinaryUrl);
      await prisma.grnStorageFile.delete({ where: { id: file.id } });
    } catch (cause) {
      console.error("[GRN Storage] Manual folder deletion failed", cause);
      await prisma.grnStorageFolder.update({ where: { id }, data: { status: "ACTIVE" } });
      return jsonError("Some files could not be deleted. Please retry.", 502);
    }
  }
  await prisma.grnStorageFolder.delete({ where: { id } });
  await prisma.auditLog.create({ data: { companyId: access.tenantId, actorUserId: access.userId,
    module: "grn_storage", action: "delete_folder", entityType: "GrnStorageFolder", entityId: id,
    summary: `Deleted ${folder.type} GRN Storage folder` } }).catch((cause) => console.error("[GRN Storage] Folder audit failed", cause));
  return NextResponse.json({ ok: true });
}
