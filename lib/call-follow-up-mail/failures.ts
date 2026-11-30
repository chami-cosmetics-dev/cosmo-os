import { callFollowUpResendBlockedReason } from "@/lib/call-follow-up-mail/runs";
import { prisma } from "@/lib/prisma";

/** Failures older than this stop showing in the reminder bubble. */
const LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000;

export type UnresolvedCallFollowUpFailure = {
  logId: string;
  merchantKey: string;
  merchantName: string;
  purchaseMonth: string;
  sendingDate: string;
  failedAt: Date;
  errorSummary: string | null;
};

/**
 * Merchant mails whose latest attempt failed: a failed log row with no later successful send
 * (cron retry or Resend) for the same merchant + last purchase month. One entry per merchant/month.
 */
export async function listUnresolvedCallFollowUpFailures(
  companyId: string,
  now: Date = new Date()
): Promise<UnresolvedCallFollowUpFailure[]> {
  const since = new Date(now.getTime() - LOOKBACK_MS);
  const rows = await prisma.callFollowUpMailSendLog.findMany({
    where: { companyId, createdAt: { gte: since }, status: { in: ["sent", "failed"] } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      merchantKey: true,
      merchantLabel: true,
      purchaseMonth: true,
      sendingDate: true,
      createdAt: true,
      errorSummary: true,
      mailKind: true,
      summaryJson: true,
    },
  });

  // Newest first: the first row seen per merchant + month is its latest attempt.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    // First mail and follow-up are tracked separately.
    const key = `${row.merchantKey}|${row.purchaseMonth}|${row.mailKind}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()]
    // A failure whose Resend was refused for good (no customers any more) is no longer open.
    .filter((row) => row.status === "failed" && !callFollowUpResendBlockedReason(row.summaryJson))
    .map((row) => ({
      logId: row.id,
      merchantKey: row.merchantKey,
      merchantName:
        row.mailKind === "followup" && !row.merchantLabel.includes("Follow-up")
          ? `Follow-up: ${row.merchantLabel}`
          : row.merchantLabel,
      purchaseMonth: row.purchaseMonth,
      sendingDate: row.sendingDate,
      failedAt: row.createdAt,
      errorSummary: row.errorSummary,
    }));
}

export const CALL_FOLLOW_UP_FAILED_NOTIFICATION_TYPE = "call_follow_up_mail_failed";
/** Bell link target: the log tab (can Resend) or the card (setup only). */
export const CALL_FOLLOW_UP_NOTIFICATION_ENTITY = {
  logs: "CallFollowUpMailLog",
  card: "CallFollowUpMailCard",
} as const;

const CARD_PERMISSIONS = ["settings.call_follow_up_mail", "settings.email_templates"];
const LOG_PERMISSIONS = ["settings.manage", "logs.call_follow_up_mail"];
const ADMIN_ROLES = new Set(["admin", "super_admin"]);

/**
 * Bell notification for a failed Call Follow-up Mail. Same audience as the reminder bubble:
 * roles with the card permission, never admin / super admin.
 */
export async function notifyCallFollowUpMailFailed(input: {
  companyId: string;
  logId: string;
  merchantName: string;
  purchaseMonth: string;
  sendingDate: string;
  error: string | null;
}): Promise<number> {
  const { createNotification } = await import("@/lib/approval-workflow");
  const users = await prisma.user.findMany({
    where: {
      companyId: input.companyId,
      userRoles: {
        some: { role: { rolePermissions: { some: { permission: { key: { in: CARD_PERMISSIONS } } } } } },
      },
    },
    select: {
      id: true,
      userRoles: {
        select: {
          role: {
            select: {
              name: true,
              rolePermissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });

  let sent = 0;
  for (const user of users) {
    const roles = user.userRoles.map((ur) => ur.role);
    if (roles.some((role) => ADMIN_ROLES.has(role.name))) continue;
    const keys = new Set(roles.flatMap((role) => role.rolePermissions.map((rp) => rp.permission.key)));
    const canOpenLogs = LOG_PERMISSIONS.some((key) => keys.has(key));
    await createNotification({
      companyId: input.companyId,
      userId: user.id,
      type: CALL_FOLLOW_UP_FAILED_NOTIFICATION_TYPE,
      title: `Call Follow-up Mail failed: ${input.merchantName}`,
      body: `${input.purchaseMonth} mail (sending date ${input.sendingDate}) was not sent${
        input.error ? `: ${input.error.slice(0, 300)}` : "."
      } It is retried automatically; you can also Resend it from the Call Follow-up Mail log.`,
      entityType: canOpenLogs
        ? CALL_FOLLOW_UP_NOTIFICATION_ENTITY.logs
        : CALL_FOLLOW_UP_NOTIFICATION_ENTITY.card,
      entityId: input.logId,
    });
    sent += 1;
  }
  return sent;
}
