-- Discontinued Items Phase A: cycles + history fields. ADDITIVE ONLY: no row is changed or removed.
-- Existing lines become cycle 1, the latest cycle of their SKU; every new field stays empty (NULL).

-- AlterTable: new columns (defaults fill cycle 1 / latest for existing lines; the rest NULL)
ALTER TABLE "DiscontinuedItem" ADD COLUMN     "cycleNumber" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "isLatestCycle" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "stockoutDate" TIMESTAMP(3),
ADD COLUMN     "holdUntil" TIMESTAMP(3),
ADD COLUMN     "onHold" BOOLEAN,
ADD COLUMN     "stockArrivedDate" TIMESTAMP(3),
ADD COLUMN     "stockArrivedQty" DECIMAL(14,3),
ADD COLUMN     "ropBefore" DECIMAL(14,3),
ADD COLUMN     "ropAfter" DECIMAL(14,3),
ADD COLUMN     "closedReason" TEXT,
ADD COLUMN     "erp1EnabledAgainDate" TIMESTAMP(3),
ADD COLUMN     "erp2EnabledAgainDate" TIMESTAMP(3);

-- CreateIndex: a line is SKU + cycle (created before the old SKU-only rule is dropped)
CREATE UNIQUE INDEX "DiscontinuedItem_sku_cycleNumber_key" ON "DiscontinuedItem"("sku", "cycleNumber");

-- CreateIndex: screens / jobs read only the latest cycle
CREATE INDEX "DiscontinuedItem_isLatestCycle_stage_idx" ON "DiscontinuedItem"("isLatestCycle", "stage");

-- DropIndex: one line per SKU no longer applies (several cycles per SKU)
DROP INDEX "DiscontinuedItem_sku_key";
