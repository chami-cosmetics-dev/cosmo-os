-- AlterTable
ALTER TABLE "CallFollowUpMailConfig" ADD COLUMN     "fixedCc" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "runLockedUntil" TIMESTAMP(3),
ADD COLUMN     "sendTime" TEXT;

