import "server-only";

import { Prisma } from "@prisma/client";

import type { CallFollowUpCountRow } from "@/lib/call-follow-up-mail/calc";
import type { CallFollowUpMerchantGroup } from "@/lib/call-follow-up-mail/constants";
import { prisma } from "@/lib/prisma";

/**
 * Saved with each run when it is first calculated, so the follow-up never depends on later card
 * changes and never recalculates the first mail's numbers.
 */
export type CallFollowUpRunSnapshot = {
  version: 1;
  /** Merchants (+ the fixed-email mail) and their To / CC at the first mail. */
  recipients: Array<{
    key: string;
    name: string;
    group: CallFollowUpMerchantGroup;
    to: string[];
    cc: string[];
  }>;
  /**
   * First-mail counts by key: merchant keys + CALL_FOLLOW_UP_FIXED_ERROR_NUMBER_KEY /
   * CALL_FOLLOW_UP_FIXED_NOT_ALLOCATED_KEY. First calculation; replaced by the numbers in the
   * mail actually sent when that mail first goes through.
   */
  rows: Record<string, CallFollowUpCountRow>;
  /** Keys whose rows are the numbers of the mail actually sent (never replaced again). */
  lockedKeys: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseCallFollowUpRunSnapshot(raw: unknown): CallFollowUpRunSnapshot {
  const obj = isRecord(raw) ? raw : {};
  return {
    version: 1,
    recipients: Array.isArray(obj.recipients) ? (obj.recipients as CallFollowUpRunSnapshot["recipients"]) : [],
    rows: isRecord(obj.rows) ? (obj.rows as CallFollowUpRunSnapshot["rows"]) : {},
    lockedKeys: Array.isArray(obj.lockedKeys)
      ? obj.lockedKeys.filter((k): k is string => typeof k === "string")
      : [],
  };
}

export type CallFollowUpRunRow = {
  id: string;
  companyId: string;
  sendingDate: string;
  purchaseMonth: string;
  followUpEnabled: boolean;
  followUpDays: number;
  sendTime: string;
  snapshotJson: Prisma.JsonValue;
  firstSentDate: string | null;
  followUpDoneAt: Date | null;
};

const RUN_SELECT = {
  id: true,
  companyId: true,
  sendingDate: true,
  purchaseMonth: true,
  followUpEnabled: true,
  followUpDays: true,
  sendTime: true,
  snapshotJson: true,
  firstSentDate: true,
  followUpDoneAt: true,
} as const;

/**
 * The run for company + Sending date + month: created on its first calculation with the card's
 * follow-up checkbox / days / send time, recipients and counts at that moment; never changed by
 * later card edits.
 */
export async function ensureCallFollowUpRun(input: {
  companyId: string;
  sendingDate: string;
  purchaseMonth: string;
  followUpEnabled: boolean;
  followUpDays: number;
  sendTime: string;
  recipients: CallFollowUpRunSnapshot["recipients"];
  rows: CallFollowUpRunSnapshot["rows"];
}): Promise<CallFollowUpRunRow> {
  const where = {
    companyId_sendingDate_purchaseMonth: {
      companyId: input.companyId,
      sendingDate: input.sendingDate,
      purchaseMonth: input.purchaseMonth,
    },
  };
  const existing = await prisma.callFollowUpMailRun.findUnique({ where, select: RUN_SELECT });
  if (existing) return existing;
  const snapshot: CallFollowUpRunSnapshot = {
    version: 1,
    recipients: input.recipients,
    rows: input.rows,
    lockedKeys: [],
  };
  try {
    return await prisma.callFollowUpMailRun.create({
      select: RUN_SELECT,
      data: {
        companyId: input.companyId,
        sendingDate: input.sendingDate,
        purchaseMonth: input.purchaseMonth,
        followUpEnabled: input.followUpEnabled,
        followUpDays: input.followUpDays,
        sendTime: input.sendTime,
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    // Created by a parallel request in between.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const row = await prisma.callFollowUpMailRun.findUnique({ where, select: RUN_SELECT });
      if (row) return row;
    }
    throw error;
  }
}

export async function getCallFollowUpRun(id: string): Promise<CallFollowUpRunRow | null> {
  return prisma.callFollowUpMailRun.findUnique({ where: { id }, select: RUN_SELECT });
}

/**
 * A first mail of the run went through (cron or Resend): the run's earliest successful send date
 * is set (the follow-up counts its days from it), and the counts of the mail actually sent replace
 * the first calculation for its keys — only the first time.
 */
export async function recordCallFollowUpFirstSuccess(input: {
  runId: string;
  sentYmd: string;
  keys: string[];
  rows: Record<string, CallFollowUpCountRow>;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const run = await tx.callFollowUpMailRun.findUnique({
      where: { id: input.runId },
      select: { snapshotJson: true, firstSentDate: true },
    });
    if (!run) return;
    const snapshot = parseCallFollowUpRunSnapshot(run.snapshotJson);
    let changed = false;
    for (const key of input.keys) {
      if (snapshot.lockedKeys.includes(key) || !input.rows[key]) continue;
      snapshot.rows[key] = input.rows[key];
      snapshot.lockedKeys.push(key);
      changed = true;
    }
    const firstSentDate =
      !run.firstSentDate || input.sentYmd < run.firstSentDate ? input.sentYmd : run.firstSentDate;
    if (!changed && firstSentDate === run.firstSentDate) return;
    await tx.callFollowUpMailRun.update({
      where: { id: input.runId },
      data: {
        firstSentDate,
        ...(changed ? { snapshotJson: snapshot as unknown as Prisma.InputJsonValue } : {}),
      },
    });
  });
}

/**
 * Resend refused for good (e.g. the merchant has no customers any more): the reason is saved on the
 * log row, which then shows it and no longer offers Resend; it also stops counting as an open failure.
 */
export async function blockCallFollowUpLogResend(logId: string, reason: string): Promise<void> {
  const row = await prisma.callFollowUpMailSendLog.findUnique({
    where: { id: logId },
    select: { summaryJson: true },
  });
  if (!row) return;
  const summary = isRecord(row.summaryJson) ? row.summaryJson : {};
  await prisma.callFollowUpMailSendLog.update({
    where: { id: logId },
    data: {
      summaryJson: {
        ...summary,
        resendBlockedReason: reason,
        resendBlockedAt: new Date().toISOString(),
      } as Prisma.InputJsonValue,
    },
  });
}

/**
 * A Resend refused before anything was sent (merchant no longer listed, no email on the card…):
 * logged as a failed "resend" attempt of the same mail (a copy of the clicked row with the
 * reason), so the log shows the resend failed too. Not for blocked resends (those keep the reason
 * on the row itself).
 */
export async function logCallFollowUpResendFailure(logId: string, reason: string): Promise<void> {
  const row = await prisma.callFollowUpMailSendLog.findUnique({ where: { id: logId } });
  if (!row) return;
  await prisma.callFollowUpMailSendLog.create({
    data: {
      companyId: row.companyId,
      sendingDate: row.sendingDate,
      purchaseMonth: row.purchaseMonth,
      merchantKey: row.merchantKey,
      merchantLabel: row.merchantLabel,
      merchantGroup: row.merchantGroup,
      status: "failed",
      source: "resend",
      toEmail: row.toEmail,
      ccEmails: row.ccEmails as Prisma.InputJsonValue,
      subject: row.subject,
      summaryJson: row.summaryJson === null ? Prisma.JsonNull : (row.summaryJson as Prisma.InputJsonValue),
      errorSummary: reason.slice(0, 1000),
      runId: row.runId,
      mailKind: row.mailKind,
    },
  });
}

/** Reason saved by blockCallFollowUpLogResend, if any. */
export function callFollowUpResendBlockedReason(summaryJson: unknown): string | null {
  const value = isRecord(summaryJson) ? summaryJson.resendBlockedReason : null;
  return typeof value === "string" && value.trim() ? value : null;
}
