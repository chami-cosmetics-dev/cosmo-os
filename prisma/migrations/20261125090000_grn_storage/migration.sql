CREATE TABLE "grn_storage_folders" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "parentId" TEXT,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "supplierKey" TEXT,
  "supplierErp1Id" TEXT,
  "supplierErp2Id" TEXT,
  "sourceErp" TEXT,
  "erpInvoiceId" TEXT,
  "invoiceCreatedAt" TIMESTAMP(3),
  "invoicePostingDate" TIMESTAMP(3),
  "scheduledDeleteAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "grn_storage_folders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "grn_storage_folders_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "grn_storage_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grn_storage_company_unique" ON "grn_storage_folders"("companyId") WHERE "type" = 'COMPANY';
CREATE UNIQUE INDEX "grn_storage_supplier_unique" ON "grn_storage_folders"("companyId", "supplierKey") WHERE "type" = 'SUPPLIER';
CREATE UNIQUE INDEX "grn_storage_manual_name_unique" ON "grn_storage_folders"("parentId", "normalizedName") WHERE "type" = 'MANUAL' AND "status" = 'ACTIVE';
CREATE UNIQUE INDEX "grn_storage_folders_sourceErp_erpInvoiceId_key" ON "grn_storage_folders"("sourceErp", "erpInvoiceId");
CREATE INDEX "grn_storage_folders_companyId_type_status_idx" ON "grn_storage_folders"("companyId", "type", "status");
CREATE INDEX "grn_storage_folders_parentId_type_status_idx" ON "grn_storage_folders"("parentId", "type", "status");
CREATE INDEX "grn_storage_folders_companyId_supplierKey_idx" ON "grn_storage_folders"("companyId", "supplierKey");
CREATE INDEX "grn_storage_folders_erpInvoiceId_idx" ON "grn_storage_folders"("erpInvoiceId");
CREATE INDEX "grn_storage_folders_invoiceCreatedAt_idx" ON "grn_storage_folders"("invoiceCreatedAt");
CREATE INDEX "grn_storage_folders_scheduledDeleteAt_status_idx" ON "grn_storage_folders"("scheduledDeleteAt", "status");

CREATE TABLE "grn_storage_files" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "folderId" TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "extension" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" BIGINT NOT NULL,
  "cloudinaryUrl" TEXT NOT NULL,
  "cloudinaryPublicId" TEXT NOT NULL,
  "cloudinaryAssetId" TEXT,
  "cloudinaryResourceType" TEXT NOT NULL,
  "cloudinaryDeliveryType" TEXT NOT NULL DEFAULT 'authenticated',
  "cloudinaryVersion" TEXT,
  "uploadedById" TEXT NOT NULL,
  "updatedById" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "grn_storage_files_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "grn_storage_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grn_storage_files_cloudinaryPublicId_key" ON "grn_storage_files"("cloudinaryPublicId");
CREATE UNIQUE INDEX "grn_storage_files_cloudinaryAssetId_key" ON "grn_storage_files"("cloudinaryAssetId");
CREATE INDEX "grn_storage_files_folderId_status_idx" ON "grn_storage_files"("folderId", "status");
CREATE INDEX "grn_storage_files_folderId_normalizedName_idx" ON "grn_storage_files"("folderId", "normalizedName");
CREATE UNIQUE INDEX "grn_storage_file_active_name_unique" ON "grn_storage_files"("folderId", "normalizedName") WHERE "status" = 'ACTIVE';

CREATE TABLE "grn_storage_cleanup_runs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "retentionMonth" TIMESTAMP(3) NOT NULL,
  "scheduledDeleteAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "foldersDeleted" INTEGER NOT NULL DEFAULT 0,
  "filesDeleted" INTEGER NOT NULL DEFAULT 0,
  "bytesRemoved" BIGINT NOT NULL DEFAULT 0,
  "failedDeletions" INTEGER NOT NULL DEFAULT 0,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "errorSummary" TEXT,
  CONSTRAINT "grn_storage_cleanup_runs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grn_storage_cleanup_runs_companyId_retentionMonth_key" ON "grn_storage_cleanup_runs"("companyId", "retentionMonth");
CREATE INDEX "grn_storage_cleanup_runs_scheduledDeleteAt_status_idx" ON "grn_storage_cleanup_runs"("scheduledDeleteAt", "status");

CREATE TABLE "grn_storage_orphan_assets" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "cloudinaryUrl" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "grn_storage_orphan_assets_cloudinaryUrl_key" ON "grn_storage_orphan_assets"("cloudinaryUrl");

CREATE TABLE "grn_storage_deleted_pis" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sourceErp" TEXT NOT NULL,
  "erpInvoiceId" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "grn_storage_deleted_pis_sourceErp_erpInvoiceId_key" ON "grn_storage_deleted_pis"("sourceErp", "erpInvoiceId");
CREATE INDEX "grn_storage_deleted_pis_expiresAt_idx" ON "grn_storage_deleted_pis"("expiresAt");
