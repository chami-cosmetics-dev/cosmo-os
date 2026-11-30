import "server-only";

import {
  callFollowUpLogWhere,
  clampPage,
  toCallFollowUpMailLogDto,
  type CallFollowUpMailAttemptDto,
  type CallFollowUpMailLogDto,
  type CallFollowUpMailLogType,
  type NightlyLogsPagination,
} from "@/lib/nightly-logs";
import { prisma } from "@/lib/prisma";

/**
 * Rows that are tries of the same mail: same run + merchant + first / follow-up. A Resend keeps
 * the run, so it lands with the mail it resends. Rows logged before runs existed group by
 * Sending date + month instead.
 */
export function callFollowUpMailGroupKey(row: {
  runId: string | null;
  merchantKey: string;
  mailKind: string;
  sendingDate: string;
  purchaseMonth: string;
}): string {
  const scope = row.runId ? `run:${row.runId}` : `day:${row.sendingDate}|${row.purchaseMonth}`;
  return `${scope}|${row.merchantKey}|${row.mailKind}`;
}

/**
 * Call Follow-up Mail log tab: one entry per mail (its latest attempt), newest first, with the
 * full attempt history. Sent → read-only; failed → reason + Resend (unless Resend is blocked).
 * Each attempt stays its own row in the table, since the cron's retry limit counts them.
 */
export async function loadCallFollowUpMailLogPage(
  companyId: string,
  type: CallFollowUpMailLogType,
  page: number,
  limit: number,
): Promise<{ logs: CallFollowUpMailLogDto[]; pagination: NightlyLogsPagination }> {
  const where = callFollowUpLogWhere(companyId, type);
  const keys = await prisma.callFollowUpMailSendLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: { id: true, runId: true, merchantKey: true, mailKind: true, sendingDate: true, purchaseMonth: true },
  });

  // Newest first, so a group's first row is its latest attempt and groups sort by latest attempt.
  const groups = new Map<string, string[]>();
  for (const row of keys) {
    const key = callFollowUpMailGroupKey(row);
    const ids = groups.get(key);
    if (ids) ids.push(row.id);
    else groups.set(key, [row.id]);
  }
  const total = groups.size;
  const current = clampPage(page, limit, total);
  const pageGroups = [...groups.values()].slice((current - 1) * limit, current * limit);

  const rows = await prisma.callFollowUpMailSendLog.findMany({
    where: { companyId, id: { in: pageGroups.flat() } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const logs = pageGroups.flatMap((ids) => {
    const attemptsNewestFirst = ids.map((id) => byId.get(id)).filter((row) => row !== undefined);
    const latest = attemptsNewestFirst[0];
    if (!latest) return [];
    const dto = toCallFollowUpMailLogDto(latest);
    const attempts: CallFollowUpMailAttemptDto[] = [...attemptsNewestFirst].reverse().map((row) => {
      const attempt = toCallFollowUpMailLogDto(row);
      return {
        id: attempt.id,
        status: attempt.status,
        source: attempt.source,
        createdAt: attempt.createdAt,
        to: attempt.to,
        cc: attempt.cc,
        errorSummary: attempt.errorSummary,
      };
    });
    return [
      {
        ...dto,
        attempts,
        canResend: dto.status !== "sent" && !dto.resendBlockedReason,
      },
    ];
  });
  return { logs, pagination: { page: current, limit, total } };
}
