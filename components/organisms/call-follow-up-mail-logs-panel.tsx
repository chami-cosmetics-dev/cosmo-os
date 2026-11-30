"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, PhoneCall } from "lucide-react";

import { CallFollowUpMailResendButton } from "@/components/molecules/call-follow-up-mail-resend-button";
import { LogSourcePill, LogStatusPill } from "@/components/molecules/log-status-pills";
import { MailAttemptHistory } from "@/components/molecules/mail-attempt-history";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { formatPurchaseMonthLabel } from "@/lib/call-follow-up-mail/calc";
import { formatAppDateTimeShort } from "@/lib/format-datetime";
import {
  NIGHTLY_LOGS_DEFAULT_LIMIT,
  type CallFollowUpMailLogDto,
  type CallFollowUpMailLogType,
  type NightlyLogsPagination,
} from "@/lib/nightly-logs";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

const TYPE_FILTERS: Array<{ value: CallFollowUpMailLogType; label: string }> = [
  { value: "all", label: "All" },
  { value: "merchant", label: "Merchant" },
  { value: "summary", label: "Summary" },
  { value: "followup", label: "Follow-up" },
  { value: "followup_summary", label: "Follow-up Summary" },
];

const MAIL_TYPE_LABEL: Record<CallFollowUpMailLogDto["mailType"], string> = {
  merchant: "Merchant",
  summary: "Summary",
  followup: "Follow-up",
  followup_summary: "Follow-up Summary",
};

const MAIL_TYPE_TONE: Record<CallFollowUpMailLogDto["mailType"], string> = {
  merchant: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  summary: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  followup: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200",
  followup_summary: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
};

function MailTypePill({ type }: { type: CallFollowUpMailLogDto["mailType"] }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide",
        MAIL_TYPE_TONE[type],
      )}
    >
      {MAIL_TYPE_LABEL[type]}
    </span>
  );
}

type Props = {
  initialLogs: CallFollowUpMailLogDto[];
  initialPagination: NightlyLogsPagination;
};

export function CallFollowUpMailLogsPanel({ initialLogs, initialPagination }: Props) {
  const [logs, setLogs] = useState(initialLogs);
  const [pagination, setPagination] = useState(initialPagination);
  const [page, setPage] = useState(initialPagination.page);
  const [limit, setLimit] = useState(initialPagination.limit);
  const [type, setType] = useState<CallFollowUpMailLogType>("all");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (nextPage: number, nextLimit: number, nextType: CallFollowUpMailLogType) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        kind: "call_follow_up",
        type: nextType,
        page: String(nextPage),
        limit: String(nextLimit),
      });
      const res = await fetch(`/api/admin/ogf-logs?${params}`);
      const data = (await res.json()) as {
        logs?: CallFollowUpMailLogDto[];
        pagination?: NightlyLogsPagination;
        error?: string;
      };
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load Call Follow-up Mail logs");
        return;
      }
      setLogs(data.logs ?? []);
      if (data.pagination) {
        setPagination(data.pagination);
        setPage(data.pagination.page);
        setLimit(data.pagination.limit);
      }
    } catch {
      notify.error("Network error — could not load Call Follow-up Mail logs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLogs(initialLogs);
    setPagination(initialPagination);
    setPage(initialPagination.page);
    setLimit(initialPagination.limit);
    setType("all");
  }, [initialLogs, initialPagination]);

  return (
    <Card className="overflow-hidden border-border/70 shadow-xs">
      <CardHeader className="border-b border-border/50">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <PhoneCall className="size-4 text-muted-foreground" aria-hidden />
              Call Follow-up Mail
            </CardTitle>
            <CardDescription>
              One row per merchant mail and per summary mail, on the Sending date and on the follow-up date,
              with every attempt in its history. A sent mail is read-only. A failed one shows why and can be
              resent with today&apos;s data (follow-ups against the saved first-mail counts) — merchant mails to
              the To / CC currently on the card, summaries to the To / CC on their Email Template.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex rounded-lg border border-border/70 p-0.5"
              role="group"
              aria-label="Mail type"
            >
              {TYPE_FILTERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={type === option.value}
                  onClick={() => {
                    if (type === option.value) return;
                    setType(option.value);
                    setPage(1);
                    void load(1, limit, option.value);
                  }}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    type === option.value
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <span className="text-sm text-muted-foreground">{pagination.total} total</span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-5">
        {logs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
            {type === "all"
              ? "No Call Follow-up Mails sent yet. They appear after the Sending date set under Settings → Email Templates → Call Follow-up Mail."
              : `No ${TYPE_FILTERS.find((f) => f.value === type)?.label ?? type} mails in the log.`}
          </div>
        ) : (
          <ul className="space-y-3">
            {logs.map((log) => {
              const to = log.to || "—";
              const cc = log.cc.join(", ");
              const failed = log.status !== "sent";
              const resendFailed = failed && log.source === "resend";
              const sentOnResend = !failed && log.attempts.some((a) => a.status !== "sent");
              return (
                <li
                  key={log.id}
                  className={cn(
                    "rounded-xl border bg-background/80 p-4 shadow-xs",
                    failed ? "border-red-200 dark:border-red-900/60" : "border-border/60",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <LogStatusPill status={resendFailed ? "resend_failed" : log.status} />
                        <MailTypePill type={log.mailType} />
                        <LogSourcePill source={log.source} />
                        {sentOnResend ? (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            Sent after {log.attempts.length - 1} failed attempt{log.attempts.length === 2 ? "" : "s"}
                          </span>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          {formatAppDateTimeShort(log.createdAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <p className="text-sm font-semibold text-foreground">{log.merchantName}</p>
                        <p className="text-sm text-muted-foreground">
                          Last purchase {formatPurchaseMonthLabel(log.purchaseMonth)}
                        </p>
                        {log.mailType === "merchant" || log.mailType === "followup" ? (
                          <>
                            <p className="text-sm text-muted-foreground">
                              {log.grandTotal ?? "—"} number{log.grandTotal === 1 ? "" : "s"}
                            </p>
                            {/* Only the fixed-email mail has an Excel. */}
                            {log.merchantGroup === "fixed" ? (
                              <p className="text-sm text-muted-foreground">
                                {log.followUpCount ?? "—"} Excel row{log.followUpCount === 1 ? "" : "s"}
                              </p>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                      <p className="truncate text-sm text-muted-foreground" title={to}>
                        To: {to}
                      </p>
                      {cc ? (
                        <p className="truncate text-sm text-muted-foreground" title={cc}>
                          CC: {cc}
                        </p>
                      ) : null}
                      {log.resendBlockedReason ? (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                          Resend not possible: {log.resendBlockedReason}
                        </p>
                      ) : null}
                      {failed ? (
                        <p
                          className="line-clamp-2 text-xs text-red-600 dark:text-red-400"
                          title={log.errorSummary ?? undefined}
                        >
                          {resendFailed ? "Resend failed too — " : "Failed — "}
                          {log.errorSummary || "no reason was recorded"}
                        </p>
                      ) : null}
                      <MailAttemptHistory
                        attempts={log.attempts.map((a) => ({
                          id: a.id,
                          status: a.status,
                          source: a.source,
                          createdAt: a.createdAt,
                          recipients: `To: ${a.to || "—"}${a.cc.length ? ` | CC: ${a.cc.join(", ")}` : ""}`,
                          error: a.errorSummary,
                        }))}
                      />
                    </div>
                    {!log.canResend ? null : (
                      <CallFollowUpMailResendButton
                        logId={log.id}
                        merchantName={log.merchantName}
                        successMessage={
                          log.mailType === "summary" || log.mailType === "followup_summary"
                            ? `${log.merchantName} resent`
                            : log.mailType === "followup"
                              ? `Follow-up resent to ${log.merchantName}`
                              : undefined
                        }
                        onDone={() => void load(page, limit, type)}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="relative border-t border-border/50 pt-4">
          {loading ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/50">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          ) : null}
          <Pagination
            page={pagination.page}
            limit={pagination.limit || NIGHTLY_LOGS_DEFAULT_LIMIT}
            total={pagination.total}
            onPageChange={(next) => {
              setPage(next);
              void load(next, limit, type);
            }}
            onLimitChange={(nextLimit) => {
              setLimit(nextLimit);
              setPage(1);
              void load(1, nextLimit, type);
            }}
            limitOptions={[10, 20, 50]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
