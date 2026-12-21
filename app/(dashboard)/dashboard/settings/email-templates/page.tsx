import Link from "next/link";
import { redirect } from "next/navigation";

import {
  EmailTemplatesSettingsForm,
  type EmailTemplateDto,
} from "@/components/molecules/email-templates-settings-form";
import { CallFollowUpMailSettingsForm } from "@/components/molecules/call-follow-up-mail-settings-form";
import { ErpSyncFailureEmailSettingsForm } from "@/components/molecules/erp-sync-failure-email-settings-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BUILTIN_EMAIL_TEMPLATES, GRN_PENDING_DAILY_KEY, RECEIVABLE_DELIVERY_PAYMENT_PENDING_DAILY_KEY } from "@/lib/email-templates/catalog";
import { prisma } from "@/lib/prisma";
import { hasAnyPermission, hasPermission, requireAnyPermission } from "@/lib/rbac";
import { ChevronLeft, Mail } from "lucide-react";
import { META_ADS_REPORT_EMAIL_KEY, normalizeMetaAdsEmailBody } from "@/lib/meta-ads/email-template";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

export const dynamic = "force-dynamic";

function mergeTemplates(
  stored: Array<{
    id: string;
    key: string;
    name: string;
    subject: string;
    bodyHtml: string;
    recipients: string;
    ccRecipients: string;
  }>,
): EmailTemplateDto[] {
  const byKey = new Map(stored.map((t) => [t.key, t]));
  const out: EmailTemplateDto[] = [];

  for (const builtin of BUILTIN_EMAIL_TEMPLATES) {
    const row = byKey.get(builtin.key);
    const forceFinanceReceivableDefaults = builtin.key === RECEIVABLE_DELIVERY_PAYMENT_PENDING_DAILY_KEY;
    out.push({
      id: row?.id ?? null,
      key: builtin.key,
      name: forceFinanceReceivableDefaults ? builtin.name : row?.name ?? builtin.name,
      subject: forceFinanceReceivableDefaults ? builtin.subject : row?.subject ?? builtin.subject,
      bodyHtml: builtin.key === META_ADS_REPORT_EMAIL_KEY ? normalizeMetaAdsEmailBody(row?.bodyHtml ?? builtin.bodyHtml) : forceFinanceReceivableDefaults ? builtin.bodyHtml : row?.bodyHtml ?? builtin.bodyHtml,
      recipients: row?.recipients ?? builtin.recipients,
      ccRecipients: row?.ccRecipients ?? builtin.ccRecipients,
      placeholders: builtin.placeholders,
      builtin: true,
      automated: Boolean(builtin.automated),
      saved: Boolean(row),
    });
    byKey.delete(builtin.key);
  }

  for (const row of byKey.values()) {
    // Match the API list: saved legacy templates must not reappear on initial load.
    if (row.key === "inventory_ageing_summary_daily") continue;
    if (row.key === META_ADS_REPORT_EMAIL_KEY && isVaultOsDeployment()) continue;
    out.push({
      id: row.id,
      key: row.key,
      name: row.name,
      subject: row.subject,
      bodyHtml: row.bodyHtml,
      recipients: row.recipients,
      ccRecipients: row.ccRecipients,
      placeholders: [],
      builtin: false,
      automated: false,
      saved: true,
    });
  }

  return out.sort((a, b) => {
    if (a.key === GRN_PENDING_DAILY_KEY) return 1;
    if (b.key === GRN_PENDING_DAILY_KEY) return -1;
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
}

export default async function EmailTemplatesSettingsPage() {
  const auth = await requireAnyPermission([
    "settings.email_templates",
    "settings.call_follow_up_mail",
  ]);
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild className="hover:bg-secondary/10">
            <Link href="/dashboard/settings">
              <ChevronLeft className="size-4" aria-hidden />
              Settings
            </Link>
          </Button>
        </div>
        <Card className="overflow-hidden border-border/70 shadow-xs">
          <CardHeader className="border-b border-border/50">
            <CardTitle>Settings</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-sm">
              Company settings are available to users with the appropriate permissions.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  const canManageEmailTemplates = hasPermission(auth.context, "settings.email_templates");
  // settings.call_follow_up_mail alone: this page shows only the Call Follow-up Mail card.
  const canManageCallFollowUpMail = hasAnyPermission(auth.context, [
    "settings.email_templates",
    "settings.call_follow_up_mail",
  ]);

  const companyId = auth.context!.user!.companyId;
  let initialTemplates: { templates: EmailTemplateDto[] } | null = null;

  if (companyId && canManageEmailTemplates) {
    const templates = await prisma.emailTemplate.findMany({
      where: { companyId },
      select: {
        id: true,
        key: true,
        name: true,
        subject: true,
        bodyHtml: true,
        recipients: true,
        ccRecipients: true,
      },
    });
    initialTemplates = { templates: mergeTemplates(templates) };
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" asChild className="hover:bg-secondary/10">
          <Link href="/dashboard/settings">
            <ChevronLeft className="size-4" aria-hidden />
            Settings
          </Link>
        </Button>
      </div>
      <section className="relative overflow-hidden rounded-2xl border border-border/70 bg-[linear-gradient(135deg,var(--dashboard-hero-start),var(--dashboard-hero-middle),var(--dashboard-hero-end))] p-5 shadow-[0_18px_40px_-28px_var(--primary)] sm:p-6">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_65%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.1),transparent_65%)]" />
        <p className="text-muted-foreground text-xs font-semibold tracking-[0.18em] uppercase">
          Communication
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight sm:text-3xl">
          <Mail className="size-5 text-muted-foreground" aria-hidden />
          Email Templates
        </h1>
        <p className="text-muted-foreground mt-2 max-w-3xl text-sm sm:text-base">
          {canManageEmailTemplates
            ? "Multiple templates per company — edit subject, To, CC, and HTML. Built-in keys power automated reports; create custom keys for other mails."
            : "Call Follow-up Mail settings."}
        </p>
      </section>
      {canManageEmailTemplates && (
        <>
          <EmailTemplatesSettingsForm
            canEdit={canManageEmailTemplates}
            initialTemplates={initialTemplates}
          />
          <ErpSyncFailureEmailSettingsForm canEdit={canManageEmailTemplates} />
        </>
      )}
      <CallFollowUpMailSettingsForm canEdit={canManageCallFollowUpMail} />
    </div>
  );
}

