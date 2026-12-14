CREATE TABLE "TrustShopReviewClaim" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "storeLocationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "lineItemId" TEXT,
  "manualProductKey" TEXT,
  "sku" TEXT,
  "productId" TEXT NOT NULL,
  "reviewId" TEXT,
  "merchantUserId" TEXT NOT NULL,
  "assignedMerchantUserId" TEXT,
  "orderReference" TEXT,
  "productTitle" TEXT NOT NULL,
  "variantTitle" TEXT,
  "action" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reviewTitle" TEXT NOT NULL,
  "reviewContent" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "reviewerName" TEXT NOT NULL,
  "reviewerEmail" TEXT,
  "reviewerEmailHash" TEXT,
  "customerDisplayName" TEXT,
  "reviewCreatedAt" TIMESTAMP(3),
  "providerStatus" TEXT,
  "buyerVerified" BOOLEAN,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TrustShopReviewClaim_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TrustShopReviewClaim_storeLocationId_reviewId_key" ON "TrustShopReviewClaim"("storeLocationId", "reviewId");
CREATE UNIQUE INDEX "TrustShopReviewClaim_lineItemId_key" ON "TrustShopReviewClaim"("lineItemId");
CREATE UNIQUE INDEX "TrustShopReviewClaim_manualProductKey_key" ON "TrustShopReviewClaim"("manualProductKey");
CREATE INDEX "TrustShopReviewClaim_companyId_orderId_idx" ON "TrustShopReviewClaim"("companyId", "orderId");
CREATE INDEX "TrustShopReviewClaim_companyId_merchantUserId_completedAt_idx" ON "TrustShopReviewClaim"("companyId", "merchantUserId", "completedAt");
CREATE INDEX "TrustShopReviewClaim_storeLocationId_productId_idx" ON "TrustShopReviewClaim"("storeLocationId", "productId");

