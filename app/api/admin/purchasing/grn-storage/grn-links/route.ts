import { NextRequest, NextResponse } from "next/server";
import { getGrnStorageAccess, locationWhere } from "@/lib/grn-storage/access";
import { prisma } from "@/lib/prisma";
import { syncGrnStorageInvoice } from "@/lib/grn-storage/sync";

export async function POST(request: NextRequest) {
  const access = await getGrnStorageAccess();
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = await request.json().catch(() => null) as { invoices?: Array<{ name: string; companyLocationId: string }>;
    stockReturns?: Array<{ name: string; companyName: string }> } | null;
  if (!Array.isArray(body?.invoices) || body.invoices.length > 1000 ||
    (body.stockReturns !== undefined && (!Array.isArray(body.stockReturns) || body.stockReturns.length > 1000))) {
    return NextResponse.json({ error: "Invalid invoice batch" }, { status: 400 });
  }
  const pairs = body.invoices.filter((row) => typeof row.name === "string" && typeof row.companyLocationId === "string" && row.name.length <= 160);
  const returnPairs = (body.stockReturns || []).filter((row) => typeof row.name === "string" &&
    typeof row.companyName === "string" && row.name.length <= 160 && row.companyName.length <= 160);
  const pairKeys = new Set(pairs.map((row) => `${row.companyLocationId}:${row.name}`));
  const folderWhere = { type: "PI", status: "ACTIVE",
    AND: [locationWhere(access), { companyId: { in: [...new Set(pairs.map((row) => row.companyLocationId))] } }],
    erpInvoiceId: { in: [...new Set(pairs.map((row) => row.name))] },
  };
  let folders = await prisma.grnStorageFolder.findMany({ where: folderWhere, select: { id: true, companyId: true, erpInvoiceId: true,
    _count: { select: { files: true } } } });
  const found = new Set(folders.map((row) => `${row.companyId}:${row.erpInvoiceId}`));
  // Keep folder repair bounded so existing PI links return promptly.
  const missing = pairs.filter((row) => !found.has(`${row.companyLocationId}:${row.name}`)).slice(0, 8);
  if (missing.length) {
    const missingLocationIds = [...new Set(missing.map((row) => row.companyLocationId))];
    const locations = await prisma.companyLocation.findMany({ where: {
      id: { in: access.locationIds ? missingLocationIds.filter((id) => access.locationIds!.includes(id)) : missingLocationIds },
      companyId: access.tenantId,
    }, select: { id: true, erpnextCompany: true, erpnextInstanceId: true } });
    const locationById = new Map(locations.map((row) => [row.id, row]));
    const invoices = await prisma.grnPurchaseInvoice.findMany({ where: {
      companyId: access.tenantId, name: { in: [...new Set(missing.map((row) => row.name))] },
      deletedAt: null,
    }, select: { name: true, supplier: true, supplierName: true, creation: true, postingDate: true,
      isReturn: true, returnAgainst: true, purchaseReceipt: { select: { companyLocationId: true } } } });
    const invoiceByKey = new Map(invoices.filter((row) => row.purchaseReceipt?.companyLocationId)
      .map((row) => [`${row.purchaseReceipt!.companyLocationId}:${row.name}`, row]));
    for (let offset = 0; offset < missing.length; offset += 8) {
      await Promise.all(missing.slice(offset, offset + 8).map(async (pair) => {
        const location = locationById.get(pair.companyLocationId);
        const invoice = invoiceByKey.get(`${pair.companyLocationId}:${pair.name}`);
        if (!location?.erpnextCompany || !location.erpnextInstanceId || !invoice) return;
        try {
          await syncGrnStorageInvoice({ erpCompany: location.erpnextCompany,
            sourceErpId: location.erpnextInstanceId, invoiceId: invoice.name,
            supplierId: invoice.supplier, supplierName: invoice.supplierName,
            creation: invoice.creation, postingDate: invoice.postingDate,
            isReturn: invoice.isReturn, returnAgainst: invoice.returnAgainst });
        } catch (error) {
          console.error("[GRN Storage] Failed to repair PI folder", { invoice: pair.name, error });
        }
      }));
    }
    folders = await prisma.grnStorageFolder.findMany({ where: folderWhere,
      select: { id: true, companyId: true, erpInvoiceId: true, _count: { select: { files: true } } } });
  }
  const returnLocations = returnPairs.length ? await prisma.companyLocation.findMany({ where: {
    companyId: access.tenantId, erpnextCompany: { in: [...new Set(returnPairs.map((row) => row.companyName))] },
    ...(access.locationIds ? { id: { in: access.locationIds } } : {}),
  }, select: { id: true, erpnextCompany: true } }) : [];
  const returnCompanyById = new Map(returnLocations.map((row) => [row.id, row.erpnextCompany]));
  const returnIds = returnLocations.map((row) => row.id);
  const returnWhere = { type: "SSR", status: "ACTIVE", ...locationWhere(access),
    companyId: { in: returnIds },
    erpStockReturnId: { in: [...new Set(returnPairs.map((row) => row.name))] } };
  const returnFolders = returnPairs.length ? await prisma.grnStorageFolder.findMany({ where: returnWhere,
    select: { id: true, companyId: true, erpStockReturnId: true, _count: { select: { files: true } } } }) : [];
  const returnKeys = new Set(returnPairs.map((row) => `${row.companyName}:${row.name}`));
  return NextResponse.json({ links: [
    ...folders.filter((row) => pairKeys.has(`${row.companyId}:${row.erpInvoiceId}`))
      .map((row) => ({ folderId: row.id, companyLocationId: row.companyId, name: row.erpInvoiceId,
        type: "PI", fileCount: row._count.files })),
    ...returnFolders.filter((row) => returnKeys.has(`${returnCompanyById.get(row.companyId)}:${row.erpStockReturnId}`))
      .map((row) => ({ folderId: row.id, companyLocationId: row.companyId, companyName: returnCompanyById.get(row.companyId),
        name: row.erpStockReturnId, type: "SSR", fileCount: row._count.files })),
  ] });
}
