/** OGF & Sales Logs → Stock Health Mails: DTOs shared by the server loader and the client tab. */

export type StockHealthMailAttemptDto = {
  id: string;
  status: "sent" | "failed";
  /** cron = the scheduled send; resend = a Resend click. */
  source: string;
  recipients: string;
  /** Failure reason; on a sent attempt, a note (e.g. sent without Excel attachments). */
  error: string | null;
  triggeredBy: string | null;
  createdAt: string;
};

export type StockHealthMailLogDto = {
  id: string;
  /** weekly = Stock Health Weekly Summary (Tuesday); rop = Stock Availability Status (Monday). */
  part: "weekly" | "rop";
  /** YYYY-MM-DD the mail is for. */
  mailDate: string;
  /** failed also covers a send stuck at "sending" (it died part-way). */
  status: "sent" | "failed" | "sending";
  recipients: string;
  /** Why the latest attempt failed (null unless failed). */
  error: string | null;
  canResend: boolean;
  resendCount: number;
  /** Oldest first. */
  attempts: StockHealthMailAttemptDto[];
  createdAt: string;
  updatedAt: string;
};

export const STOCK_HEALTH_MAIL_PART_LABELS: Record<StockHealthMailLogDto["part"], string> = {
  weekly: "Stock Health Weekly Summary",
  rop: "Stock Availability Status",
};
