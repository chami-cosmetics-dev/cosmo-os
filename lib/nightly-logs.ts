import { z } from "zod";

import { CALL_FOLLOW_UP_SUMMARY_GROUP } from "@/lib/call-follow-up-mail/constants";
import { PURCHASING_MAIL_PARTS } from "@/lib/stock-health/mail-logs-types";

export const NIGHTLY_LOGS_DEFAULT_LIMIT = 20;
export const NIGHTLY_LOGS_LIMIT_OPTIONS = [10, 20, 50] as const;

export const nightlyLogsQuerySchema = z.object({
  kind: z.enum(["ogf", "sms", "stock_health", "call_follow_up"]).default("ogf"),
  /** Call Follow-up Mail tab only: all rows, merchant mails or summary mails. */
  type: z.enum(["all", "merchant", "summary", "followup", "followup_summary"]).default("all"),
  /** Stock Mails tab only: every mail, or one of them. */
  mail: z.enum(["all", ...PURCHASING_MAIL_PARTS]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((n) => (NIGHTLY_LOGS_LIMIT_OPTIONS as readonly number[]).includes(n), {
      message: "Invalid limit",
    })
    .default(NIGHTLY_LOGS_DEFAULT_LIMIT),
});

export type NightlyLogsPagination = {
  page: number;
  limit: number;
  total: number;
};

export type OgfEmailLogDto = {
  id: string;
  batchCode: string;
  orderCount: number;
  emailTo: string;
  status: string;
  errorMessage: string | null;
  source: string;
  createdAt: string;
};

export type DailySalesSmsLogDto = {
  id: string;
  reportDate: string;
  status: string;
  source: string;
  errorSummary: string | null;
  recipients: unknown;
  recipientCount: number;
  createdAt: string;
};

export function parseBatchDate(batchCode: string): string {
  if (batchCode.length < 8) return batchCode;
  const dd = batchCode.slice(0, 2);
  const mm = batchCode.slice(2, 4);
  const yyyy = batchCode.slice(4, 8);
  return `${dd}/${mm}/${yyyy}`;
}

export function clampPage(page: number, limit: number, total: number): number {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return Math.min(Math.max(1, page), totalPages);
}

export type CallFollowUpMailLogType = "all" | "merchant" | "summary" | "followup" | "followup_summary";

/** Log rows of the Call Follow-up Mail tab, optionally one mail type only. */
export function callFollowUpLogWhere(companyId: string, type: CallFollowUpMailLogType) {
  const summary = CALL_FOLLOW_UP_SUMMARY_GROUP;
  if (type === "merchant") return { companyId, mailKind: "first", merchantGroup: { not: summary } };
  if (type === "summary") return { companyId, mailKind: "first", merchantGroup: summary };
  if (type === "followup") return { companyId, mailKind: "followup", merchantGroup: { not: summary } };
  if (type === "followup_summary") return { companyId, mailKind: "followup", merchantGroup: summary };
  return { companyId };
}

export type CallFollowUpMailLogDto = {
  id: string;
  /** merchant / summary: first mails; followup / followup_summary: the follow-up mails. */
  mailType: Exclude<CallFollowUpMailLogType, "all">;
  status: string;
  source: string;
  createdAt: string;
  merchantName: string;
  merchantGroup: string;
  purchaseMonth: string;
  sendingDate: string;
  /** Total phone numbers (Grand Total). */
  grandTotal: number | null;
  /** Rows in the Excel (N/A, Not Responding, Busy). */
  followUpCount: number | null;
  to: string | null;
  cc: string[];
  errorSummary: string | null;
  /** Resend refused for good (e.g. no customers any more): shown on the row, no Resend button. */
  resendBlockedReason: string | null;
  /**
   * One entry per mail: this row is its latest attempt; `attempts` is every send of it (cron
   * tries + Resends), oldest first. Filled by the grouped log loader; [] for a single row.
   */
  attempts: CallFollowUpMailAttemptDto[];
  /** Latest attempt failed (and Resend is not blocked). A sent mail is read-only. */
  canResend: boolean;
};

export type CallFollowUpMailAttemptDto = {
  id: string;
  status: string;
  /** cron | resend */
  source: string;
  createdAt: string;
  to: string | null;
  cc: string[];
  errorSummary: string | null;
};

type CallFollowUpMailLogRow = {
  id: string;
  status: string;
  source: string;
  createdAt: Date;
  merchantLabel: string;
  merchantGroup: string;
  mailKind: string;
  purchaseMonth: string;
  sendingDate: string;
  summaryJson: unknown;
  toEmail: string | null;
  ccEmails: unknown;
  errorSummary: string | null;
};

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function toCallFollowUpMailLogDto(row: CallFollowUpMailLogRow): CallFollowUpMailLogDto {
  const summary =
    row.summaryJson && typeof row.summaryJson === "object"
      ? (row.summaryJson as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    mailType:
      row.mailKind === "followup"
        ? row.merchantGroup === CALL_FOLLOW_UP_SUMMARY_GROUP
          ? "followup_summary"
          : "followup"
        : row.merchantGroup === CALL_FOLLOW_UP_SUMMARY_GROUP
          ? "summary"
          : "merchant",
    status: row.status,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
    merchantName: row.merchantLabel,
    merchantGroup: row.merchantGroup,
    purchaseMonth: row.purchaseMonth,
    sendingDate: row.sendingDate,
    grandTotal: numberOrNull(summary.grandTotal),
    followUpCount: numberOrNull(summary.followUpCount),
    to: row.toEmail,
    cc: Array.isArray(row.ccEmails) ? row.ccEmails.filter((e): e is string => typeof e === "string") : [],
    errorSummary: row.errorSummary,
    resendBlockedReason:
      typeof summary.resendBlockedReason === "string" && summary.resendBlockedReason.trim()
        ? summary.resendBlockedReason
        : null,
    attempts: [],
    canResend: false,
  };
}
