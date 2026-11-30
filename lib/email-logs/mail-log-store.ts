import "server-only";

import { prisma } from "@/lib/prisma";

/**
 * Shared send log for the Stock mails (Email Logs → Stock Mails): one
 * StockHealthSummaryMail row per mail (company + mailDate + part) with its status, and one
 * StockHealthSummaryMailAttempt per try (scheduled send, retries, Resend).
 */

export type MailRecipients = { to: string[]; cc: string[] };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Entries of saved To / CC lists that are not email addresses (same split as parseEmailAddressList). */
export function invalidEmailEntries(...lists: Array<string | null | undefined>): string[] {
  const invalid = new Set<string>();
  for (const list of lists) {
    for (const part of (list ?? "").split(/[,;\s]+/)) {
      const entry = part.trim();
      if (entry && !EMAIL_PATTERN.test(entry)) invalid.add(entry);
    }
  }
  return [...invalid];
}

/**
 * Why a mail cannot go out to its Email Template's To / CC — an invalid address, or no To —
 * or null when it can. Logged as the failure reason.
 */
export function recipientProblem(input: {
  templateName: string;
  to: string[];
  invalid: string[];
}): string | null {
  const where = `Settings → Email Templates → ${input.templateName}`;
  if (input.invalid.length > 0) {
    const plural = input.invalid.length > 1;
    return `Invalid email address${plural ? "es" : ""} in To / CC: ${input.invalid.join(", ")} — fix ${plural ? "them" : "it"} in ${where}.`;
  }
  if (input.to.length === 0) return `No recipients — the Email Template has no To. Add them in ${where}.`;
  return null;
}

export function recipientsText(recipients: MailRecipients): string {
  return `To: ${recipients.to.join(", ")}${recipients.cc.length ? ` | CC: ${recipients.cc.join(", ")}` : ""}`;
}

/**
 * A send left at "sending" this long died part-way (e.g. the run timed out): the log shows it as
 * failed and offers Resend, since it may or may not have gone out.
 */
export const MAIL_STUCK_MS = 30 * 60 * 1000;

export type AttemptInput = {
  source: "cron" | "resend";
  recipients: string;
  /** Failure reason; for a sent attempt, a note (e.g. sent without Excel attachments). */
  error: string | null;
  triggeredBy: string | null;
};

/** One row of the mail's attempt history. A logging failure never fails the send. */
export async function logMailAttempt(
  mailId: string,
  status: "sent" | "failed",
  attempt: AttemptInput,
): Promise<void> {
  try {
    await prisma.stockHealthSummaryMailAttempt.create({
      data: {
        mailId,
        status,
        source: attempt.source,
        recipients: attempt.recipients,
        error: attempt.error?.slice(0, 2000) ?? null,
        triggeredBy: attempt.triggeredBy,
      },
    });
  } catch (error) {
    console.error(`[mail-log] attempt log failed (mail ${mailId}):`, error);
  }
}

export async function markMailFailed(mailId: string, attempt: AttemptInput & { error: string }): Promise<void> {
  await prisma.stockHealthSummaryMail.update({
    where: { id: mailId },
    data: { status: "failed", error: attempt.error.slice(0, 2000), recipients: attempt.recipients },
  });
  await logMailAttempt(mailId, "failed", attempt);
}

/** Marks a sent mail; never throws (the mail already went out). */
export async function markMailSent(mailId: string, attempt: AttemptInput): Promise<void> {
  await prisma.stockHealthSummaryMail
    .update({ where: { id: mailId }, data: { status: "sent", error: null, recipients: attempt.recipients } })
    .catch((error) => console.error(`[mail-log] marking mail ${mailId} sent failed:`, error));
  await logMailAttempt(mailId, "sent", attempt);
}

/**
 * A scheduled send that failed before anything was sent (no / invalid recipients, data load
 * error): the mail's row is created or set to failed, so the log shows it with Resend. Only
 * called when the mail is not sent / being sent.
 */
export async function recordScheduledMailFailure(
  companyId: string,
  mailDate: string,
  part: string,
  attempt: AttemptInput & { error: string },
): Promise<void> {
  const data = { status: "failed", recipients: attempt.recipients, error: attempt.error.slice(0, 2000) };
  const row = await prisma.stockHealthSummaryMail.upsert({
    where: { companyId_mailDate_part: { companyId, mailDate, part } },
    create: { companyId, mailDate, part, ...data },
    update: data,
    select: { id: true },
  });
  await logMailAttempt(row.id, "failed", attempt);
}

/**
 * Resend's claim: a failed mail, or one stuck at "sending", becomes "sending" (so two clicks or
 * a click + the cron cannot both send). Null with the reason when it cannot be resent.
 */
export async function claimMailForResend(input: {
  companyId: string;
  mailId: string;
}): Promise<
  | { ok: true; row: { id: string; part: string; mailDate: string; recipients: string } }
  | { ok: false; error: string }
> {
  const row = await prisma.stockHealthSummaryMail.findFirst({
    where: { id: input.mailId, companyId: input.companyId },
    select: { id: true, part: true, mailDate: true, recipients: true, status: true },
  });
  if (!row) return { ok: false, error: "Log row not found." };
  if (row.status === "sent") return { ok: false, error: "This mail was already sent — nothing to resend." };
  const stuckBefore = new Date(Date.now() - MAIL_STUCK_MS);
  const { count } = await prisma.stockHealthSummaryMail.updateMany({
    where: { id: row.id, OR: [{ status: "failed" }, { status: "sending", updatedAt: { lt: stuckBefore } }] },
    data: { status: "sending" },
  });
  if (count === 0) return { ok: false, error: "This mail is being sent right now — refresh the log in a minute." };
  return { ok: true, row };
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
