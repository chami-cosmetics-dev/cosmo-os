import { redirect } from "next/navigation";

import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { EmailLogsPageClient } from "@/components/organisms/email-logs-page-client";
import { loadCallFollowUpMailLogPage } from "@/lib/call-follow-up-mail/log-groups";
import { NIGHTLY_LOGS_DEFAULT_LIMIT, type CallFollowUpMailLogDto } from "@/lib/nightly-logs";
import { hasPermission, requireAnyPermission } from "@/lib/rbac";
import {
  loadStockHealthMailLogPage,
  type PurchasingMailSummaryDto,
  type StockHealthMailLogDto,
} from "@/lib/stock-health/mail-logs";

export const dynamic = "force-dynamic";

const LOG_TABS = ["stock-health", "call-follow-up"] as const;

const emptyPage = { page: 1, limit: NIGHTLY_LOGS_DEFAULT_LIMIT, total: 0 };

/**
 * Email Logs: Stock Health Mails and Call Follow-up Mail (one row per mail, attempt history,
 * Resend on failed ones). settings.manage sees both; logs.call_follow_up_mail alone sees only
 * the Call Follow-up Mail log.
 */
export default async function EmailLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const auth = await requireAnyPermission(["settings.manage", "logs.call_follow_up_mail"]);
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    return <PermissionDeniedCard />;
  }
  const callFollowUpOnly = !hasPermission(auth.context, "settings.manage");
  const initialTab = callFollowUpOnly
    ? "call-follow-up"
    : (LOG_TABS as readonly string[]).includes(tab ?? "")
      ? (tab as string)
      : "stock-health";

  const companyId = auth.context?.user?.companyId;
  const [stockHealth, callFollowUp] = companyId
    ? await Promise.all([
        callFollowUpOnly
          ? { logs: [] as StockHealthMailLogDto[], pagination: emptyPage, summary: [] as PurchasingMailSummaryDto[] }
          : loadStockHealthMailLogPage(companyId, 1, NIGHTLY_LOGS_DEFAULT_LIMIT),
        loadCallFollowUpMailLogPage(companyId, "all", 1, NIGHTLY_LOGS_DEFAULT_LIMIT),
      ])
    : [
        { logs: [] as StockHealthMailLogDto[], pagination: emptyPage, summary: [] as PurchasingMailSummaryDto[] },
        { logs: [] as CallFollowUpMailLogDto[], pagination: emptyPage },
      ];

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-border/70 bg-[linear-gradient(135deg,var(--dashboard-hero-start),var(--dashboard-hero-middle),var(--dashboard-hero-end))] p-6 shadow-[0_18px_40px_-28px_var(--primary)]">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_65%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.1),transparent_65%)]" />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Scheduled mails
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {callFollowUpOnly ? "Call Follow-up Mail Logs" : "Email Logs"}
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground sm:text-base">
          {callFollowUpOnly
            ? "Review Call Follow-up Mail history. A sent mail is read-only; use Resend on a failed one."
            : "Review the Stock mails (Stock Health, Newly Added, Drafted items active again) and Call Follow-up Mail history in separate tabs. A sent mail is read-only; a failed one shows why and can be resent."}
        </p>
      </section>

      <EmailLogsPageClient
        stockHealthLogs={stockHealth.logs}
        stockHealthPagination={stockHealth.pagination}
        stockHealthSummary={stockHealth.summary}
        callFollowUpLogs={callFollowUp.logs}
        callFollowUpPagination={callFollowUp.pagination}
        initialTab={initialTab}
        callFollowUpOnly={callFollowUpOnly}
      />
    </div>
  );
}
