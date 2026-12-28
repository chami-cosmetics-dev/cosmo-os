"use client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { notify } from "@/lib/notify";
import { getShopJson } from "@/lib/google-shops/client-data";

import type { Scan } from "@/lib/google-shops/types";
import { errorMessage } from "@/lib/google-shops/types";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

function rankBadgeClass(rank: number | null) {
  if (rank !== null && rank <= 5)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300";
  if (rank !== null && rank <= 13)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300";
  return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300";
}

function top3BadgeClass(pct: number | null) {
  if (pct !== null && pct >= 50)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300";
  if (pct !== null && pct >= 15)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300";
  return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300";
}

function formatDate(iso: string) {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  });
  const time = d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return `${date} ${time}`;
}

function monthKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
}

function normalizeText(value: string) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return `${months} months ago`;
}

export default function HeatmapsListPage({ canManage }: { canManage: boolean }) {
  const [scans, setScans] = useState<Scan[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedStore, setSelectedStore] = useState("");
  const [selectedScanIds, setSelectedScanIds] = useState(new Set<string>());
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    getShopJson<Scan[]>("scans", "Could not load scan history.")
      .then((data) => {
        if (!Array.isArray(data)) throw new Error("Google shops returned invalid scan history.");
        setScans(data);
        setLoading(false);
      })
      .catch((e) => {
        setDeleteError(e.message);
        setLoading(false);
      });
  }, []);

  const isInSelectedDateRange = (scan: Scan) => {
    if (dateFrom) {
      const from = new Date(dateFrom);
      from.setHours(0, 0, 0, 0);
      if (new Date(scan.createdAt) < from) return false;
    }
    if (dateTo) {
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);
      if (new Date(scan.createdAt) > to) return false;
    }
    return true;
  };

  const filtered = scans.filter((s) => {
    const matchesSearch =
      s.businessName.toLowerCase().includes(search.toLowerCase()) ||
      s.keyword.toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    return isInSelectedDateRange(s);
  });

  const visibleScanIds = useMemo(() => filtered.map((scan) => scan.id), [filtered]);
  const selectedVisibleCount = visibleScanIds.filter((id) => selectedScanIds.has(id)).length;
  const allVisibleSelected = visibleScanIds.length > 0 && selectedVisibleCount === visibleScanIds.length;

  const toggleScanSelection = (scanId: string) => {
    setSelectedScanIds((current) => {
      const next = new Set(current);
      if (next.has(scanId)) next.delete(scanId);
      else next.add(scanId);
      return next;
    });
  };

  const toggleVisibleSelection = () => {
    setSelectedScanIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        visibleScanIds.forEach((id) => next.delete(id));
      } else {
        visibleScanIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const deleteSelectedScans = async () => {
    const ids = Array.from(selectedScanIds);
    if (!ids.length) return;
    if (!confirm(`Delete ${ids.length} selected scan${ids.length === 1 ? "" : "s"}?`)) return;

    setDeletingSelected(true);
    setDeleteError("");
    try {
      const res = await fetch("/api/google-shops/scans", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Server error ${res.status}`);
      }
      setScans((current) => current.filter((scan) => !selectedScanIds.has(scan.id)));
      setSelectedScanIds(new Set<string>());
      notify.success("Selected scans deleted.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setDeletingSelected(false);
    }
  };

  const storeOptions = Array.from(new Set(scans.map((scan) => scan.businessName).filter(Boolean))).sort(
    (a, b) => a.localeCompare(b),
  );

  const comparisonSource = scans.filter(
    (scan) => selectedStore && scan.businessName === selectedStore && isInSelectedDateRange(scan),
  );

  const comparisonMonths = Array.from(
    new Set(comparisonSource.map((scan) => monthKey(scan.createdAt))),
  ).sort();

  const comparisonRows = Array.from(
    comparisonSource
      .reduce((map, scan) => {
        const key = normalizeText(scan.keyword);
        const row = map.get(key) ?? { keyword: scan.keyword, monthRanks: {} };
        const month = monthKey(scan.createdAt);
        const existing = row.monthRanks[month];

        // If more than one scan exists for the same keyword in a month, show the latest scan's average.
        if (!existing || new Date(scan.createdAt) > new Date(existing.createdAt)) {
          row.monthRanks[month] = {
            avgRank: scan.avgRank,
            createdAt: scan.createdAt,
            id: scan.id,
          };
        }

        map.set(key, row);
        return map;
      }, new Map<string, { keyword: string; monthRanks: Record<string, { avgRank: number | null; createdAt: string; id: string }> }>())
      .values(),
  )
    .filter((row) => comparisonMonths.length < 2 || comparisonMonths.every((month) => row.monthRanks[month]))
    .sort((a, b) => a.keyword.localeCompare(b.keyword));

  const previousComparisonMonth = comparisonMonths[comparisonMonths.length - 2];
  const lastComparisonMonth = comparisonMonths[comparisonMonths.length - 1];

  const totalScans = filtered.length;
  const rankedScans = filtered.filter((scan) => scan.avgRank !== null);
  const scansWithCoverage = filtered.filter((scan) => scan.top3Pct !== null);
  const overallAvgRank =
    rankedScans.length > 0 ? (rankedScans.reduce((s, r) => s + (r.avgRank ?? 0), 0) / rankedScans.length).toFixed(2) : "—";
  const overallTop3 =
    scansWithCoverage.length > 0 ? (scansWithCoverage.reduce((s, r) => s + (r.top3Pct ?? 0), 0) / scansWithCoverage.length).toFixed(2) : "—";

  return (
    <div className="px-2 py-4 sm:px-5">
      {/* Header */}
      <div className="flex items-center justify-between mb-7">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Scan History</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Geo-grid rank scans across all locations</p>
        </div>
        <Link
          hidden={!canManage}
          href="/dashboard/google-shops/new"
          className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors shadow-sm"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          New Scan
        </Link>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 mb-7 sm:grid-cols-3">
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
            Total Scans
          </p>
          <p className="text-3xl font-bold text-foreground">{totalScans}</p>
        </div>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">Avg Rank</p>
          <p
            className={`text-3xl font-bold ${parseFloat(overallAvgRank) <= 5
                ? "text-emerald-500"
                : parseFloat(overallAvgRank) <= 13
                  ? "text-amber-500"
                  : "text-red-500"
              }`}
          >
            {overallAvgRank}
          </p>
        </div>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
            Avg Top 3%
          </p>
          <p
            className={`text-3xl font-bold ${parseFloat(overallTop3) >= 50
                ? "text-emerald-500"
                : parseFloat(overallTop3) >= 15
                  ? "text-amber-500"
                  : "text-red-500"
              }`}
          >
            {overallTop3}%
          </p>
        </div>
      </div>

      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-7">
        <div className="flex items-center gap-4 px-6 py-5 border-b border-border bg-muted/70 flex-wrap">
          <div>
            <h2 className="text-base font-bold text-foreground">Monthly Keyword Comparison</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Average rank by keyword for the selected store and date range
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 flex-wrap justify-end">
            <label className="text-xs text-muted-foreground font-medium">Store</label>
            <select disabled={deletingSelected}
              value={selectedStore}
              onChange={(e) => setSelectedStore(e.target.value)}
              className="px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring min-w-0 bg-background text-foreground"
            >
              <option value="">Select a store</option>
              {storeOptions.map((store) => (
                <option key={store} value={store}>
                  {store}
                </option>
              ))}
            </select>
            <label className="text-xs text-muted-foreground font-medium ml-2">From</label>
            <Input disabled={deletingSelected}
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
            />
            <label className="text-xs text-muted-foreground font-medium">To</label>
            <Input disabled={deletingSelected}
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
            />
            {(dateFrom || dateTo) && (
              <Button disabled={deletingSelected} variant="ghost"
                onClick={() => {
                  setDateFrom("");
                  setDateTo("");
                }}
                className="text-xs text-muted-foreground hover:text-muted-foreground underline"
              >
                Clear
              </Button>
            )}
          </div>
        </div>

        {!selectedStore ? (
          <div className="py-12 text-center text-muted-foreground text-sm">
            Select a store to compare monthly keyword ranks.
          </div>
        ) : comparisonRows.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground text-sm">
            No scans found for this store in the selected period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[720px] border-separate border-spacing-0">
              <thead>
                <tr className="bg-card text-left">
                  <th className="sticky left-0 z-10 bg-card px-6 py-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground border-b border-r border-border min-w-80">
                    Keyword
                  </th>
                  {comparisonMonths.map((month) => (
                    <th
                      key={month}
                      className="px-5 py-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center border-b border-r border-border min-w-36"
                    >
                      {monthLabel(month)}
                    </th>
                  ))}
                  {comparisonMonths.length >= 2 && (
                    <th className="px-5 py-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center border-b border-border min-w-32">
                      Change
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => {
                  const previousRank = row.monthRanks[previousComparisonMonth]?.avgRank;
                  const lastRank = row.monthRanks[lastComparisonMonth]?.avgRank;
                  const change =
                    typeof previousRank === "number" && typeof lastRank === "number"
                      ? Number((previousRank - lastRank).toFixed(2))
                      : null;
                  const changeClass =
                    change !== null && change > 0 ? "text-emerald-600 dark:text-emerald-300" : change !== null && change < 0 ? "text-red-500" : "text-muted-foreground";

                  return (
                    <tr key={row.keyword} className="group hover:bg-sky-50/50 dark:hover:bg-sky-950/40 transition-colors">
                      <td className="sticky left-0 z-10 bg-card group-hover:bg-sky-50 dark:group-hover:bg-sky-950/40 px-6 py-4 font-semibold text-foreground min-w-80 border-b border-r border-border">
                        {row.keyword}
                      </td>
                      {comparisonMonths.map((month) => {
                        const scan = row.monthRanks[month];
                        return (
                          <td
                            key={month}
                            className="px-5 py-4 text-center border-b border-r border-border bg-card/40 group-hover:bg-sky-50/50 dark:group-hover:bg-sky-950/40"
                          >
                            {scan ? (
                              <Link
                                href={`/dashboard/google-shops/heatmap/${scan.id}`}
                                className={rankBadgeClass(scan.avgRank)}
                              >
                                {scan.avgRank}
                              </Link>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </td>
                        );
                      })}
                      {comparisonMonths.length >= 2 && (
                        <td
                          className={`px-5 py-4 text-center font-semibold border-b border-border bg-card/40 group-hover:bg-sky-50/50 dark:group-hover:bg-sky-950/40 ${changeClass}`}
                        >
                          {change === null ? "-" : change > 0 ? `+${change}` : change}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Table card */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-4 px-5 py-4 border-b border-border flex-wrap">
          <div className="relative">
            <svg
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            <Input disabled={deletingSelected}
              type="text"
              placeholder="Search by name or keyword…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 text-sm border border-border rounded-xl w-64 focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-muted-foreground font-medium">From</label>
            <Input disabled={deletingSelected}
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2 py-1.5 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
            />
            <label className="text-xs text-muted-foreground font-medium">To</label>
            <Input disabled={deletingSelected}
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2 py-1.5 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
            />
            {(dateFrom || dateTo) && (
              <Button disabled={deletingSelected} variant="ghost"
                onClick={() => {
                  setDateFrom("");
                  setDateTo("");
                }}
                className="text-xs text-muted-foreground hover:text-muted-foreground underline"
              >
                Clear
              </Button>
            )}
          </div>
          {selectedScanIds.size > 0 && (
            <Button aria-busy={deletingSelected} variant="ghost"
              hidden={!canManage}
              onClick={deleteSelectedScans}
              disabled={(deletingSelected) || (deletingSelected)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >{deletingSelected && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Delete Selected ({selectedScanIds.size})
            </Button>
          )}
          <span
            className={selectedScanIds.size > 0 ? "text-xs text-muted-foreground" : "ml-auto text-xs text-muted-foreground"}
          >
            {filtered.length} scan{filtered.length !== 1 ? "s" : ""}
          </span>
        </div>

        {deleteError && (
          <div className="px-5 py-3 border-b border-red-100 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-600 dark:text-red-300">
            {deleteError}
          </div>
        )}

        {loading ? (
          <div className="py-16 text-center text-muted-foreground text-sm">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-muted-foreground text-sm mb-3">No scans found</p>
            <Link
              hidden={!canManage}
              href="/dashboard/google-shops/new"
              className="text-sky-500 hover:text-sky-600 dark:hover:text-sky-300 text-sm font-medium"
            >
              Create your first scan →
            </Link>
          </div>
        ) : (
          <div className="w-full overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="bg-muted/80 border-b border-border text-left">
                <th className="w-12 px-5 py-3">
                  <input disabled={deletingSelected}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleVisibleSelection}
                    className="h-4 w-4 rounded border-border text-sky-500 focus:ring-ring"
                    aria-label="Select all visible scans"
                  />
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Location
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Date
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Keyword
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center">
                  Avg Rank
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center">
                  Top 3%
                </th>
                <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center">
                  Grid
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {filtered.map((scan) => (
                <tr
                  key={scan.id}
                  className={`hover:bg-sky-50/40 dark:hover:bg-sky-950/40 transition-colors group ${selectedScanIds.has(scan.id) ? "bg-sky-50/50 dark:bg-sky-950/40" : ""}`}
                >
                  <td className="px-5 py-3.5">
                    <input disabled={deletingSelected}
                      type="checkbox"
                      checked={selectedScanIds.has(scan.id)}
                      onChange={() => toggleScanSelection(scan.id)}
                      className="h-4 w-4 rounded border-border text-sky-500 focus:ring-ring"
                      aria-label={`Select scan ${scan.businessName} ${scan.keyword}`}
                    />
                  </td>
                  <td className="px-5 py-3.5">
                    <Link
                      href={`/dashboard/google-shops/heatmap/${scan.id}`}
                      className="font-semibold text-foreground group-hover:text-sky-600 transition-colors"
                    >
                      {scan.businessName}
                    </Link>
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground">
                    <div className="text-[13px]">{formatDate(scan.createdAt)}</div>
                    <div className="text-[11px] text-muted-foreground">{timeAgo(scan.createdAt)}</div>
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground">{scan.keyword}</td>
                  <td className="px-5 py-3.5 text-center">
                    <span className={rankBadgeClass(scan.avgRank)}>{scan.avgRank}</span>
                  </td>
                  <td className="px-5 py-3.5 text-center">
                    <span className={top3BadgeClass(scan.top3Pct)}>{scan.top3Pct}%</span>
                  </td>
                  <td className="px-5 py-3.5 text-center text-muted-foreground text-[13px]">
                    {scan.gridSize}×{scan.gridSize}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}

        {filtered.length > 0 && (
          <div className="px-5 py-3 border-t border-border text-[11px] text-muted-foreground">
            Showing {filtered.length} of {scans.length} scan{scans.length !== 1 ? "s" : ""}
          </div>
        )}
      </div>
    </div>
  );
}
