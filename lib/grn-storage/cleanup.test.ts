import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  folders: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), count: vi.fn(), delete: vi.fn() },
  files: { delete: vi.fn(), update: vi.fn(), count: vi.fn() },
  runs: { upsert: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
  locations: { findUniqueOrThrow: vi.fn() },
  audit: { create: vi.fn() },
  deleted: { deleteMany: vi.fn() },
}));
const assets = vi.hoisted(() => ({ destroy: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  grnStorageFolder: database.folders, grnStorageFile: database.files,
  grnStorageCleanupRun: database.runs, companyLocation: database.locations,
  auditLog: database.audit,
  grnStorageDeletedPi: database.deleted,
} }));
vi.mock("@/lib/file-storage", () => ({ deleteStoredFile: assets.destroy,
  isStoredFileInFolder: () => true, storageFolder: () => "cosmo-os/storage/grn-storage" }));

import { grnStorageCleanupDryRun, runGrnStorageCleanup } from "./cleanup";

const deletion = new Date("2026-03-31T18:30:00.000Z");
const file = { id: "file-1", cloudinaryUrl: "cloudinary-url", sizeBytes: BigInt(100) };
const folder = { id: "pi-1", companyId: "location-1", scheduledDeleteAt: deletion, files: [file] };

describe("GRN Storage cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.folders.findMany.mockResolvedValue([folder]);
    database.folders.findFirst.mockResolvedValue(folder);
    database.folders.update.mockResolvedValue(folder);
    database.folders.count.mockResolvedValue(1);
    database.runs.upsert.mockResolvedValue({});
    database.runs.updateMany.mockResolvedValue({ count: 1 });
    database.runs.update.mockResolvedValue({});
    database.runs.findUniqueOrThrow.mockResolvedValue({ id: "run-1" });
    database.locations.findUniqueOrThrow.mockResolvedValue({ companyId: "tenant-1" });
    database.audit.create.mockResolvedValue({});
    database.files.update.mockResolvedValue({});
    database.files.count.mockResolvedValue(1);
    database.deleted.deleteMany.mockResolvedValue({ count: 0 });
  });

  it("reports eligible folders and bytes without deleting assets", async () => {
    const batches = await grnStorageCleanupDryRun(new Date("2026-04-01T00:00:00Z"));
    expect(batches).toMatchObject([{ companyId: "location-1", folderIds: ["pi-1"], fileCount: 1, bytes: BigInt(100) }]);
    expect(assets.destroy).not.toHaveBeenCalled();
    expect(database.folders.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ type: "PI" }) }));
  });

  it("retains Neon file and folder records when Cloudinary deletion fails", async () => {
    assets.destroy.mockRejectedValue(new Error("Cloudinary unavailable"));
    const result = await runGrnStorageCleanup(new Date("2026-04-01T00:00:00Z"));
    expect(result).toMatchObject([{ failures: 1, foldersDeleted: 0, filesDeleted: 0 }]);
    expect(database.files.delete).not.toHaveBeenCalled();
    expect(database.folders.delete).not.toHaveBeenCalled();
    expect(database.runs.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PARTIALLY_COMPLETED" }),
    }));
  });
});
