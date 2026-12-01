ALTER TABLE "grn_storage_folders" ADD COLUMN "erpStockReturnId" TEXT;
CREATE UNIQUE INDEX "grn_storage_folders_sourceErp_erpStockReturnId_key"
  ON "grn_storage_folders"("sourceErp", "erpStockReturnId");
CREATE UNIQUE INDEX "grn_storage_intercompany_sections_key"
  ON "grn_storage_folders"("parentId", "type")
  WHERE "type" IN ('INVOICES', 'CREDIT_NOTES') AND "status" = 'ACTIVE';
