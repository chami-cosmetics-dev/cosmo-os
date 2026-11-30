"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { LogSourcePill, LogStatusPill } from "@/components/molecules/log-status-pills";
import { formatAppDateTimeShort } from "@/lib/format-datetime";
import { cn } from "@/lib/utils";

export type MailAttempt = {
  id: string;
  status: string;
  source: string;
  createdAt: string;
  recipients: string;
  /** Failure reason; on a sent attempt, a note. */
  error: string | null;
  triggeredBy?: string | null;
};

/** "Attempt 1 failed → Resend 1 failed → Resend 2 sent", expandable; hidden for a single attempt. */
export function MailAttemptHistory({ attempts }: { attempts: MailAttempt[] }) {
  const [open, setOpen] = useState(false);
  if (attempts.length <= 1) return null;
  let resends = 0;
  let tries = 0;
  const labelled = attempts.map((attempt) => {
    const label = attempt.source === "resend" ? `Resend ${++resends}` : `Attempt ${++tries}`;
    return { attempt, label };
  });
  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        {attempts.length} attempts
      </button>
      {open ? (
        <ol className="mt-2 space-y-2 border-l border-border/70 pl-3">
          {labelled.map(({ attempt, label }) => (
            <li key={attempt.id} className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{label}</span>
                <LogStatusPill status={attempt.status} />
                <LogSourcePill source={attempt.source} />
                <span className="text-muted-foreground">{formatAppDateTimeShort(attempt.createdAt)}</span>
                {attempt.triggeredBy ? (
                  <span className="text-muted-foreground">by {attempt.triggeredBy}</span>
                ) : null}
              </div>
              {attempt.recipients ? (
                <p className="truncate text-muted-foreground" title={attempt.recipients}>
                  {attempt.recipients}
                </p>
              ) : null}
              {attempt.error ? (
                <p
                  className={cn(
                    attempt.status === "sent"
                      ? "text-muted-foreground"
                      : "text-red-600 dark:text-red-400",
                  )}
                >
                  {attempt.status === "sent" ? "Note: " : "Reason: "}
                  {attempt.error}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
