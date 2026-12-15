import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getGrnStorageAccess, locationWhere } from "@/lib/grn-storage/access";

async function handle(request: NextRequest, write: boolean) {
  const access = await getGrnStorageAccess(write);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = write ? await request.json().catch(() => null) : null;
  if (write && (!body || typeof body.folderId !== "string" || typeof body.remark !== "string" || body.remark.length > 2000))
    return NextResponse.json({ error: "Invalid remark (maximum 2000 characters)" }, { status: 400 });
  const folder = await prisma.grnStorageFolder.findFirst({ where: {
    id: write ? body.folderId : request.nextUrl.searchParams.get("folderId") || "", type: "PI", status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true } });
  if (!folder) return NextResponse.json({ error: "Folder not found" }, { status: 404 });
  if (write) {
    await prisma.grnStorageItemRemark.upsert({ where: { folderId_itemKey: { folderId: folder.id, itemKey: "invoice" } },
      create: { folderId: folder.id, itemKey: "invoice", remark: body.remark, updatedById: access.userId },
      update: { remark: body.remark, updatedById: access.userId } });
    return NextResponse.json({ ok: true });
  }
  const remarks = await prisma.grnStorageItemRemark.findUnique({ where: { folderId_itemKey: { folderId: folder.id, itemKey: "invoice" } }, select: { remark: true } });
  return NextResponse.json({ remark: remarks?.remark || "" }, { headers: { "Cache-Control": "private, no-store" } });
}
export const GET = (request: NextRequest) => handle(request, false);
export const PUT = (request: NextRequest) => handle(request, true);
