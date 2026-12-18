import "server-only";

import { ACTIVE_AGAIN_LOG_PART, resendActiveAgainMail } from "@/lib/discontinued-items/active-again.server";
import { WEEKLY_REMINDER_LOG_PART } from "@/lib/discontinued-items/weekly-reminder";
import { resendWeeklyReminderMail } from "@/lib/discontinued-items/weekly-reminder.server";
import { newlyAddedMailKindOf, resendNewlyAddedReviewMail } from "@/lib/newly-added-review/send";
import { prisma } from "@/lib/prisma";
import { resendStockHealthSummaryMail } from "@/lib/stock-health/summary-mail";

/** Email Logs → Stock Mails → Resend: each logged mail is resent by its own sender. */
export async function resendPurchasingMail(input: {
  companyId: string;
  mailId: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; error?: string; note?: string }> {
  const row = await prisma.stockHealthSummaryMail.findFirst({
    where: { id: input.mailId, companyId: input.companyId },
    select: { part: true },
  });
  if (!row) return { ok: false, error: "Log row not found." };
  if (row.part === "weekly" || row.part === "rop") return resendStockHealthSummaryMail(input);
  if (newlyAddedMailKindOf(row.part)) return resendNewlyAddedReviewMail(input);
  if (row.part === ACTIVE_AGAIN_LOG_PART) return resendActiveAgainMail(input);
  if (row.part === WEEKLY_REMINDER_LOG_PART) return resendWeeklyReminderMail(input);
  return { ok: false, error: `Resend is not available for "${row.part}".` };
}
