import { deleteStoredFile, isStoredFileInFolder, storageFolder } from "@/lib/file-storage";
import { prisma } from "@/lib/prisma";

export async function registerGrnStorageOrphan(url: string, reason: string) {
  if (!isStoredFileInFolder(url, storageFolder("grn-storage"))) throw new Error("Asset outside GRN Storage namespace");
  await prisma.grnStorageOrphanAsset.upsert({ where: { cloudinaryUrl: url },
    create: { cloudinaryUrl: url, reason }, update: { reason } });
}

export async function cleanupGrnStorageOrphans() {
  const assets = await prisma.grnStorageOrphanAsset.findMany({ orderBy: { createdAt: "asc" }, take: 100 });
  let removed = 0;
  for (const asset of assets) {
    try {
      if (!isStoredFileInFolder(asset.cloudinaryUrl, storageFolder("grn-storage"))) throw new Error("Asset outside GRN Storage namespace");
      await deleteStoredFile(asset.cloudinaryUrl);
      await prisma.grnStorageOrphanAsset.delete({ where: { id: asset.id } });
      removed++;
    } catch (cause) {
      await prisma.grnStorageOrphanAsset.update({ where: { id: asset.id }, data: {
        attemptCount: { increment: 1 }, lastError: (cause instanceof Error ? cause.message : String(cause)).slice(0, 1000),
      } });
    }
  }
  return { examined: assets.length, removed };
}
