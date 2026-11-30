-- CreateTable: each send attempt (scheduled send + every Resend) of a Stock Health mail
CREATE TABLE "StockHealthSummaryMailAttempt" (
    "id" TEXT NOT NULL,
    "mailId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "recipients" TEXT NOT NULL,
    "error" TEXT,
    "triggeredBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockHealthSummaryMailAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockHealthSummaryMailAttempt_mailId_createdAt_idx" ON "StockHealthSummaryMailAttempt"("mailId", "createdAt");

-- AddForeignKey
ALTER TABLE "StockHealthSummaryMailAttempt" ADD CONSTRAINT "StockHealthSummaryMailAttempt_mailId_fkey" FOREIGN KEY ("mailId") REFERENCES "StockHealthSummaryMail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
