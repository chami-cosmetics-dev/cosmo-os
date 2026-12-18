CREATE TABLE "GrnStorageItemRemark" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "folderId" TEXT NOT NULL REFERENCES "grn_storage_folders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "itemKey" TEXT NOT NULL,
  "remark" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "GrnStorageItemRemark_folderId_itemKey_key" ON "GrnStorageItemRemark"("folderId", "itemKey");
