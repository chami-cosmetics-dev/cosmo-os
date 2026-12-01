import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { deleteStoredFile, fetchStoredFile, isStoredFileInFolder, storageFolder, uploadStoredFile } from "@/lib/file-storage";
import { getGrnStorageAccess, locationWhere } from "@/lib/grn-storage/access";
import { prisma } from "@/lib/prisma";
import { registerGrnStorageOrphan } from "@/lib/grn-storage/orphans";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TYPES: Record<string, string[]> = {
  pdf: ["application/pdf"], xls: ["application/vnd.ms-excel"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  csv: ["text/csv", "application/vnd.ms-excel"],
  doc: ["application/msword"], docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"], webp: ["image/webp"],
  heic: ["image/heic", "image/heif"], tif: ["image/tiff"], tiff: ["image/tiff"],
};
const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const normalize = (name: string) => name.trim().toLocaleLowerCase("en");
const safeName = (name: string) => name.length > 0 && name.length <= 200 && !/[\\/\x00-\x1f<>:"|?*]/.test(name);

function fileError(file: File, bytes: Buffer) {
  if (!safeName(file.name)) return "Invalid filename";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!TYPES[ext]?.includes(file.type)) return "Unsupported file format or MIME type";
  const configured = Number(process.env.GRN_STORAGE_MAX_FILE_BYTES);
  const max = Number.isFinite(configured) && configured > 0 ? Math.min(configured, 10 * 1024 * 1024) : 10 * 1024 * 1024;
  if (file.size > max) return `File exceeds ${Math.floor(max / 1024 / 1024)} MB limit`;
  if (ext === "pdf" && bytes.subarray(0, 5).toString() !== "%PDF-") return "Invalid PDF file";
  if ((ext === "jpg" || ext === "jpeg") && !(bytes[0] === 0xff && bytes[1] === 0xd8)) return "Invalid JPEG file";
  if (ext === "png" && bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return "Invalid PNG file";
  if (["xlsx", "docx"].includes(ext) && bytes.subarray(0, 2).toString() !== "PK") return "Invalid Office file";
  return null;
}

async function audit(input: { tenantId: string; userId: string; action: string; entityId: string; summary: string }) {
  await prisma.auditLog.create({ data: { companyId: input.tenantId, actorUserId: input.userId,
    module: "grn_storage", action: input.action, entityType: "GrnStorageFile", entityId: input.entityId,
    summary: input.summary } });
}

export async function GET(request: NextRequest) {
  const access = await getGrnStorageAccess();
  if (!access.ok) return error(access.error, access.status);
  const folderId = request.nextUrl.searchParams.get("folderId");
  if (folderId) {
    const folder = await prisma.grnStorageFolder.findFirst({ where: {
      id: folderId, type: { in: ["PI", "SSR"] }, status: "ACTIVE", ...locationWhere(access),
    }, select: { id: true } });
    if (!folder) return error("Folder not found", 404);
    const files = await prisma.grnStorageFile.findMany({ where: { folderId, status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
      select: { id: true, displayName: true, mimeType: true, extension: true, sizeBytes: true, createdAt: true },
    });
    return NextResponse.json({ files: files.map((file) => ({ ...file, sizeBytes: String(file.sizeBytes) })) },
      { headers: { "Cache-Control": "private, no-store" } });
  }
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return error("File ID required", 400);
  const file = await prisma.grnStorageFile.findFirst({ where: {
    id, status: "ACTIVE", folder: { ...locationWhere(access), status: "ACTIVE" },
  } });
  if (!file) return error("File not found", 404);
  if (!isStoredFileInFolder(file.cloudinaryUrl, storageFolder("grn-storage"))) return error("Invalid storage asset", 500);
  try {
    const upstream = await fetchStoredFile(file.cloudinaryUrl);
    if (!upstream.ok || !upstream.body) return error("File could not be retrieved", 502);
    const preview = request.nextUrl.searchParams.get("preview") === "1";
    return new Response(upstream.body, { headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.displayName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return error("File could not be retrieved", 502);
  }
}

export async function POST(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return error(access.error, access.status);
  const form = await request.formData().catch(() => null);
  const folderId = form?.get("folderId");
  const upload = form?.get("file");
  const mode = form?.get("duplicateMode");
  const replaceId = form?.get("replaceId");
  if (typeof folderId !== "string" || !(upload instanceof File)) return error("Folder and file required", 400);
  const folder = await prisma.grnStorageFolder.findFirst({ where: {
    id: folderId, type: { in: ["PI", "MANUAL", "SSR"] }, status: "ACTIVE", ...locationWhere(access),
  }, select: { id: true, companyId: true, parentId: true, scheduledDeleteAt: true } });
  if (!folder) return error("Folder not found", 404);
  if (folder.scheduledDeleteAt && folder.scheduledDeleteAt <= new Date()) return error("PI folder has expired", 409);
  const bytes = Buffer.from(await upload.arrayBuffer());
  const validation = fileError(upload, bytes);
  if (validation) return error(validation, 400);
  const existing = await prisma.grnStorageFile.findFirst({ where: {
    folderId, status: "ACTIVE",
    ...(typeof replaceId === "string" && mode === "replace" ? { id: replaceId } : { normalizedName: normalize(upload.name) }),
  } });
  if (replaceId && !existing) return error("File to replace was not found", 404);
  if (existing && mode === "replace") {
    const collision = await prisma.grnStorageFile.findFirst({ where: {
      folderId, normalizedName: normalize(upload.name), status: "ACTIVE", id: { not: existing.id },
    } });
    if (collision) return error("Another file already has this filename", 409);
  }
  if (existing && mode !== "replace" && mode !== "keep") return error("A file with this name exists. Choose replace or keep both.", 409);
  let displayName = upload.name;
  if (existing && mode === "keep") {
    const dot = upload.name.lastIndexOf(".");
    const stem = dot > 0 ? upload.name.slice(0, dot) : upload.name;
    const suffix = dot > 0 ? upload.name.slice(dot) : "";
    displayName = `${stem} (${randomUUID().slice(0, 6)})${suffix}`;
  }
  const namespace = storageFolder("grn-storage", folder.companyId, folder.parentId || "supplier", folder.id);
  let stored;
  try {
    stored = await uploadStoredFile({ folder: namespace, fileName: displayName, mimeType: upload.type, bytes });
  } catch {
    return error("Cloudinary upload failed", 502);
  }
  try {
    const metadata = { originalName: upload.name, displayName, normalizedName: normalize(displayName),
      extension: upload.name.split(".").pop()!.toLowerCase(), mimeType: upload.type,
      sizeBytes: BigInt(stored.sizeBytes), cloudinaryUrl: stored.url,
      cloudinaryPublicId: stored.publicId, cloudinaryResourceType: stored.resourceType,
      cloudinaryAssetId: stored.assetId, cloudinaryVersion: stored.version,
      cloudinaryDeliveryType: "authenticated", updatedById: access.userId };
    const file = existing && mode === "replace"
      ? await prisma.grnStorageFile.update({ where: { id: existing.id }, data: metadata })
      : await prisma.grnStorageFile.create({ data: { ...metadata, folderId, uploadedById: access.userId } });
    try { await audit({ tenantId: access.tenantId, userId: access.userId,
      action: existing && mode === "replace" ? "replace" : "upload", entityId: file.id,
      summary: `${existing && mode === "replace" ? "Replaced" : "Uploaded"} GRN Storage file` }); }
    catch (cause) { console.error("[GRN Storage] Upload audit failed", cause); }
    if (existing && mode === "replace") {
      try { await deleteStoredFile(existing.cloudinaryUrl); }
      catch (cause) {
        console.error("[GRN Storage] Old replacement asset deletion failed", cause);
        await registerGrnStorageOrphan(existing.cloudinaryUrl, "replacement_old_asset").catch((trackError) =>
          console.error("[GRN Storage] Could not track old replacement asset", trackError));
      }
    }
    return NextResponse.json({ file: { id: file.id, displayName: file.displayName } }, { status: 201 });
  } catch (cause) {
    try { await deleteStoredFile(stored.url); } catch (cleanupError) {
      console.error("[GRN Storage] Orphan asset deletion failed", cleanupError);
      await registerGrnStorageOrphan(stored.url, "metadata_save_failed").catch((trackError) =>
        console.error("[GRN Storage] Could not track orphan asset", trackError));
    }
    console.error("[GRN Storage] Metadata save failed", cause);
    return error("Could not save uploaded file", 500);
  }
}

export async function PATCH(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return error(access.error, access.status);
  const body = await request.json().catch(() => null) as { id?: string; name?: string } | null;
  if (!body?.id || !body.name || !safeName(body.name)) return error("Invalid filename", 400);
  const file = await prisma.grnStorageFile.findFirst({ where: {
    id: body.id, status: "ACTIVE", folder: { ...locationWhere(access), status: "ACTIVE" },
  } });
  if (!file) return error("File not found", 404);
  if (body.name.split(".").pop()?.toLowerCase() !== file.extension) return error("File extension cannot be changed", 400);
  const duplicate = await prisma.grnStorageFile.findFirst({ where: {
    folderId: file.folderId, id: { not: file.id }, normalizedName: normalize(body.name), status: "ACTIVE",
  } });
  if (duplicate) return error("A file with this name already exists", 409);
  await prisma.grnStorageFile.update({ where: { id: file.id }, data: {
    displayName: body.name, normalizedName: normalize(body.name), updatedById: access.userId,
  } });
  await audit({ tenantId: access.tenantId, userId: access.userId, action: "rename", entityId: file.id,
    summary: "Renamed GRN Storage file" }).catch((cause) => console.error("[GRN Storage] File audit failed", cause));
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const access = await getGrnStorageAccess(true);
  if (!access.ok) return error(access.error, access.status);
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return error("File ID required", 400);
  const file = await prisma.grnStorageFile.findFirst({ where: {
    id, status: { in: ["ACTIVE", "DELETE_FAILED"] }, folder: { ...locationWhere(access), status: "ACTIVE" },
  } });
  if (!file) return error("File not found", 404);
  await prisma.grnStorageFile.update({ where: { id: file.id }, data: { status: "PENDING_DELETION" } });
  try {
    await deleteStoredFile(file.cloudinaryUrl);
    await prisma.grnStorageFile.delete({ where: { id: file.id } });
    await audit({ tenantId: access.tenantId, userId: access.userId, action: "delete", entityId: file.id,
      summary: "Deleted GRN Storage file" }).catch((cause) => console.error("[GRN Storage] File audit failed", cause));
    return NextResponse.json({ ok: true });
  } catch (cause) {
    console.error("[GRN Storage] File deletion failed", cause);
    await prisma.grnStorageFile.update({ where: { id: file.id }, data: { status: "DELETE_FAILED" } });
    return error("File deletion failed; it can be retried", 502);
  }
}
