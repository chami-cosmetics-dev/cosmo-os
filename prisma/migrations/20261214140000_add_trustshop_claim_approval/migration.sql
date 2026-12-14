ALTER TABLE "TrustShopReviewClaim"
  ADD COLUMN "claimReason" TEXT,
  ADD COLUMN "cosmoCustomerName" TEXT,
  ADD COLUMN "decidedByUserId" TEXT,
  ADD COLUMN "decidedAt" TIMESTAMP(3),
  ADD COLUMN "decisionReason" TEXT;

-- Keep rejected requests for audit while releasing their item/product/review reservation.
DROP INDEX "TrustShopReviewClaim_storeLocationId_reviewId_key";
DROP INDEX "TrustShopReviewClaim_lineItemId_key";
DROP INDEX "TrustShopReviewClaim_manualProductKey_key";
CREATE UNIQUE INDEX "TrustShopReviewClaim_active_store_review_key" ON "TrustShopReviewClaim" ("storeLocationId", "reviewId") WHERE "status" <> 'rejected';
CREATE UNIQUE INDEX "TrustShopReviewClaim_active_line_item_key" ON "TrustShopReviewClaim" ("lineItemId") WHERE "status" <> 'rejected';
CREATE UNIQUE INDEX "TrustShopReviewClaim_active_manual_product_key" ON "TrustShopReviewClaim" ("manualProductKey") WHERE "status" <> 'rejected';
CREATE INDEX "TrustShopReviewClaim_companyId_status_createdAt_idx" ON "TrustShopReviewClaim" ("companyId", "status", "createdAt");
