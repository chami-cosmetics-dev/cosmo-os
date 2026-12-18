CREATE TABLE "MerchantReviewReportRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "storeLocationId" TEXT NOT NULL,
  "fromDate" TEXT NOT NULL,
  "toDate" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "scheduledDate" TEXT NOT NULL,
  "sendAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "report" JSONB NOT NULL,
  "productIds" JSONB NOT NULL,
  "productCounts" JSONB NOT NULL DEFAULT '{}',
  "checkedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "retryAt" TIMESTAMP(3),
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "sendStatus" TEXT NOT NULL DEFAULT 'pending',
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "MerchantReviewReportRun_companyId_fromDate_toDate_key" ON "MerchantReviewReportRun"("companyId", "fromDate", "toDate");
CREATE INDEX "MerchantReviewReportRun_status_retryAt_leaseUntil_idx" ON "MerchantReviewReportRun"("status", "retryAt", "leaseUntil");
CREATE INDEX "MerchantReviewReportRun_sendStatus_sendAt_idx" ON "MerchantReviewReportRun"("sendStatus", "sendAt");
