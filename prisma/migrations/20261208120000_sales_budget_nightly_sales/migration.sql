-- Sales Budget: nightly sales figures + stored sales history CSVs (frozen with each saved budget).
-- New tables only, plus one nullable column on "SalesBudgetSnapshot". No existing data changes.

-- CreateTable
CREATE TABLE "SalesBudgetSalesBucket" (
    "id" BIGSERIAL NOT NULL,
    "companyId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "pos" BOOLEAN NOT NULL,
    "warehouse" TEXT,
    "merchantId" TEXT,
    "merCode" TEXT,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "SalesBudgetSalesBucket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesBudgetSalesSync" (
    "companyId" TEXT NOT NULL,
    "runId" TEXT,
    "endMonth" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "historyFileId" TEXT,
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesBudgetSalesSync_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "SalesBudgetHistoryFile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "endMonth" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "partCount" INTEGER NOT NULL DEFAULT 0,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesBudgetHistoryFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesBudgetHistoryFilePart" (
    "fileId" TEXT NOT NULL,
    "part" INTEGER NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "SalesBudgetHistoryFilePart_pkey" PRIMARY KEY ("fileId","part")
);

-- AlterTable
ALTER TABLE "SalesBudgetSnapshot" ADD COLUMN "historyFileId" TEXT;

-- CreateIndex
CREATE INDEX "SalesBudgetSalesBucket_companyId_runId_idx" ON "SalesBudgetSalesBucket"("companyId", "runId");

-- CreateIndex
CREATE INDEX "SalesBudgetHistoryFile_companyId_endMonth_idx" ON "SalesBudgetHistoryFile"("companyId", "endMonth");

-- AddForeignKey
ALTER TABLE "SalesBudgetSalesBucket" ADD CONSTRAINT "SalesBudgetSalesBucket_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesBudgetSalesSync" ADD CONSTRAINT "SalesBudgetSalesSync_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesBudgetHistoryFile" ADD CONSTRAINT "SalesBudgetHistoryFile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesBudgetHistoryFilePart" ADD CONSTRAINT "SalesBudgetHistoryFilePart_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "SalesBudgetHistoryFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesBudgetSnapshot" ADD CONSTRAINT "SalesBudgetSnapshot_historyFileId_fkey" FOREIGN KEY ("historyFileId") REFERENCES "SalesBudgetHistoryFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
