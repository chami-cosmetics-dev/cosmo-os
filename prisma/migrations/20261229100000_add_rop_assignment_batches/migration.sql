-- CreateTable
CREATE TABLE "RopAssignmentDefaults" (
    "id" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "choices" JSONB NOT NULL,
    "percentages" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "RopAssignmentDefaults_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RopAssignmentBatch" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "monthFrom" TEXT NOT NULL,
    "monthTo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "creatorName" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approverName" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "snapshot" BYTEA NOT NULL,
    "review" BYTEA NOT NULL,
    "summary" JSONB NOT NULL,

    CONSTRAINT "RopAssignmentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RopAssignmentRevision" (
    "batchId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "review" BYTEA NOT NULL,

    CONSTRAINT "RopAssignmentRevision_pkey" PRIMARY KEY ("batchId","revision")
);

-- CreateTable
CREATE TABLE "RopAssignmentQuantity" (
    "batchId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "warehouse" TEXT NOT NULL,
    "generated" INTEGER NOT NULL,
    "approved" INTEGER NOT NULL,

    CONSTRAINT "RopAssignmentQuantity_pkey" PRIMARY KEY ("batchId","sku","warehouseId")
);

-- CreateIndex
CREATE INDEX "RopAssignmentBatch_createdAt_id_idx" ON "RopAssignmentBatch"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RopAssignmentBatch_requestId_key" ON "RopAssignmentBatch"("requestId");

-- CreateIndex
CREATE INDEX "RopAssignmentQuantity_sku_instanceId_warehouse_idx" ON "RopAssignmentQuantity"("sku", "instanceId", "warehouse");

-- AddForeignKey
ALTER TABLE "RopAssignmentRevision" ADD CONSTRAINT "RopAssignmentRevision_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "RopAssignmentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RopAssignmentQuantity" ADD CONSTRAINT "RopAssignmentQuantity_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "RopAssignmentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
