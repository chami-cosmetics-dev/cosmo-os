-- CreateTable
CREATE TABLE "PriceUpdateRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "outletIds" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "revisionOfId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "emailStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "emailError" TEXT,
    "busyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceUpdateRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdateItem" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,

    CONSTRAINT "PriceUpdateItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdatePrice" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "priceList" TEXT NOT NULL,
    "oldRate" DECIMAL(12,2),
    "rate" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "PriceUpdatePrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdateTask" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "outletName" TEXT NOT NULL,
    "companyLocationId" TEXT NOT NULL,
    "priceList" TEXT NOT NULL,
    "stockAtSubmission" DECIMAL(14,3) NOT NULL,
    "currentStock" DECIMAL(14,3),
    "stockCheckedAt" TIMESTAMP(3),
    "stockError" TEXT,
    "warehouses" JSONB NOT NULL,
    "requiredQuantity" INTEGER NOT NULL,
    "completedQuantity" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "note" TEXT,

    CONSTRAINT "PriceUpdateTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdateDispatch" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "batchId" TEXT,
    "batchName" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "printedAt" TIMESTAMP(3),
    "printedById" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,

    CONSTRAINT "PriceUpdateDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdateActivity" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceUpdateActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceUpdateLock" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "priceList" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,

    CONSTRAINT "PriceUpdateLock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PriceUpdateRequest_companyId_status_createdAt_idx" ON "PriceUpdateRequest"("companyId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PriceUpdateItem_requestId_sku_key" ON "PriceUpdateItem"("requestId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "PriceUpdatePrice_itemId_slot_priceList_key" ON "PriceUpdatePrice"("itemId", "slot", "priceList");

-- CreateIndex
CREATE INDEX "PriceUpdateTask_outletId_status_idx" ON "PriceUpdateTask"("outletId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PriceUpdateTask_itemId_outletId_key" ON "PriceUpdateTask"("itemId", "outletId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceUpdateDispatch_batchId_key" ON "PriceUpdateDispatch"("batchId");

-- CreateIndex
CREATE INDEX "PriceUpdateActivity_requestId_createdAt_idx" ON "PriceUpdateActivity"("requestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PriceUpdateLock_companyId_sku_slot_priceList_key" ON "PriceUpdateLock"("companyId", "sku", "slot", "priceList");

-- AddForeignKey
ALTER TABLE "PriceUpdateItem" ADD CONSTRAINT "PriceUpdateItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PriceUpdateRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdatePrice" ADD CONSTRAINT "PriceUpdatePrice_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PriceUpdateItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdateTask" ADD CONSTRAINT "PriceUpdateTask_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PriceUpdateItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdateDispatch" ADD CONSTRAINT "PriceUpdateDispatch_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "PriceUpdateTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdateDispatch" ADD CONSTRAINT "PriceUpdateDispatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "StickerBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdateActivity" ADD CONSTRAINT "PriceUpdateActivity_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PriceUpdateRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceUpdateLock" ADD CONSTRAINT "PriceUpdateLock_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PriceUpdateRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
