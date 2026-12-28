"use client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

import type { SelectedLocation, MetricPoint, PerformanceSeries, SearchKeyword, PerformancePayload } from "@/lib/google-shops/types";
import { errorMessage, isFiniteNumber } from "@/lib/google-shops/types";

import { useState } from "react";
import LocationPicker from "./LocationPicker";

const METRICS_LABELS: Record<string, string> = {
  WEBSITE_CLICKS: "Website Clicks",
  CALL_CLICKS: "Call Clicks",
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: "Desktop Maps Views",
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: "Desktop Search Views",
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: "Mobile Maps Views",
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: "Mobile Search Views",
  BUSINESS_DIRECTION_REQUESTS: "Direction Requests",
};

const METRIC_STYLES: Record<string, { icon: string; tone: string; bar: string }> = {
  WEBSITE_CLICKS: {
    icon: "globe",
    tone: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-emerald-100 dark:ring-emerald-800/60",
    bar: "bg-emerald-500",
  },
  CALL_CLICKS: { icon: "phone", tone: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 ring-rose-100 dark:ring-rose-800/60", bar: "bg-rose-500" },
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: {
    icon: "map",
    tone: "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 ring-indigo-100 dark:ring-indigo-800/60",
    bar: "bg-indigo-500",
  },
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: {
    icon: "search",
    tone: "bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 ring-sky-100 dark:ring-sky-800/60",
    bar: "bg-sky-500",
  },
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: {
    icon: "mapPin",
    tone: "bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 ring-violet-100 dark:ring-violet-800/60",
    bar: "bg-violet-500",
  },
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: {
    icon: "smartphone",
    tone: "bg-blue-50 text-blue-700 ring-blue-100",
    bar: "bg-blue-500",
  },
  BUSINESS_DIRECTION_REQUESTS: {
    icon: "navigation",
    tone: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-amber-100 dark:ring-amber-800/60",
    bar: "bg-amber-500",
  },
};

function MetricIcon({ name }: { name: string }) {
  const common: React.SVGProps<SVGSVGElement> = {
    className: "h-4 w-4",
    fill: "none",
    viewBox: "0 0 24 24",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };

  if (name === "phone") {
    return (
      <svg {...common}>
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.35 1.9.66 2.8a2 2 0 0 1-.45 2.11L8.05 9.9a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.31 1.84.53 2.8.66A2 2 0 0 1 22 16.92Z" />
      </svg>
    );
  }
  if (name === "map") {
    return (
      <svg {...common}>
        <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z" />
        <path d="M9 3v15" />
        <path d="M15 6v15" />
      </svg>
    );
  }
  if (name === "search") {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    );
  }
  if (name === "mapPin") {
    return (
      <svg {...common}>
        <path d="M12 21s7-4.4 7-11a7 7 0 1 0-14 0c0 6.6 7 11 7 11Z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
    );
  }
  if (name === "smartphone") {
    return (
      <svg {...common}>
        <rect x="7" y="2" width="10" height="20" rx="2" />
        <path d="M11 18h2" />
      </svg>
    );
  }
  if (name === "navigation") {
    return (
      <svg {...common}>
        <path d="m12 2 7 19-7-4-7 4 7-19Z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18" />
      <path d="M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}

function sumTimeSeries(timeSeries: MetricPoint[] | undefined) {
  if (!timeSeries?.length) return 0;
  return timeSeries.reduce((acc, pt) => acc + (pt.value ?? 0), 0);
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function firstOfMonthStr() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}-01`;
}

function summarizePerformanceRows(rows: PerformanceSeries[] | null) {
  return rows
    ? rows.map((series) => {
      const metric = series.dailyMetric;
      const total = sumTimeSeries(series.timeSeries?.datedValues);
      const label = METRICS_LABELS[metric] ?? metric;
      return { metric, label, total, series: series.timeSeries?.datedValues ?? [] };
    })
    : [];
}

function percentChange(current: number, previous: number) {
  if (!previous) return current ? null : 0;
  return ((current - previous) / previous) * 100;
}

function formatChangePercent(value: number | null | undefined) {
  if (value === null || value === undefined || !isFiniteNumber(value)) return "New";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

async function fetchPerformancePayload(selectedLocation: SelectedLocation | null, startDate: string, endDate: string) {
  const [startYear, startMonth, startDay] = startDate.split("-");
  const [endYear, endMonth, endDay] = endDate.split("-");

  const params = new URLSearchParams({
    email: selectedLocation?.email ?? "",
    locationName: selectedLocation?.locationName ?? "",
    startYear,
    startMonth: String(parseInt(startMonth, 10)),
    startDay: String(parseInt(startDay, 10)),
    endYear,
    endMonth: String(parseInt(endMonth, 10)),
    endDay: String(parseInt(endDay, 10)),
  });

  const res = await fetch(`/api/google-shops/performance?${params}`);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Unknown error");
  return { rows: json.data ?? [], searchKeywords: json.searchKeywords ?? [] } as PerformancePayload;
}

export default function PerformancePage() {
  const [selectedLocation, setSelectedLocation] = useState<SelectedLocation | null>(null);
  const [startDate, setStartDate] = useState(firstOfMonthStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareStartDate, setCompareStartDate] = useState(firstOfMonthStr());
  const [compareEndDate, setCompareEndDate] = useState(todayStr());

  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<PerformanceSeries[] | null>(null);
  const [compareRows, setCompareRows] = useState<PerformanceSeries[] | null>(null);
  const [searchKeywords, setSearchKeywords] = useState<SearchKeyword[] | null>(null);
  const [error, setError] = useState("");

  async function handleFetch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setRows(null);
    setCompareRows(null);
    setSearchKeywords(null);
    setError("");

    try {
      const [periodPayload, periodComparePayload] = compareEnabled
        ? await Promise.all([
          fetchPerformancePayload(selectedLocation, startDate, endDate),
          fetchPerformancePayload(selectedLocation, compareStartDate, compareEndDate),
        ])
        : [await fetchPerformancePayload(selectedLocation, startDate, endDate), null];
      setRows(periodPayload.rows);
      setSearchKeywords(periodPayload.searchKeywords);
      setCompareRows(periodComparePayload?.rows ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  // Build summary table: one row per metric
  const summaryRows = summarizePerformanceRows(rows);
  const compareSummaryRows = summarizePerformanceRows(compareRows);
  const compareByMetric = new Map(compareSummaryRows.map((row) => [row.metric, row]));
  const comparisonRows = summaryRows.map((row) => {
    const compare = compareByMetric.get(row.metric);
    const compareTotal = compare?.total ?? 0;
    const delta = row.total - compareTotal;
    return { ...row, compareTotal, delta, changePercent: percentChange(row.total, compareTotal) };
  });
  const viewMetrics = new Set([
    "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
    "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
    "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
    "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  ]);
  const interactionMetrics = new Set(["WEBSITE_CLICKS", "CALL_CLICKS", "BUSINESS_DIRECTION_REQUESTS"]);
  const totalViews = summaryRows
    .filter((row) => viewMetrics.has(row.metric))
    .reduce((sum, row) => sum + row.total, 0);
  const totalInteractions = summaryRows
    .filter((row) => interactionMetrics.has(row.metric))
    .reduce((sum, row) => sum + row.total, 0);
  const totalTrackedActivity = totalViews + totalInteractions;
  const topMetric = [...summaryRows].sort((a, b) => b.total - a.total)[0];
  const totalSearches = (searchKeywords ?? []).reduce(
    (sum, row) => sum + (row.value || row.threshold || 0),
    0,
  );

  return (
    <div className="px-2 py-4 sm:px-5 max-w-6xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Performance Analytics</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Business Profile views and customer actions by location and date range.
          </p>
        </div>
        {summaryRows.length > 0 && (
          <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Total tracked activity
            </p>
            <p className="mt-1 text-2xl font-bold text-foreground">{totalTrackedActivity.toLocaleString()}</p>
          </div>
        )}
      </div>

      <form
        onSubmit={handleFetch}
        className="bg-card border border-border rounded-xl shadow-sm p-5 space-y-5 mb-7"
      >
        <LocationPicker value={selectedLocation} onChange={setSelectedLocation} disabled={loading} />

        <div className={`grid gap-4 ${compareEnabled ? "xl:grid-cols-2" : ""}`}>
          <div className="rounded-lg border border-border bg-muted/60 p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {compareEnabled ? "Period 1" : "Date Range"}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Start Date
                </label>
                <Input disabled={loading}
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  End Date
                </label>
                <Input disabled={loading}
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                />
              </div>
            </div>
          </div>
          {compareEnabled && (
            <div className="rounded-lg border border-border bg-muted/60 p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Period 2</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Start Date
                  </label>
                  <Input disabled={loading}
                    type="date"
                    value={compareStartDate}
                    onChange={(e) => setCompareStartDate(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    End Date
                  </label>
                  <Input disabled={loading}
                    type="date"
                    value={compareEndDate}
                    onChange={(e) => setCompareEndDate(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <input disabled={loading}
                type="checkbox"
                checked={compareEnabled}
                onChange={(e) => {
                  setCompareEnabled(e.target.checked);
                  if (!e.target.checked) setCompareRows(null);
                }}
                className="h-4 w-4 rounded border-border text-sky-600 dark:text-sky-300 focus:ring-ring"
              />
              Compare with another period
            </label>
            <p className="text-xs text-muted-foreground">
              {selectedLocation
                ? "Ready to fetch selected profile metrics."
                : "Choose a profile to fetch metrics."}
            </p>
          </div>
          <Button aria-busy={loading} variant="default"
            type="submit"
            disabled={(loading) || (loading || !selectedLocation)}
            className="bg-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-primary-foreground font-semibold px-5 py-2.5 rounded-lg text-sm transition-colors"
          >
            {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {loading ? "Fetching..." : compareEnabled ? "Compare Performance" : "Fetch Performance Data"}
          </Button>
        </div>
      </form>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-xl mb-6">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">Error</p>
          <p className="text-sm text-red-600 dark:text-red-300 mt-1">{error}</p>
        </div>
      )}

      {rows && summaryRows.length === 0 && (
        <div className="bg-card rounded-xl border border-border shadow-sm py-16 text-center">
          <p className="text-muted-foreground text-sm">No data returned for this date range.</p>
        </div>
      )}

      {summaryRows.length > 0 && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div className="bg-card rounded-xl border border-border shadow-sm px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <MetricIcon name="globe" />
                </span>
                <span className="text-xs font-semibold text-muted-foreground">Search + Maps</span>
              </div>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Total Views
              </p>
              <p className="mt-1 text-3xl font-bold text-foreground">{totalViews.toLocaleString()}</p>
            </div>
            <div className="bg-card rounded-xl border border-border shadow-sm px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-sky-600 text-white">
                  <MetricIcon name="navigation" />
                </span>
                <span className="text-xs font-semibold text-muted-foreground">Actions</span>
              </div>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Total Interactions
              </p>
              <p className="mt-1 text-3xl font-bold text-foreground">{totalInteractions.toLocaleString()}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-7">
            {summaryRows.map((row) => {
              const style = METRIC_STYLES[row.metric] ?? {
                icon: "globe",
                tone: "bg-muted text-foreground ring-slate-100",
                bar: "bg-slate-500",
              };
              const share = totalTrackedActivity ? Math.round((row.total / totalTrackedActivity) * 100) : 0;
              return (
                <div key={row.metric} className="bg-card rounded-xl border border-border shadow-sm px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1 ${style.tone}`}
                    >
                      <MetricIcon name={style.icon} />
                    </span>
                  </div>
                  <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {row.label}
                  </p>
                  <p className="mt-1 text-3xl font-bold text-foreground">{row.total.toLocaleString()}</p>
                  <div className="mt-4 h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full ${style.bar}`}
                      style={{ width: `${Math.max(4, share)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {searchKeywords && (
            <div className="mb-7 bg-card border border-border rounded-xl shadow-sm overflow-hidden">
              <div className="border-b border-border px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Searches Breakdown</h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Search terms that showed your Business Profile in Search or Maps.
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Total Searches
                    </p>
                    <p className="text-2xl font-bold text-foreground">{totalSearches.toLocaleString()}</p>
                  </div>
                </div>
              </div>
              {searchKeywords.length > 0 ? (
                <div className="max-h-80 overflow-y-auto divide-y divide-border">
                  {searchKeywords.map((row, index) => {
                    const displayValue = row.value || row.threshold || 0;
                    return (
                      <div
                        key={`${row.keyword}-${index}`}
                        className="grid grid-cols-[3rem_1fr_auto] items-center gap-3 px-5 py-3 text-sm hover:bg-muted/70"
                      >
                        <span className="text-muted-foreground font-semibold">{index + 1}.</span>
                        <span className="font-semibold text-foreground">{row.keyword}</span>
                        <span className="font-bold text-foreground">
                          {row.value ? displayValue.toLocaleString() : `< ${displayValue.toLocaleString()}`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="px-5 py-10 text-center text-sm text-muted-foreground">
                  No search terms returned for this monthly range.
                </div>
              )}
            </div>
          )}
          {compareEnabled && compareRows && (
            <div className="mb-7 bg-card border border-border rounded-xl shadow-sm overflow-hidden">
              <div className="border-b border-border px-5 py-4">
                <h2 className="text-sm font-semibold text-foreground">Period Comparison</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Period 1 is compared against Period 2.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 text-left font-semibold">Metric</th>
                      <th className="px-5 py-3 text-right font-semibold">Period 1</th>
                      <th className="px-5 py-3 text-right font-semibold">Period 2</th>
                      <th className="px-5 py-3 text-right font-semibold">Change</th>
                      <th className="px-5 py-3 text-right font-semibold">Change %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {comparisonRows.map((row) => {
                      const style = METRIC_STYLES[row.metric] ?? {
                        icon: "globe",
                        tone: "bg-muted text-foreground ring-slate-100",
                      };
                      const positive = row.delta > 0;
                      const negative = row.delta < 0;
                      return (
                        <tr key={row.metric} className="hover:bg-muted/60">
                          <td className="px-5 py-3 font-semibold text-foreground">
                            <span className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-md ring-1 ${style.tone}`}
                              >
                                <MetricIcon name={style.icon} />
                              </span>
                              {row.label}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right font-semibold text-foreground">
                            {row.total.toLocaleString()}
                          </td>
                          <td className="px-5 py-3 text-right text-muted-foreground">
                            {row.compareTotal.toLocaleString()}
                          </td>
                          <td
                            className={`px-5 py-3 text-right font-semibold ${positive ? "text-emerald-600 dark:text-emerald-300" : negative ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground"}`}
                          >
                            {row.delta > 0 ? "+" : ""}
                            {row.delta.toLocaleString()}
                          </td>
                          <td
                            className={`px-5 py-3 text-right font-semibold ${positive ? "text-emerald-600 dark:text-emerald-300" : negative ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground"}`}
                          >
                            {formatChangePercent(row.changePercent)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="bg-card border border-border rounded-xl shadow-sm overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Daily Breakdown</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {topMetric
                    ? `Top metric: ${topMetric.label} (${topMetric.total.toLocaleString()})`
                    : "Expanded daily values by metric."}
                </p>
              </div>
            </div>
            <div className="divide-y divide-border">
              {summaryRows.map((row) => {
                const style = METRIC_STYLES[row.metric] ?? {
                  icon: "globe",
                  tone: "bg-muted text-foreground ring-slate-100",
                };
                return (
                  <details key={row.metric} className="group">
                    <summary className="px-5 py-3.5 cursor-pointer text-sm font-semibold text-foreground hover:bg-muted/80 transition-colors flex justify-between items-center">
                      <span className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-md ring-1 ${style.tone}`}
                        >
                          <MetricIcon name={style.icon} />
                        </span>
                        {row.label}
                      </span>
                      <span className="text-sky-600 dark:text-sky-300 font-bold">{row.total.toLocaleString()}</span>
                    </summary>
                    <div className="border-t border-border max-h-64 overflow-y-auto bg-muted/40">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted sticky top-0">
                            <th className="px-5 py-2 text-left text-muted-foreground font-semibold uppercase tracking-wider">
                              Date
                            </th>
                            <th className="px-5 py-2 text-right text-muted-foreground font-semibold uppercase tracking-wider">
                              Value
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {row.series.map((pt, i) => {
                            const d = pt.date;
                            const dateStr = d
                              ? `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
                              : `Day ${i + 1}`;
                            return (
                              <tr key={i} className="hover:bg-card">
                                <td className="px-5 py-1.5 text-muted-foreground">{dateStr}</td>
                                <td className="px-5 py-1.5 text-right font-semibold text-foreground">
                                  {(pt.value ?? 0).toLocaleString()}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
