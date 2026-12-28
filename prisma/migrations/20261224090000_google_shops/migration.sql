-- CreateEnum
CREATE TYPE "GoogleShopConnectionStatus" AS ENUM ('RECONNECT_REQUIRED', 'CONNECTED');

-- CreateTable
CREATE TABLE "GoogleShopConnection" (
    "id" TEXT NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "googleAccountId" TEXT,
    "status" "GoogleShopConnectionStatus" NOT NULL DEFAULT 'RECONNECT_REQUIRED',
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiryAt" TIMESTAMP(3),
    "oauthClientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleShopConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleShopLocation" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "address" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "ctaUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleShopLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleShopScan" (
    "id" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "center" JSONB NOT NULL,
    "gridSize" INTEGER NOT NULL,
    "spacingKm" DOUBLE PRECISION NOT NULL,
    "gridPoints" JSONB NOT NULL,
    "competitors" JSONB NOT NULL,
    "avgRank" DOUBLE PRECISION,
    "top3Pct" DOUBLE PRECISION,
    "totalPoints" INTEGER NOT NULL,
    "rankOnly" BOOLEAN NOT NULL DEFAULT false,
    "scanMode" TEXT NOT NULL DEFAULT 'pro_full',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleShopScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleShopBudget" (
    "month" TEXT NOT NULL,
    "textSearchCalls" INTEGER NOT NULL DEFAULT 0,
    "textSearchEssentialsCalls" INTEGER NOT NULL DEFAULT 0,
    "nearbySearchCalls" INTEGER NOT NULL DEFAULT 0,
    "geminiSearchGroundingPrompts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GoogleShopBudget_pkey" PRIMARY KEY ("month")
);

-- CreateTable
CREATE TABLE "GoogleShopSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleShopSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "GoogleShopReviewReport" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "monthLabel" TEXT NOT NULL,
    "locations" JSONB NOT NULL,
    "manualValues" JSONB NOT NULL,
    "computedValues" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleShopReviewReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleShopImage" (
    "id" TEXT NOT NULL,
    "cloudinaryPublicId" TEXT NOT NULL,
    "publicUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleShopImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GoogleShopConnection_googleEmail_key" ON "GoogleShopConnection"("googleEmail");

-- CreateIndex
CREATE INDEX "GoogleShopLocation_isEnabled_displayName_idx" ON "GoogleShopLocation"("isEnabled", "displayName");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleShopLocation_connectionId_locationName_key" ON "GoogleShopLocation"("connectionId", "locationName");

-- CreateIndex
CREATE INDEX "GoogleShopScan_createdAt_idx" ON "GoogleShopScan"("createdAt");

-- CreateIndex
CREATE INDEX "GoogleShopReviewReport_createdAt_idx" ON "GoogleShopReviewReport"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleShopImage_cloudinaryPublicId_key" ON "GoogleShopImage"("cloudinaryPublicId");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleShopImage_publicUrl_key" ON "GoogleShopImage"("publicUrl");

-- CreateIndex
CREATE INDEX "GoogleShopImage_createdAt_idx" ON "GoogleShopImage"("createdAt");

-- AddForeignKey
ALTER TABLE "GoogleShopLocation" ADD CONSTRAINT "GoogleShopLocation_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "GoogleShopConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
