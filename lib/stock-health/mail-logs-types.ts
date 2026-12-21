/** Email Logs → Stock Mails: DTOs shared by the server loader and the client tab. */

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
  part: PurchasingMailPart;
  /**
   * weekly / rop: YYYY-MM-DD the mail is for; newly_added_review / newly_added_follow_up: YYYY-MM;
   * active_again: "YYYY-MM-DD HH:mm:ss" (Asia/Colombo) the batch was first tried.
   */
  mailDate: string;
  /** failed also covers a send stuck at "sending" (it died part-way); skipped = nothing to send, no mail went out. */
  status: "sent" | "failed" | "sending" | "skipped";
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

/**
 * weekly = Stock Health Weekly Summary (Tuesday); rop = Stock Availability Status (Monday);
 * newly_added_review = Newly Added Priority Review (monthly); newly_added_follow_up = its
 * mid-month follow-up; active_again = Drafted items that
 * became active again (Item Drafting).
 */
export const PURCHASING_MAIL_PARTS = ["rop", "weekly", "newly_added_review", "newly_added_follow_up", "active_again", "discontinued_weekly_reminder"] as const;
export type PurchasingMailPart = (typeof PURCHASING_MAIL_PARTS)[number];

export function isPurchasingMailPart(part: string): part is PurchasingMailPart {
  return (PURCHASING_MAIL_PARTS as readonly string[]).includes(part);
}

export type PurchasingMailSummaryDto = {
  part: PurchasingMailPart;
  sentCount: number;
  /** When the latest sent one went out (its last update); null = never sent. */
  lastSentAt: string | null;
  /** Failed right now (not resent successfully yet). */
  failedCount: number;
};

export const STOCK_HEALTH_MAIL_PART_LABELS: Record<PurchasingMailPart, string> = {
  weekly: "Stock Health Weekly Summary",
  rop: "Stock Availability Status",
  newly_added_review: "Newly Added Priority Review",
  newly_added_follow_up: "Newly Added Priority Review - Follow-up",
  active_again: "Drafted items active again",
  discontinued_weekly_reminder: "Item Drafting weekly reminder",
};
