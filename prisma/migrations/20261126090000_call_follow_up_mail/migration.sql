-- CreateTable
CREATE TABLE "CallFollowUpMailConfig" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "sendingDate" TEXT,
    "purchaseMonth" TEXT,
    "merchantEmails" JSONB NOT NULL DEFAULT '{}',
    "ccOnline" TEXT NOT NULL DEFAULT '',
    "ccShop" TEXT NOT NULL DEFAULT '',
    "fixedEmail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallFollowUpMailConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallFollowUpMailSendLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sendingDate" TEXT NOT NULL,
    "purchaseMonth" TEXT NOT NULL,
    "merchantKey" TEXT NOT NULL,
    "merchantLabel" TEXT NOT NULL,
    "merchantGroup" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'cron',
    "toEmail" TEXT,
    "ccEmails" JSONB NOT NULL DEFAULT '[]',
    "subject" TEXT,
    "summaryJson" JSONB,
    "errorSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallFollowUpMailSendLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallFollowUpMailConfig_companyId_key" ON "CallFollowUpMailConfig"("companyId");

-- CreateIndex
CREATE INDEX "CallFollowUpMailSendLog_companyId_createdAt_idx" ON "CallFollowUpMailSendLog"("companyId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "CallFollowUpMailSendLog_companyId_sendingDate_purchaseMonth_idx" ON "CallFollowUpMailSendLog"("companyId", "sendingDate", "purchaseMonth", "merchantKey", "status");

-- AddForeignKey
ALTER TABLE "CallFollowUpMailConfig" ADD CONSTRAINT "CallFollowUpMailConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallFollowUpMailSendLog" ADD CONSTRAINT "CallFollowUpMailSendLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

