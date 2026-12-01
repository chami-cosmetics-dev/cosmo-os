import { NextRequest, NextResponse } from "next/server";
import { Readable } from "node:stream";
import { fetchStoredFile, isStoredFileInFolder, storageFolder } from "@/lib/file-storage";
import { getGrnStorageAccess, locationWhere } from "@/lib/grn-storage/access";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const safe = (name: string) => name.replace(/[\\/\x00-\x1f<>:"|?*]/g, "_").replace(/^\.+$/, "folder");

export async function GET(request: NextRequest) {
  const access = await getGrnStorageAccess();
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const rootId = request.nextUrl.searchParams.get("folderId");
  const allCompanies = request.nextUrl.searchParams.get("scope") === "all";
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  if (Boolean(rootId) === allCompanies || !/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
    return NextResponse.json({ error: "Choose one folder or all companies and a date range" }, { status: 400 });
  }
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
  }
  const root = rootId ? await prisma.grnStorageFolder.findFirst({ where: {
    id: rootId, type: { in: ["COMPANY", "SUPPLIER"] }, status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, name: true, type: true, companyId: true } }) : null;
  if (rootId && !root) return NextResponse.json({ error: "Folder not found" }, { status: 404 });
  const companies = allCompanies ? await prisma.grnStorageFolder.findMany({ where: {
    type: "COMPANY", status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, name: true } }) : root?.type === "COMPANY" ? [{ id: root.id, name: root.name }] : [];
  const companyNames = new Map(companies.map((company) => [company.id, safe(company.name)]));
  const suppliers = companies.length ? await prisma.grnStorageFolder.findMany({ where: {
    parentId: { in: companies.map((company) => company.id) }, type: "SUPPLIER", status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, name: true, parentId: true } }) : root?.type === "SUPPLIER"
    ? [{ id: root.id, name: root.name, parentId: null }] : [];
  const supplierNames = new Map(suppliers.map((supplier) => [supplier.id,
    `${supplier.parentId ? `${companyNames.get(supplier.parentId) || "Company"}/` : ""}${safe(supplier.name)}`]));
  const supplierIds = suppliers.map((supplier) => supplier.id);
  const sections = supplierIds.length ? await prisma.grnStorageFolder.findMany({ where: {
    parentId: { in: supplierIds }, type: { in: ["INVOICES", "CREDIT_NOTES"] },
    status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, name: true, parentId: true } }) : [];
  const sectionNames = new Map(sections.map((section) => [section.id,
    `${supplierNames.get(section.parentId || "") || "Supplier"}/${safe(section.name)}`]));
  const parentIds = [...supplierIds, ...sections.map((section) => section.id)];
  let cursor: string | undefined;
  const folders: Array<{ id: string; name: string; parentId: string | null }> = [];
  while (parentIds.length) {
    const page = await prisma.grnStorageFolder.findMany({ where: {
      parentId: { in: parentIds }, status: "ACTIVE", ...locationWhere(access),
      OR: [{ type: "PI", invoiceCreatedAt: { gte: start, lt: end } },
        { type: "MANUAL", createdAt: { gte: start, lt: end } },
        { type: "SSR", createdAt: { gte: start, lt: end } }],
    }, select: { id: true, name: true, parentId: true }, orderBy: { id: "asc" }, take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    folders.push(...page);
    if (page.length < 500) break;
    cursor = page.at(-1)!.id;
  }
  const folderNames = new Map(folders.map((folder) => [folder.id,
    `${sectionNames.get(folder.parentId || "") || supplierNames.get(folder.parentId || "") || "Supplier"}/${safe(folder.name)}/`]));
  const archiver = (await import("archiver")).default;
  const archive = archiver("zip", { zlib: { level: 0 } });
  for (const folder of folders) {
    let fileCursor: string | undefined;
    for (;;) {
      const files = await prisma.grnStorageFile.findMany({ where: { folderId: folder.id, status: "ACTIVE" },
        orderBy: { id: "asc" }, take: 100,
        ...(fileCursor ? { cursor: { id: fileCursor }, skip: 1 } : {}) });
      for (const file of files) {
        if (!isStoredFileInFolder(file.cloudinaryUrl, storageFolder("grn-storage"))) {
          return NextResponse.json({ error: "Invalid GRN asset" }, { status: 500 });
        }
        archive.append(Readable.from((async function* () {
          const upstream = await fetchStoredFile(file.cloudinaryUrl);
          if (!upstream.ok || !upstream.body) throw new Error(`File ${file.id} could not be retrieved`);
          const reader = upstream.body.getReader();
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            yield Buffer.from(part.value);
          }
        })()), { name: `${folderNames.get(folder.id)}${safe(file.displayName)}` });
      }
      if (files.length < 100) break;
      fileCursor = files.at(-1)!.id;
    }
  }
  void archive.finalize();
  const body = Readable.toWeb(archive) as ReadableStream<Uint8Array>;
  try {
    await prisma.auditLog.create({ data: { companyId: access.tenantId, actorUserId: access.userId,
      module: "grn_storage", action: "zip", entityType: allCompanies ? "Company" : "GrnStorageFolder",
      entityId: root?.id || access.tenantId,
      summary: allCompanies ? "Generated all-company GRN Storage ZIP" : "Generated GRN Storage ZIP" } });
  } catch (cause) { console.error("[GRN Storage] ZIP audit failed", cause); }
  return new Response(body, { headers: { "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(allCompanies ? "GRN Storage - All Companies" : safe(root!.name))}.zip`,
    "Cache-Control": "private, no-store" } });
}
