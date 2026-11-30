"use client";

import { useCallback, useEffect, useState } from "react";
import { HeartPulse, Loader2, RefreshCw } from "lucide-react";

import { LogStatusPill } from "@/components/molecules/log-status-pills";
import { MailAttemptHistory } from "@/components/molecules/mail-attempt-history";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { formatAppDate, formatAppDateTimeShort } from "@/lib/format-datetime";
import { NIGHTLY_LOGS_DEFAULT_LIMIT, type NightlyLogsPagination } from "@/lib/nightly-logs";
import { notify } from "@/lib/notify";
import {
  STOCK_HEALTH_MAIL_PART_LABELS,
  type StockHealthMailLogDto,
} from "@/lib/stock-health/mail-logs-types";
import { cn } from "@/lib/utils";

const PART_TONE: Record<StockHealthMailLogDto["part"], string> = {
  weekly: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  rop: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200",
};

function ResendButton({ log, onDone }: { log: StockHealthMailLogDto; onDone: () => void }) {
  const [loading, setLoading] = useState(false);
  const label = STOCK_HEALTH_MAIL_PART_LABELS[log.part];

  async function handleResend() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/stock-health-mail-resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mailId: log.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (res.ok && data.ok) notify.success(`${label} resent`);
      else notify.error(`Resend failed — ${data.message ?? "the mail was not sent"}`);
    } catch {
      notify.error("Network error — could not resend mail");
    } finally {
      setLoading(false);
      onDone();
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={loading}
      onClick={() => void handleResend()}
      className="h-7 gap-1.5 border-border/70 bg-background/85 text-xs"
    >
      <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
      {loading ? "Resending…" : "Resend"}
    </Button>
  );
}

type Props = {
  initialLogs: StockHealthMailLogDto[];
  initialPagination: NightlyLogsPagination;
};

/**
 * OGF & Sales Logs → Stock Health Mails: one row per scheduled mail (Stock Availability Status on
 * Monday, Weekly Summary on Tuesday). Sent → read-only; failed → reason + Resend on the same row.
 */
export function StockHealthMailLogsPanel({ initialLogs, initialPagination }: Props) {
  const [logs, setLogs] = useState(initialLogs);
  const [pagination, setPagination] = useState(initialPagination);
  const [limit, setLimit] = useState(initialPagination.limit);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (nextPage: number, nextLimit: number) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        kind: "stock_health",
        page: String(nextPage),
        limit: String(nextLimit),
      });
      const res = await fetch(`/api/admin/ogf-logs?${params}`);
      const data = (await res.json()) as {
        logs?: StockHealthMailLogDto[];
        pagination?: NightlyLogsPagination;
        error?: string;
      };
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load Stock Health mail logs");
        return;
      }
      setLogs(data.logs ?? []);
      if (data.pagination) {
        setPagination(data.pagination);
        setLimit(data.pagination.limit);
      }
    } catch {
      notify.error("Network error — could not load Stock Health mail logs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLogs(initialLogs);
    setPagination(initialPagination);
    setLimit(initialPagination.limit);
  }, [initialLogs, initialPagination]);

  return (
    <Card className="overflow-hidden border-border/70 shadow-xs">
      <CardHeader className="border-b border-border/50">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <HeartPulse className="size-4 text-muted-foreground" aria-hidden />
              Stock Health Mails
            </CardTitle>
            <CardDescription>
              Stock Availability Status (Mondays) and Stock Health Weekly Summary (Tuesdays). A sent mail is
              read-only. A failed one shows why and can be resent: Resend builds it again with today&apos;s ERP
              stock under its original date, to the To / CC currently on its Email Template.
            </CardDescription>
          </div>
          <span className="text-sm text-muted-foreground">{pagination.total} total</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-5">
        {logs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
            No Stock Health mails sent yet. They appear after the Monday / Tuesday 9:00 AM sends.
          </div>
        ) : (
          <ul className="space-y-3">
            {logs.map((log) => {
              const latest = log.attempts[log.attempts.length - 1];
              const resendFailed = log.status === "failed" && latest?.source === "resend";
              return (
                <li
                  key={log.id}
                  className={cn(
                    "rounded-xl border bg-background/80 p-4 shadow-xs",
                    log.status === "failed" ? "border-red-200 dark:border-red-900/60" : "border-border/60",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <LogStatusPill status={resendFailed ? "resend_failed" : log.status} />
                        <span
                          className={cn(
                            "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide",
                            PART_TONE[log.part],
                          )}
                        >
                          {STOCK_HEALTH_MAIL_PART_LABELS[log.part]}
                        </span>
                        {log.status === "sent" && log.resendCount > 0 ? (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            Sent on resend
                          </span>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          {latest ? formatAppDateTimeShort(latest.createdAt) : formatAppDateTimeShort(log.updatedAt)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-foreground">
                        Mail date {formatAppDate(`${log.mailDate}T12:00:00+05:30`)}
                      </p>
                      <p className="truncate text-sm text-muted-foreground" title={log.recipients}>
                        {log.recipients || "No recipients"}
                      </p>
                      {log.status === "sending" ? (
                        <p className="text-xs text-muted-foreground">Sending now…</p>
                      ) : null}
                      {log.error ? (
                        <p className="text-xs text-red-600 dark:text-red-400" title={log.error}>
                          {resendFailed ? "Resend failed too — " : "Failed — "}
                          {log.error}
                        </p>
                      ) : null}
                      {log.status === "sent" && latest?.error ? (
                        <p className="text-xs text-muted-foreground">Note: {latest.error}</p>
                      ) : null}
                      <MailAttemptHistory attempts={log.attempts} />
                    </div>
                    {log.canResend ? (
                      <ResendButton log={log} onDone={() => void load(pagination.page, limit)} />
                    ) : null}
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
            onPageChange={(next) => void load(next, limit)}
            onLimitChange={(nextLimit) => {
              setLimit(nextLimit);
              void load(1, nextLimit);
            }}
            limitOptions={[10, 20, 50]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
