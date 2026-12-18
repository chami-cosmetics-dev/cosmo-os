CREATE TABLE "CustomerReportConfig" (
  "companyId" TEXT NOT NULL PRIMARY KEY,
  "merchants" TEXT[] NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerReportConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
