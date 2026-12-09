"use client";

import { createContext, useContext, useState } from "react";
import { Database, History, Sparkles } from "lucide-react";

import { DumpDownloadButton } from "@/components/molecules/dump-download-button";
import type { ReportDownloadLogRecord } from "@/lib/report-download-log";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { REPORT_DUMP_PERMISSIONS } from "@/lib/report-permissions";
import { formatAppDateTime } from "@/lib/format-datetime";

type DumpReportsPanelProps = {
  historicalYears: number[];
  permissionKeys: string[];
  recentLogs?: ReportDownloadLogRecord[];
  /** Report storage is set up, so the saved-copy download can be offered. */
  savedReports?: boolean;
};

type ReportAction = {
  href: string;
  label: string;
  permission: string;
  tone?: "emerald" | "sky" | "amber";
};

function toneClass(tone?: ReportAction["tone"]) {
  if (tone === "amber") return "bg-amber-500 hover:bg-amber-600";
  if (tone === "sky") return "bg-sky-500 hover:bg-sky-600";
  return "bg-emerald-500 hover:bg-emerald-600";
}

function formatLogTime(value: string) {
  return formatAppDateTime(value, value);
}

function yearStart(year: number) {
  return `${year}-01-01`;
}

function yearEnd(year: number) {
  return `${year}-12-31`;
}

const DumpBusyContext = createContext<{
  busyHref: string | null;
  onBusyChange: (href: string, busy: boolean) => void;
}>({ busyHref: null, onBusyChange: () => undefined });

function ReportRow({ title, subtitle, actions }: { title: string; subtitle: string; actions: ReportAction[] }) {
  const { busyHref, onBusyChange } = useContext(DumpBusyContext);
  if (actions.length === 0) return null;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-background/80 p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
      <div className="space-y-1">
        <p className="font-medium text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <DumpDownloadButton
            key={action.href}
            href={action.href}
            label={action.label}
            className={toneClass(action.tone)}
            disabled={busyHref !== null && busyHref !== action.href}
            onBusyChange={(busy) => onBusyChange(action.href, busy)}
          />
        ))}
      </div>
    </div>
  );
}

export function DumpReportsPanel({ historicalYears, permissionKeys, recentLogs = [], savedReports = false }: DumpReportsPanelProps) {
  const [busyHref, setBusyHref] = useState<string | null>(null);
  const sortedYears = [...historicalYears].sort((a, b) => a - b);
  const defaultFromYear = sortedYears[0] ?? new Date().getFullYear();
  const defaultToYear = sortedYears[sortedYears.length - 1] ?? defaultFromYear;
  const [rangeFromYear, setRangeFromYear] = useState(String(defaultFromYear));
  const [rangeToYear, setRangeToYear] = useState(String(defaultToYear));
  const onBusyChange = (href: string, busy: boolean) => setBusyHref(busy ? href : null);
  const can = (permission: string) => permissionKeys.includes(permission);
  const allowedActions = (actions: ReportAction[]) => actions.filter((action) => can(action.permission));
  const canHistoricalInvoiceItem = can(REPORT_DUMP_PERMISSIONS.historicalInvoiceItem);
  const canHistoricalInvoice = can(REPORT_DUMP_PERMISSIONS.historicalInvoice);

  const fromYearNum = Number(rangeFromYear);
  const toYearNum = Number(rangeToYear);
  const rangeValid =
    Number.isFinite(fromYearNum) &&
    Number.isFinite(toYearNum) &&
    fromYearNum <= toYearNum;
  const rangeQuery = rangeValid
    ? `range=custom&from=${yearStart(fromYearNum)}&to=${yearEnd(toYearNum)}`
    : null;
  const rangeInvoiceItemHref = rangeQuery
    ? `/api/admin/reports/orders?report=invoice-item&${rangeQuery}`
    : "";
  const rangeInvoiceHref = rangeQuery
    ? `/api/admin/reports/orders?report=invoice&${rangeQuery}`
    : "";

  const handleRangeFromChange = (value: string) => {
    setRangeFromYear(value);
    const nextFrom = Number(value);
    if (Number.isFinite(nextFrom) && nextFrom > Number(rangeToYear)) {
      setRangeToYear(value);
    }
  };

  const handleRangeToChange = (value: string) => {
    setRangeToYear(value);
    const nextTo = Number(value);
    if (Number.isFinite(nextTo) && nextTo < Number(rangeFromYear)) {
      setRangeFromYear(value);
    }
  };

  return (
    <DumpBusyContext.Provider value={{ busyHref, onBusyChange }}>
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-border/70 bg-[linear-gradient(135deg,var(--dashboard-hero-start),var(--dashboard-hero-middle),var(--dashboard-hero-end))] p-6 shadow-[0_18px_40px_-28px_var(--primary)]">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_65%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.1),transparent_65%)]" />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Reporting Hub</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Dump Reports</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground sm:text-base">
          Live export panel for contact and website invoice dumps, including current-period, warehouse, and historical year-wise files.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="border-white/40 bg-white/70 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5">
            <CardContent className="p-4">
              <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Real-time Reports</p>
              <p className="mt-2 text-2xl font-semibold">7+</p>
            </CardContent>
          </Card>
          <Card className="border-white/40 bg-white/70 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5">
            <CardContent className="p-4">
              <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Warehouse Dumps</p>
              <p className="mt-2 text-2xl font-semibold">2</p>
            </CardContent>
          </Card>
          <Card className="border-white/40 bg-white/70 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5">
            <CardContent className="p-4">
              <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Historical Years</p>
              <p className="mt-2 text-2xl font-semibold">{historicalYears.length}</p>
            </CardContent>
          </Card>
          <Card className="border-white/40 bg-white/70 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5">
            <CardContent className="p-4">
              <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Recent Logged Downloads</p>
              <p className="mt-2 text-2xl font-semibold">{recentLogs.length}</p>
            </CardContent>
          </Card>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <Card className="overflow-hidden border-border/70 shadow-xs">
          <CardHeader className="border-b border-border/50 bg-[linear-gradient(180deg,rgba(14,165,233,0.08),transparent)]">
            <CardTitle className="flex items-center gap-2 text-sky-800 dark:text-sky-200">
              <Sparkles className="size-5" />
              Real-time Data
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 p-5">
            <ReportRow
              title="Master Reports"
              subtitle="Cosmo: live orders. Vault: imported history only. Filter BUSINESS for Cosmetics or File import. Item report joins on order id."
              actions={allowedActions([
                { href: "/api/admin/reports/master-dump?report=order", label: "Order Report", permission: REPORT_DUMP_PERMISSIONS.master, tone: "amber" },
                { href: "/api/admin/reports/master-dump?report=item", label: "Item Report", permission: REPORT_DUMP_PERMISSIONS.master, tone: "amber" },
              ])}
            />
            <ReportRow
              title="Contact Number List with details"
              subtitle="Live Contact Master export: CRM profile, allocation, extra emails/phones, and loyalty fields."
              actions={allowedActions([
                { href: "/api/admin/reports/contact-dump?part=1", label: "Dump 1 (first 5,000)", permission: REPORT_DUMP_PERMISSIONS.contactListPart1, tone: "emerald" },
                { href: "/api/admin/reports/contact-dump?part=1_1", label: "Dump 1 (5,001–10,000)", permission: REPORT_DUMP_PERMISSIONS.contactListPart1_1, tone: "emerald" },
                { href: "/api/admin/reports/contact-dump?part=2", label: "Dump 1 (10,001–15,000)", permission: REPORT_DUMP_PERMISSIONS.contactListPart2, tone: "emerald" },
              ])}
            />
            <ReportRow
              title="Web-site Invoice Detail (Invoice Wise) [Last 90 Days]"
              subtitle="Invoice-wise website and manual order export for the last 90 days."
              actions={allowedActions([
                ...(savedReports
                  ? [{ href: "/api/admin/reports/orders?report=invoice&range=last-90&source=saved", label: "Fast download", permission: REPORT_DUMP_PERMISSIONS.invoice90, tone: "emerald" as const }]
                  : []),
                { href: "/api/admin/reports/orders?report=invoice&range=last-90", label: savedReports ? "Full live download" : "Dump 2", permission: REPORT_DUMP_PERMISSIONS.invoice90, tone: "sky" },
              ])}
            />
            <ReportRow
              title="Web-site Invoice Item Detail (Invoice/Item Wise) [Last 90 Days]"
              subtitle="Line-item level export for the last 90 days."
              actions={allowedActions([{ href: "/api/admin/reports/orders?report=invoice-item&range=last-90", label: "Dump 3", permission: REPORT_DUMP_PERMISSIONS.invoiceItem90, tone: "sky" }])}
            />
            <ReportRow
              title="Contact Number with Last Purchased Date"
              subtitle="Contact list with primary plus extra emails/phones, latest purchase date, and recent merchant."
              actions={allowedActions([{ href: "/api/admin/reports/contacts?report=last-purchased", label: "Dump 4", permission: REPORT_DUMP_PERMISSIONS.contactLastPurchased, tone: "sky" }])}
            />
            <ReportRow
              title="Contact Number Log Details"
              subtitle="Contact create/update log with extra emails/phones and latest purchase date."
              actions={allowedActions([{ href: "/api/admin/reports/contacts?report=log", label: "Dump 5", permission: REPORT_DUMP_PERMISSIONS.contactLog, tone: "sky" }])}
            />
            <ReportRow
              title="Loyalty Customer List"
              subtitle="Purchasers and assigned loyalty contacts, with tier and outreach status."
              actions={allowedActions([{ href: "/api/admin/reports/contacts?report=loyalty", label: "Loyalty Customers", permission: REPORT_DUMP_PERMISSIONS.loyaltyCustomers, tone: "amber" }])}
            />
            <ReportRow
              title="Full contact dump"
              subtitle="All Contact Master records with the same columns as Dump 1."
              actions={allowedActions([{ href: "/api/admin/reports/contact-dump?part=all", label: "Download All", permission: REPORT_DUMP_PERMISSIONS.contactListAll, tone: "sky" }])}
            />
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="overflow-hidden border-border/70 shadow-xs">
            <CardHeader className="border-b border-border/50 bg-[linear-gradient(180deg,rgba(245,158,11,0.10),transparent)]">
              <CardTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                <Database className="size-5" />
                Warehoused Data
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-5">
              <ReportRow
                title="Web-site Invoice Detail (Invoice Wise 360 Days) [Processed Up to Last Day]"
                subtitle="Invoice-wise warehouse export for the last 360 days ending yesterday."
                actions={allowedActions([{ href: "/api/admin/reports/orders?report=invoice&range=warehouse-360", label: "Dump 1", permission: REPORT_DUMP_PERMISSIONS.warehouseInvoice, tone: "sky" }])}
              />
              <ReportRow
                title="Web-site Invoice Item Detail (Invoice Wise) [Processed Up to Last Day]"
                subtitle="Invoice item warehouse export for the last 360 days ending yesterday."
                actions={allowedActions([
                  ...(savedReports
                    ? [{ href: "/api/admin/reports/orders?report=invoice-item&range=warehouse-360&source=saved", label: "Fast download", permission: REPORT_DUMP_PERMISSIONS.warehouseInvoiceItem, tone: "emerald" as const }]
                    : []),
                  { href: "/api/admin/reports/orders?report=invoice-item&range=warehouse-360", label: savedReports ? "Full live download" : "Dump 3", permission: REPORT_DUMP_PERMISSIONS.warehouseInvoiceItem, tone: "sky" },
                ])}
              />
            </CardContent>
          </Card>

          <Card className="overflow-hidden border-border/70 shadow-xs">
            <CardHeader className="border-b border-border/50 bg-[linear-gradient(180deg,rgba(251,191,36,0.10),transparent)]">
              <CardTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                <History className="size-5" />
                All-time Historical Data
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 p-5">
              {(canHistoricalInvoiceItem || canHistoricalInvoice) && sortedYears.length > 0 ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-background/80 p-4">
                  <div className="space-y-1">
                    <p className="font-medium text-foreground">Date range download</p>
                    <p className="text-sm text-muted-foreground">
                      Pick From / To years (example 2019–{defaultToYear}) and download one combined file.
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
                    <div className="flex flex-wrap gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="historical-from-year" className="text-xs font-medium text-muted-foreground">
                          From year
                        </label>
                        <Select value={rangeFromYear} onValueChange={handleRangeFromChange}>
                          <SelectTrigger
                            id="historical-from-year"
                            className="w-[8.5rem]"
                            aria-label="From year"
                          >
                            <SelectValue placeholder="From" />
                          </SelectTrigger>
                          <SelectContent>
                            {sortedYears.map((year) => (
                              <SelectItem key={`from-${year}`} value={String(year)}>
                                {year}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="historical-to-year" className="text-xs font-medium text-muted-foreground">
                          To year
                        </label>
                        <Select value={rangeToYear} onValueChange={handleRangeToChange}>
                          <SelectTrigger
                            id="historical-to-year"
                            className="w-[8.5rem]"
                            aria-label="To year"
                          >
                            <SelectValue placeholder="To" />
                          </SelectTrigger>
                          <SelectContent>
                            {sortedYears.map((year) => (
                              <SelectItem key={`to-${year}`} value={String(year)}>
                                {year}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canHistoricalInvoiceItem && rangeInvoiceItemHref ? (
                        <DumpDownloadButton
                          href={rangeInvoiceItemHref}
                          label={`Invoice Item Details (${fromYearNum}–${toYearNum})`}
                          className="bg-sky-500 hover:bg-sky-600"
                          disabled={busyHref !== null && busyHref !== rangeInvoiceItemHref}
                          onBusyChange={(busy) => onBusyChange(rangeInvoiceItemHref, busy)}
                        />
                      ) : null}
                      {canHistoricalInvoice && rangeInvoiceHref ? (
                        <DumpDownloadButton
                          href={rangeInvoiceHref}
                          label={`Invoice Details (${fromYearNum}–${toYearNum})`}
                          className="bg-amber-500 hover:bg-amber-600"
                          disabled={busyHref !== null && busyHref !== rangeInvoiceHref}
                          onBusyChange={(busy) => onBusyChange(rangeInvoiceHref, busy)}
                        />
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
              {historicalYears.map((year) => {
                const historicalQuery = `range=custom&from=${yearStart(year)}&to=${yearEnd(year)}`;
                const historicalInvoiceItemHref = `/api/admin/reports/orders?report=invoice-item&${historicalQuery}`;
                const historicalInvoiceHref = `/api/admin/reports/orders?report=invoice&${historicalQuery}`;
                return (
                  <div key={year} className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-background/80 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <p className="font-medium text-foreground">Data {year}</p>
                    <div className="flex flex-wrap gap-2">
                      {canHistoricalInvoiceItem && (
                        <DumpDownloadButton
                          href={historicalInvoiceItemHref}
                          label="Invoice Item Details"
                          className="bg-sky-500 hover:bg-sky-600"
                          disabled={busyHref !== null && busyHref !== historicalInvoiceItemHref}
                          onBusyChange={(busy) => onBusyChange(historicalInvoiceItemHref, busy)}
                        />
                      )}
                      {canHistoricalInvoice && (
                        <DumpDownloadButton
                          href={historicalInvoiceHref}
                          label="Invoice Details"
                          className="bg-amber-500 hover:bg-amber-600"
                          disabled={busyHref !== null && busyHref !== historicalInvoiceHref}
                          onBusyChange={(busy) => onBusyChange(historicalInvoiceHref, busy)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
              <div className="rounded-2xl border border-border/70 bg-background/70 p-4 text-sm text-muted-foreground">
                Year-by-year files use calendar-year ranges and include Adapt history plus live Cosmo orders.
                Range download uses the same API with From–To spanning every selected year in one file.
                Overlapping 2026 rows can appear in both sources — use the data_source column to tell them apart.
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="overflow-hidden border-border/70 shadow-xs">
        <CardHeader className="border-b border-border/50">
          <CardTitle>Recent Download History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {recentLogs.length === 0 ? (
            <div className="p-6 text-sm text-muted-foreground">No report downloads have been logged yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-muted/40 text-left text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">User</th>
                    <th className="px-4 py-3 font-medium">Report</th>
                    <th className="px-4 py-3 font-medium">File</th>
                    <th className="px-4 py-3 font-medium">Filters</th>
                    <th className="px-4 py-3 font-medium">Downloaded At</th>
                  </tr>
                </thead>
                <tbody>
                  {recentLogs.map((log) => (
                    <tr key={log.id} className="border-t border-border/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{log.userName ?? "Unknown user"}</div>
                        <div className="text-xs text-muted-foreground">{log.userEmail ?? log.userId ?? "No user id"}</div>
                      </td>
                      <td className="px-4 py-3 text-foreground">{log.reportLabel}</td>
                      <td className="px-4 py-3 text-muted-foreground">{log.fileName}</td>
                      <td className="px-4 py-3 text-muted-foreground">{log.filters ?? "-"}</td>
                      <td className="px-4 py-3 text-muted-foreground">{formatLogTime(log.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
    </DumpBusyContext.Provider>
  );
}
