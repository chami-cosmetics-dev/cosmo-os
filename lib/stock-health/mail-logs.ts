import "server-only";

import { prisma } from "@/lib/prisma";
import { clampPage, type NightlyLogsPagination } from "@/lib/nightly-logs";
import { STOCK_HEALTH_MAIL_STUCK_MS } from "@/lib/stock-health/summary-mail";
import type {
  StockHealthMailAttemptDto,
  StockHealthMailLogDto,
} from "@/lib/stock-health/mail-logs-types";

export type { StockHealthMailAttemptDto, StockHealthMailLogDto } from "@/lib/stock-health/mail-logs-types";

const STUCK_REASON =
  "The send did not finish (it stopped while sending), so the mail may or may not have gone out. Check with the recipients before resending.";

type MailRow = {
  id: string;
  part: string;
  mailDate: string;
  status: string;
  recipients: string;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  attempts: Array<{
    id: string;
    status: string;
    source: string;
    recipients: string;
    error: string | null;
    triggeredBy: string | null;
    createdAt: Date;
  }>;
};

/**
 * One log row per mail (company + mail date + part). Sent → read-only; failed (or stuck at
 * "sending") → its reason and Resend. Rows logged before attempts were recorded get one attempt
 * built from the row itself.
 */
export function toStockHealthMailLogDto(row: MailRow, now: Date = new Date()): StockHealthMailLogDto {
  const stuck = row.status === "sending" && now.getTime() - row.updatedAt.getTime() > STOCK_HEALTH_MAIL_STUCK_MS;
  const status: StockHealthMailLogDto["status"] =
    row.status === "sent" ? "sent" : row.status === "sending" && !stuck ? "sending" : "failed";
  const attempts: StockHealthMailAttemptDto[] =
    row.attempts.length > 0
      ? row.attempts.map((a) => ({
          id: a.id,
          status: a.status === "sent" ? "sent" : "failed",
          source: a.source,
          recipients: a.recipients,
          error: a.error,
          triggeredBy: a.triggeredBy,
          createdAt: a.createdAt.toISOString(),
        }))
      : row.status === "sent" || row.status === "failed"
        ? [
            {
              id: `${row.id}-legacy`,
              status: row.status,
              source: "cron",
              recipients: row.recipients,
              error: row.error,
              triggeredBy: null,
              createdAt: row.updatedAt.toISOString(),
            },
          ]
        : [];
  return {
    id: row.id,
    part: row.part === "weekly" ? "weekly" : "rop",
    mailDate: row.mailDate,
    status,
    recipients: row.recipients,
    error: status === "failed" ? (stuck ? STUCK_REASON : row.error || "Send failed") : null,
    canResend: status === "failed",
    resendCount: attempts.filter((a) => a.source === "resend").length,
    attempts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function loadStockHealthMailLogPage(
  companyId: string,
  page: number,
  limit: number,
): Promise<{ logs: StockHealthMailLogDto[]; pagination: NightlyLogsPagination }> {
  const where = { companyId };
  const total = await prisma.stockHealthSummaryMail.count({ where });
  const current = clampPage(page, limit, total);
  const rows = await prisma.stockHealthSummaryMail.findMany({
    where,
    orderBy: [{ mailDate: "desc" }, { createdAt: "desc" }],
    skip: (current - 1) * limit,
    take: limit,
    select: {
      id: true,
      part: true,
      mailDate: true,
      status: true,
      recipients: true,
      error: true,
      createdAt: true,
      updatedAt: true,
      attempts: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          status: true,
          source: true,
          recipients: true,
          error: true,
          triggeredBy: true,
          createdAt: true,
        },
      },
    },
  });
  const now = new Date();
  return {
    logs: rows.map((row) => toStockHealthMailLogDto(row, now)),
    pagination: { page: current, limit, total },
  };
}
