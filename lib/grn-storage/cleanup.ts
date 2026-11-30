import { deleteStoredFile, isStoredFileInFolder, storageFolder } from "@/lib/file-storage";
import { prisma } from "@/lib/prisma";

type Batch = { companyId: string; scheduledDeleteAt: Date; folderIds: string[]; fileCount: number; bytes: bigint };

export async function grnStorageCleanupDryRun(now = new Date()): Promise<Batch[]> {
  const folders = await prisma.grnStorageFolder.findMany({ where: {
    type: "PI", scheduledDeleteAt: { lte: now }, status: { in: ["ACTIVE", "PENDING_DELETION", "DELETE_FAILED"] },
  }, select: { id: true, companyId: true, scheduledDeleteAt: true,
    files: { select: { sizeBytes: true } } }, orderBy: { scheduledDeleteAt: "asc" } });
  const batches = new Map<string, Batch>();
  for (const folder of folders) {
    if (!folder.scheduledDeleteAt) continue;
    const batchKey = `${folder.companyId}:${folder.scheduledDeleteAt.toISOString()}`;
    let batch = batches.get(batchKey);
    if (!batch) {
      batch = { companyId: folder.companyId, scheduledDeleteAt: folder.scheduledDeleteAt,
        folderIds: [], fileCount: 0, bytes: BigInt(0) };
      batches.set(batchKey, batch);
    }
    batch.folderIds.push(folder.id);
    batch.fileCount += folder.files.length;
    batch.bytes += folder.files.reduce((sum, file) => sum + file.sizeBytes, BigInt(0));
  }
  return [...batches.values()];
}

export async function runGrnStorageCleanup(now = new Date()) {
  await prisma.grnStorageDeletedPi.deleteMany({ where: { expiresAt: { lte: now } } });
  const batches = await grnStorageCleanupDryRun(now);
  const results: Array<{ companyId: string; scheduledDeleteAt: string; foldersDeleted: number;
    filesDeleted: number; failures: number }> = [];
  for (const batch of batches) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" }).formatToParts(batch.scheduledDeleteAt);
    const year = Number(parts.find((part) => part.type === "year")?.value);
    const month = Number(parts.find((part) => part.type === "month")?.value);
    const retentionMonth = new Date(Date.UTC(year, month - 4, 1));
    await prisma.grnStorageCleanupRun.upsert({
      where: { companyId_retentionMonth: { companyId: batch.companyId, retentionMonth } },
      create: { companyId: batch.companyId, retentionMonth, scheduledDeleteAt: batch.scheduledDeleteAt },
      update: {},
    });
    // Only one instance may claim this company/month. Stale claims are recoverable.
    const claim = await prisma.grnStorageCleanupRun.updateMany({ where: {
      companyId: batch.companyId, retentionMonth,
      OR: [{ status: { in: ["PENDING", "FAILED", "PARTIALLY_COMPLETED"] } },
        { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - 30 * 60_000) } }],
    }, data: { status: "RUNNING", startedAt: now, retryCount: { increment: 1 } } });
    if (claim.count === 0) continue;
    let foldersDeleted = 0;
    let filesDeleted = 0;
    let failures = 0;
    let bytesRemoved = BigInt(0);
    const errors: string[] = [];
    // Bound a serverless run. Remaining folders are picked up by the next invocation.
    for (const folderId of batch.folderIds.slice(0, 20)) {
      const folder = await prisma.grnStorageFolder.findFirst({ where: {
        id: folderId, companyId: batch.companyId, type: "PI", scheduledDeleteAt: { lte: now },
      }, include: { files: true } });
      if (!folder) continue;
      await prisma.grnStorageFolder.update({ where: { id: folder.id }, data: { status: "PENDING_DELETION" } });
      for (const file of folder.files) {
        if (!isStoredFileInFolder(file.cloudinaryUrl, storageFolder("grn-storage"))) {
          failures++; errors.push(`Asset outside GRN namespace: ${file.id}`); continue;
        }
        try {
          await deleteStoredFile(file.cloudinaryUrl);
          await prisma.grnStorageFile.delete({ where: { id: file.id } });
          filesDeleted++; bytesRemoved += file.sizeBytes;
        } catch (cause) {
          failures++;
          errors.push(`File ${file.id}: ${cause instanceof Error ? cause.message : String(cause)}`);
          await prisma.grnStorageFile.update({ where: { id: file.id }, data: { status: "DELETE_FAILED" } });
        }
      }
      if (await prisma.grnStorageFile.count({ where: { folderId: folder.id } })) {
        await prisma.grnStorageFolder.update({ where: { id: folder.id }, data: { status: "DELETE_FAILED" } });
        continue;
      }
      await prisma.grnStorageFolder.delete({ where: { id: folder.id } });
      foldersDeleted++;
    }
    const remaining = await prisma.grnStorageFolder.count({ where: {
      companyId: batch.companyId, type: "PI", scheduledDeleteAt: batch.scheduledDeleteAt,
    } });
    const status = remaining === 0 ? "COMPLETED" : failures > 0 ? "PARTIALLY_COMPLETED" : "PENDING";
    await prisma.grnStorageCleanupRun.update({
      where: { companyId_retentionMonth: { companyId: batch.companyId, retentionMonth } },
      data: { status, completedAt: remaining === 0 ? new Date() : null,
        foldersDeleted: { increment: foldersDeleted }, filesDeleted: { increment: filesDeleted },
        bytesRemoved: { increment: bytesRemoved }, failedDeletions: failures,
        errorSummary: errors.join("\n").slice(0, 5000) || null },
    });
    try {
      const location = await prisma.companyLocation.findUniqueOrThrow({
        where: { id: batch.companyId }, select: { companyId: true },
      });
      const run = await prisma.grnStorageCleanupRun.findUniqueOrThrow({
        where: { companyId_retentionMonth: { companyId: batch.companyId, retentionMonth } }, select: { id: true },
      });
      await prisma.auditLog.create({ data: { companyId: location.companyId, module: "grn_storage",
        action: "retention_cleanup", entityType: "GrnStorageCleanupRun", entityId: run.id,
        summary: `GRN Storage retention cleanup: ${status}` } });
    } catch (cause) { console.error("[GRN Storage] Cleanup audit failed", cause); }
    results.push({ companyId: batch.companyId, scheduledDeleteAt: batch.scheduledDeleteAt.toISOString(),
      foldersDeleted, filesDeleted, failures });
  }
  return results;
}
