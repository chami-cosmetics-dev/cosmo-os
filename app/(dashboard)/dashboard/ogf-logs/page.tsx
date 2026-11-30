import { redirect } from "next/navigation";

import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { OgfLogsPageClient } from "@/components/organisms/ogf-logs-page-client";
import { loadCallFollowUpMailLogPage } from "@/lib/call-follow-up-mail/log-groups";
import {
  clampPage,
  NIGHTLY_LOGS_DEFAULT_LIMIT,
  type CallFollowUpMailLogDto,
  type DailySalesSmsLogDto,
  type NightlyLogsPagination,
  type OgfEmailLogDto,
} from "@/lib/nightly-logs";
import { prisma } from "@/lib/prisma";
import { hasPermission, requireAnyPermission } from "@/lib/rbac";
import { loadStockHealthMailLogPage, type StockHealthMailLogDto } from "@/lib/stock-health/mail-logs";

export const dynamic = "force-dynamic";

async function loadOgfPage(companyId: string): Promise<{
  logs: OgfEmailLogDto[];
  pagination: NightlyLogsPagination;
}> {
  const limit = NIGHTLY_LOGS_DEFAULT_LIMIT;
  const total = await prisma.ogfEmailLog.count({ where: { companyId } });
  const page = clampPage(1, limit, total);
  const rows = await prisma.ogfEmailLog.findMany({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    logs: rows.map((row) => ({
      id: row.id,
      batchCode: row.batchCode,
      orderCount: row.orderCount,
      emailTo: row.emailTo,
      status: row.status,
      errorMessage: row.errorMessage,
      source: row.source,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination: { page, limit, total },
  };
}

async function loadSmsPage(companyId: string): Promise<{
  logs: DailySalesSmsLogDto[];
  pagination: NightlyLogsPagination;
}> {
  const limit = NIGHTLY_LOGS_DEFAULT_LIMIT;
  const total = await prisma.dailySalesSmsSendLog.count({ where: { companyId } });
  const page = clampPage(1, limit, total);
  const rows = await prisma.dailySalesSmsSendLog.findMany({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    logs: rows.map((row) => ({
      id: row.id,
      reportDate: row.reportDate,
      status: row.status,
      source: row.source,
      errorSummary: row.errorSummary,
      recipients: row.recipients,
      recipientCount: row.recipientCount,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination: { page, limit, total },
  };
}

/** One entry per mail, with its attempt history. */
function loadCallFollowUpPage(companyId: string) {
  return loadCallFollowUpMailLogPage(companyId, "all", 1, NIGHTLY_LOGS_DEFAULT_LIMIT);
}

const LOG_TABS = ["ogf", "sms", "stock-health", "call-follow-up"] as const;

export default async function OgfLogsPage({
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
  // logs.call_follow_up_mail alone: this screen shows only the Call Follow-up Mail tab.
  const callFollowUpOnly = !hasPermission(auth.context, "settings.manage");
  const initialTab = callFollowUpOnly
    ? "call-follow-up"
    : (LOG_TABS as readonly string[]).includes(tab ?? "")
      ? (tab as string)
      : "ogf";

  const isOgfConfigured = Boolean(process.env.OGF_LOCATION_ID);
  const companyId = auth.context?.user?.companyId;

  const emptyCallFollowUp = {
    logs: [] as CallFollowUpMailLogDto[],
    pagination: { page: 1, limit: NIGHTLY_LOGS_DEFAULT_LIMIT, total: 0 },
  };
  const callFollowUp = companyId ? await loadCallFollowUpPage(companyId) : emptyCallFollowUp;

  const emptyStockHealth = {
    logs: [] as StockHealthMailLogDto[],
    pagination: { page: 1, limit: NIGHTLY_LOGS_DEFAULT_LIMIT, total: 0 },
  };
  const stockHealth =
    companyId && !callFollowUpOnly
      ? await loadStockHealthMailLogPage(companyId, 1, NIGHTLY_LOGS_DEFAULT_LIMIT)
      : emptyStockHealth;

  const [ogf, sms] = companyId && !callFollowUpOnly
    ? await Promise.all([loadOgfPage(companyId), loadSmsPage(companyId)])
    : [
        {
          logs: [] as OgfEmailLogDto[],
          pagination: {
            page: 1,
            limit: NIGHTLY_LOGS_DEFAULT_LIMIT,
            total: 0,
          },
        },
        {
          logs: [] as DailySalesSmsLogDto[],
          pagination: {
            page: 1,
            limit: NIGHTLY_LOGS_DEFAULT_LIMIT,
            total: 0,
          },
        },
      ];

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-border/70 bg-[linear-gradient(135deg,var(--dashboard-hero-start),var(--dashboard-hero-middle),var(--dashboard-hero-end))] p-6 shadow-[0_18px_40px_-28px_var(--primary)]">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_65%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.1),transparent_65%)]" />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Nightly notifications
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {callFollowUpOnly ? "Call Follow-up Mail Logs" : <>OGF &amp; Daily Sales Logs</>}
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground sm:text-base">
          {callFollowUpOnly
            ? "Review Call Follow-up Mail history. Use Resend on a failed row."
            : "Review OGF email, daily sales SMS, Stock Health mails and Call Follow-up Mail history in separate tabs. Use Resend on a failed row, or Send for date on the SMS tab when a day was missed."}
        </p>
      </section>

      <OgfLogsPageClient
        ogfConfigured={isOgfConfigured}
        ogfLogs={ogf.logs}
        ogfPagination={ogf.pagination}
        smsLogs={sms.logs}
        smsPagination={sms.pagination}
        stockHealthLogs={stockHealth.logs}
        stockHealthPagination={stockHealth.pagination}
        callFollowUpLogs={callFollowUp.logs}
        callFollowUpPagination={callFollowUp.pagination}
        initialTab={initialTab}
        callFollowUpOnly={callFollowUpOnly}
      />
    </div>
  );
}
