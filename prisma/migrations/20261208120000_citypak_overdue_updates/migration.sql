CREATE TABLE "CitypakOverdueUpdate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "waybillNo" TEXT NOT NULL,
    "invoiceLabel" TEXT NOT NULL,
    "customerName" TEXT,
    "merchantUserId" TEXT,
    "type" TEXT NOT NULL,
    "newPhone" TEXT,
    "newAddress" TEXT,
    "remarks" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CitypakOverdueUpdate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CitypakOverdueUpdate_companyId_waybillNo_key" ON "CitypakOverdueUpdate"("companyId", "waybillNo");
CREATE INDEX "CitypakOverdueUpdate_companyId_createdAt_idx" ON "CitypakOverdueUpdate"("companyId", "createdAt" DESC);
CREATE INDEX "CitypakOverdueUpdate_sentAt_idx" ON "CitypakOverdueUpdate"("sentAt");

ALTER TABLE "CitypakOverdueUpdate" ADD CONSTRAINT "CitypakOverdueUpdate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CitypakOverdueUpdate" ADD CONSTRAINT "CitypakOverdueUpdate_merchantUserId_fkey" FOREIGN KEY ("merchantUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
