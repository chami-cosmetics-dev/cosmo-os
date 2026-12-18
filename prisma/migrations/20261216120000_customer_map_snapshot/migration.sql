-- Customer Map snapshot. Two new tables only; no existing table or row is changed.
CREATE TABLE "CustomerMapSale" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "customerKey" TEXT,
    "channel" TEXT NOT NULL,
    "district" TEXT,
    "city" TEXT,
    "shopKey" TEXT,
    "unmatchedLabel" TEXT,
    "saleDate" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerMapSale_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CustomerMapSyncState" (
    "companyId" TEXT NOT NULL,
    "ordersUpdatedAt" TIMESTAMP(3),
    "ordersAfterId" TEXT,
    "returnsUpdatedAt" TIMESTAMP(3),
    "returnsAfterId" TEXT,
    "adaptUpdatedAt" TIMESTAMP(3),
    "adaptAfterId" TEXT,
    "fullBuildStartedAt" TIMESTAMP(3),
    "lastFullBuildAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerMapSyncState_pkey" PRIMARY KEY ("companyId")
);

CREATE UNIQUE INDEX "CustomerMapSale_companyId_source_sourceId_key" ON "CustomerMapSale"("companyId", "source", "sourceId");
CREATE INDEX "CustomerMapSale_companyId_saleDate_idx" ON "CustomerMapSale"("companyId", "saleDate");
CREATE INDEX "CustomerMapSale_companyId_syncedAt_idx" ON "CustomerMapSale"("companyId", "syncedAt");
