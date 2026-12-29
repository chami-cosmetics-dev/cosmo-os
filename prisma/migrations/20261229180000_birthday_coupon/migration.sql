-- CreateTable
CREATE TABLE "BirthdayCoupon" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "merchantId" TEXT,
    "merchantCode" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "phoneTail" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "shopifyStoreHandle" TEXT NOT NULL,
    "shopifyDiscountId" TEXT NOT NULL,
    "shopifyRemovedAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BirthdayCoupon_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BirthdayCoupon_shopifyRemovedAt_expiresAt_idx" ON "BirthdayCoupon"("shopifyRemovedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "BirthdayCoupon_merchantId_idx" ON "BirthdayCoupon"("merchantId");

-- CreateIndex
CREATE UNIQUE INDEX "BirthdayCoupon_companyId_code_key" ON "BirthdayCoupon"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "BirthdayCoupon_companyId_phoneTail_year_key" ON "BirthdayCoupon"("companyId", "phoneTail", "year");

-- AddForeignKey
ALTER TABLE "BirthdayCoupon" ADD CONSTRAINT "BirthdayCoupon_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BirthdayCoupon" ADD CONSTRAINT "BirthdayCoupon_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
