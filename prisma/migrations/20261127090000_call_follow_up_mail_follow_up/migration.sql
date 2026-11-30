-- AlterTable
ALTER TABLE "CallFollowUpMailConfig" ADD COLUMN     "followUpDays" INTEGER NOT NULL DEFAULT 14,
ADD COLUMN     "followUpEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CallFollowUpMailSendLog" ADD COLUMN     "mailKind" TEXT NOT NULL DEFAULT 'first',
ADD COLUMN     "runId" TEXT;

-- CreateTable
CREATE TABLE "CallFollowUpMailRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sendingDate" TEXT NOT NULL,
    "purchaseMonth" TEXT NOT NULL,
    "followUpEnabled" BOOLEAN NOT NULL,
    "followUpDays" INTEGER NOT NULL,
    "sendTime" TEXT NOT NULL,
    "snapshotJson" JSONB NOT NULL,
    "firstSentDate" TEXT,
    "followUpDoneAt" TIMESTAMP(3),
    "followUpLockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallFollowUpMailRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallFollowUpMailRun_followUpEnabled_followUpDoneAt_idx" ON "CallFollowUpMailRun"("followUpEnabled", "followUpDoneAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallFollowUpMailRun_companyId_sendingDate_purchaseMonth_key" ON "CallFollowUpMailRun"("companyId", "sendingDate", "purchaseMonth");

-- CreateIndex
CREATE INDEX "CallFollowUpMailSendLog_runId_mailKind_idx" ON "CallFollowUpMailSendLog"("runId", "mailKind");

-- AddForeignKey
ALTER TABLE "CallFollowUpMailRun" ADD CONSTRAINT "CallFollowUpMailRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

