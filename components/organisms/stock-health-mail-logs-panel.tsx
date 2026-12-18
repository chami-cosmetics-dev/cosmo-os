"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Mails, RefreshCw } from "lucide-react";

import { LogStatusPill } from "@/components/molecules/log-status-pills";
import { MailAttemptHistory } from "@/components/molecules/mail-attempt-history";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WEEKLY_REMINDER_SKIPPED_REASON } from "@/lib/discontinued-items/weekly-reminder";
import { formatAppDate, formatAppDateTimeShort } from "@/lib/format-datetime";
import { NIGHTLY_LOGS_DEFAULT_LIMIT, type NightlyLogsPagination } from "@/lib/nightly-logs";
import { notify } from "@/lib/notify";
import {
  PURCHASING_MAIL_PARTS,
  STOCK_HEALTH_MAIL_PART_LABELS,
  type PurchasingMailPart,
  type PurchasingMailSummaryDto,
  type StockHealthMailLogDto,
} from "@/lib/stock-health/mail-logs-types";
import { cn } from "@/lib/utils";

type MailFilter = PurchasingMailPart | "all";

const PART_TONE: Record<PurchasingMailPart, string> = {
  // Not green: green is the SENT status pill.
  rop: "bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/40 dark:text-fuchsia-200",
  weekly: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  newly_added_review: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  newly_added_follow_up: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  active_again: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  discontinued_weekly_reminder: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200",
};

/** When each mail goes out, shown under its name in the summary. */
const PART_SCHEDULE: Record<PurchasingMailPart, string> = {
  rop: "Mondays 9:00 AM",
  weekly: "Tuesdays 9:00 AM",
  newly_added_review: "Monthly, first Tuesday 9:00 AM",
  newly_added_follow_up: "Monthly, 15th 9:00 AM (weekend → Monday)",
  active_again: "Item Drafting schedule",
  discontinued_weekly_reminder: "Mondays 10:00 AM (only when work is pending)",
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** What the row is for: a mail date, a month, or when the batch was first tried. */
function mailDateLabel(log: StockHealthMailLogDto): string {
  if (log.part === "newly_added_review" || log.part === "newly_added_follow_up") {
    const [year, month] = log.mailDate.split("-");
    return `Month ${MONTHS[Number(month) - 1] ?? month} ${year}`;
  }
  if (log.part === "active_again") {
    return `Batch from ${formatAppDateTimeShort(`${log.mailDate.replace(" ", "T")}+05:30`)}`;
  }
  if (log.part === "discontinued_weekly_reminder") {
    const [y, m, d] = log.mailDate.split("-");
    return `Monday ${d}.${m}.${y}`;
  }
  return `Mail date ${formatAppDate(`${log.mailDate}T12:00:00+05:30`)}`;
}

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

/** One card per mail: sent so far, when the latest went, failed now. Click = filter to it. */
function MailSummary({
  summary,
  selected,
  onSelect,
}: {
  summary: PurchasingMailSummaryDto[];
  selected: MailFilter;
  onSelect: (mail: MailFilter) => void;
}) {
  const shown = selected === "all" ? summary : summary.filter((s) => s.part === selected);
  if (shown.length === 0) return null;
  return (
    <div className={cn("grid gap-3", selected === "all" ? "sm:grid-cols-2 xl:grid-cols-5" : "sm:max-w-sm")}>
      {shown.map((s) => (
        <button
          key={s.part}
          type="button"
          onClick={() => onSelect(s.part)}
          className={cn(
            "rounded-xl border bg-background/80 p-3 text-left transition-colors hover:border-primary/50",
            selected === s.part ? "border-primary/60" : "border-border/60",
          )}
        >
          <span
            className={cn(
              "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide",
              PART_TONE[s.part],
            )}
          >
            {STOCK_HEALTH_MAIL_PART_LABELS[s.part]}
          </span>
          <p className="mt-1 text-[11px] text-muted-foreground">{PART_SCHEDULE[s.part]}</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{s.sentCount}</p>
          <p className="text-xs text-muted-foreground">sent so far</p>
          <p className="mt-2 text-xs text-muted-foreground">
            Last sent: {s.lastSentAt ? formatAppDateTimeShort(s.lastSentAt) : "never"}
          </p>
          {s.failedCount > 0 ? (
            <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
              {s.failedCount} failed — needs Resend
            </p>
          ) : null}
        </button>
      ))}
    </div>
  );
}

type Props = {
  initialLogs: StockHealthMailLogDto[];
  initialPagination: NightlyLogsPagination;
  initialSummary: PurchasingMailSummaryDto[];
};

/**
 * Email Logs → Stock Mails: one row per mail — Stock Availability Status, Stock Health
 * Weekly Summary, Newly Added Priority Review (+ follow-up), Drafted items active again. Sent → read-only;
 * failed → reason + Resend on the same row. Filter by mail; a summary per mail on top.
 */
export function StockHealthMailLogsPanel({ initialLogs, initialPagination, initialSummary }: Props) {
  const [logs, setLogs] = useState(initialLogs);
  const [pagination, setPagination] = useState(initialPagination);
  const [summary, setSummary] = useState(initialSummary);
  const [limit, setLimit] = useState(initialPagination.limit);
  const [mail, setMail] = useState<MailFilter>("all");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (nextPage: number, nextLimit: number, nextMail: MailFilter) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        kind: "stock_health",
        mail: nextMail,
        page: String(nextPage),
        limit: String(nextLimit),
      });
      const res = await fetch(`/api/admin/ogf-logs?${params}`);
      const data = (await res.json()) as {
        logs?: StockHealthMailLogDto[];
        pagination?: NightlyLogsPagination;
        summary?: PurchasingMailSummaryDto[];
        error?: string;
      };
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load Stock mail logs");
        return;
      }
      setLogs(data.logs ?? []);
      if (data.summary) setSummary(data.summary);
      if (data.pagination) {
        setPagination(data.pagination);
        setLimit(data.pagination.limit);
      }
    } catch {
      notify.error("Network error — could not load Stock mail logs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLogs(initialLogs);
    setPagination(initialPagination);
    setSummary(initialSummary);
    setLimit(initialPagination.limit);
    setMail("all");
  }, [initialLogs, initialPagination, initialSummary]);

  const selectMail = (next: MailFilter) => {
    if (next === mail) return;
    setMail(next);
    void load(1, limit, next);
  };

  return (
    <Card className="overflow-hidden border-border/70 shadow-xs">
      <CardHeader className="border-b border-border/50">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Mails className="size-4 text-muted-foreground" aria-hidden />
              Stock Mails
            </CardTitle>
            <CardDescription>
              Stock Availability Status, Stock Health Weekly Summary, Newly Added Priority Review, its follow-up and Drafted items
              active again. A sent mail is read-only. A failed one shows why and can be resent: Resend builds it
              again with today&apos;s data, to the To / CC currently on its Email Template.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={mail} onValueChange={(value) => selectMail(value as MailFilter)}>
              <SelectTrigger className="h-8 w-64 text-xs" aria-label="Mail">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All mails</SelectItem>
                {PURCHASING_MAIL_PARTS.map((part) => (
                  <SelectItem key={part} value={part}>
                    {STOCK_HEALTH_MAIL_PART_LABELS[part]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground">{pagination.total} total</span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <MailSummary summary={summary} selected={mail} onSelect={selectMail} />

        {logs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
            {mail === "all"
              ? "No Stock mails logged yet."
              : `No ${STOCK_HEALTH_MAIL_PART_LABELS[mail]} mails logged yet.`}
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
                      <p className="text-sm font-semibold text-foreground">{mailDateLabel(log)}</p>
                      <p className="truncate text-sm text-muted-foreground" title={log.recipients}>
                        {log.recipients || "No recipients"}
                      </p>
                      {log.status === "skipped" ? (
                        <p className="text-xs text-amber-700 dark:text-amber-400">{WEEKLY_REMINDER_SKIPPED_REASON}</p>
                      ) : null}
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
                      <ResendButton log={log} onDone={() => void load(pagination.page, limit, mail)} />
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
            onPageChange={(next) => void load(next, limit, mail)}
            onLimitChange={(nextLimit) => {
              setLimit(nextLimit);
              void load(1, nextLimit, mail);
            }}
            limitOptions={[10, 20, 50]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
