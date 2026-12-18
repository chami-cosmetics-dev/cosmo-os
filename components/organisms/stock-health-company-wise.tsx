"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";

import { downloadFile, HEAD_CLASS, TABLE_CLASS } from "@/components/organisms/sales-budget-table-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAppIsoDateTime } from "@/lib/format-datetime";
import { notify } from "@/lib/notify";
import {
  COMPANY_WISE_GROUPS,
  COMPANY_WISE_OUT_OF_STOCK_GROUPS,
  COMPANY_WISE_PASS_FAIL_NOTE,
  COMPANY_WISE_PRIORITY_KEY,
  COMPANY_WISE_PRIORITY_SHORT,
  COMPANY_WISE_ZERO_STOCK_NOTE,
  companyWisePriorities,
  companyWiseShowsType,
  companyWiseTotal,
  EMPTY_COMPANY_WISE_COUNTS,
  type CompanyWiseBand,
  type CompanyWiseGroup,
  type CompanyWiseLocation,
} from "@/lib/stock-health/company-wise";
import { formatMailNumber, formatMailPercent } from "@/lib/stock-health/summary-mail-html";
import { cn } from "@/lib/utils";

/** The mail's column colours in the screen's dark style (as the ROP Status card). */
const BANDS: Record<CompanyWiseBand, { head: string; cell: string; pct: string; edge: string }> = {
  pass: {
    head: "bg-emerald-500/25 text-emerald-900 dark:text-emerald-100",
    cell: "bg-emerald-500/[0.07] font-medium text-emerald-700 dark:text-emerald-300",
    pct: "bg-emerald-500/[0.07] text-emerald-700/75 dark:text-emerald-300/75",
    edge: "border-l-2 border-l-emerald-500/60",
  },
  fail: {
    head: "bg-rose-500/25 text-rose-900 dark:text-rose-100",
    cell: "bg-rose-500/[0.07] font-medium text-rose-700 dark:text-rose-300",
    pct: "bg-rose-500/[0.07] text-rose-700/75 dark:text-rose-300/75",
    edge: "border-l-2 border-l-rose-500/60",
  },
  noRopWithStock: {
    head: "bg-amber-500/25 text-amber-900 dark:text-amber-100",
    cell: "bg-amber-500/[0.07] font-medium text-amber-700 dark:text-amber-300",
    pct: "bg-amber-500/[0.07] text-amber-700/75 dark:text-amber-300/75",
    edge: "border-l-2 border-l-amber-500/60",
  },
  noRopNoStock: {
    head: "bg-slate-500/25 text-slate-900 dark:text-slate-100",
    cell: "bg-slate-500/[0.07] font-medium",
    pct: "bg-slate-500/[0.07] text-muted-foreground",
    edge: "border-l-2 border-l-slate-500/60",
  },
  total: {
    head: "bg-sky-500/25 text-sky-900 dark:text-sky-100",
    cell: "bg-sky-500/10 font-bold",
    pct: "bg-sky-500/10",
    edge: "border-l-2 border-l-sky-500/60",
  },
  zeroStock: {
    head: "bg-orange-500/25 text-orange-900 dark:text-orange-100",
    cell: "bg-orange-500/[0.07] font-medium text-orange-700 dark:text-orange-300",
    pct: "bg-orange-500/[0.07] text-orange-700/75 dark:text-orange-300/75",
    edge: "border-l-2 border-l-orange-500/60",
  },
};

const NUM = "whitespace-nowrap px-2 text-right tabular-nums";
/** Type and Location stay on the left while the table scrolls sideways. */
const STICKY_TYPE = "sticky left-0 z-20 w-[62px] min-w-[62px] max-w-[62px] px-2 bg-card";
const STICKY_LOCATION = "sticky left-[64px] z-20 min-w-[130px] bg-card shadow-[2px_0_0_0_var(--border)]";

/**
 * The mail's two Company Wise tables as one: Company Wise groups, Company Total, then the Out of
 * Stock table's 0' Stock and 0' Stock % (its Grand Total is the same column as Company Wise's).
 */
const BEFORE_COMPANY_TOTAL: CompanyWiseGroup[] = COMPANY_WISE_GROUPS;
const AFTER_COMPANY_TOTAL: CompanyWiseGroup[] = COMPANY_WISE_OUT_OF_STOCK_GROUPS.filter((g) => g.band !== "total");

const cellText = (g: CompanyWiseGroup, c = EMPTY_COMPANY_WISE_COUNTS) =>
  g.pct ? formatMailPercent(g.count(c), c.total) : formatMailNumber(g.count(c));

/** The combined table (no data loading — also rendered by the mail comparison test). */
export function CompanyWiseTable({ locations }: { locations: CompanyWiseLocation[] }) {
  const priorities = useMemo(() => companyWisePriorities(locations), [locations]);
  const showType = companyWiseShowsType(locations);
  const stickyLocation = cn(STICKY_LOCATION, !showType && "left-0");
  const subs = (g: CompanyWiseGroup) => (g.only ? priorities.filter((p) => g.only!.includes(p)) : priorities);

  const groupHead = (g: CompanyWiseGroup) => (
    <TableHead
      key={g.label}
      colSpan={subs(g).length}
      className={cn(HEAD_CLASS, BANDS[g.band].head, BANDS[g.band].edge, subs(g).length === 1 && "w-[64px]")}
    >
      {g.label}
    </TableHead>
  );
  const priorityHeads = (g: CompanyWiseGroup) =>
    subs(g).map((p, i) => (
      <TableHead
        key={`${g.label}:${p}`}
        className={cn(HEAD_CLASS, BANDS[g.band].head, i === 0 && BANDS[g.band].edge, "text-[11px]")}
      >
        {COMPANY_WISE_PRIORITY_SHORT[p]}
      </TableHead>
    ));
  const cells = (loc: CompanyWiseLocation, g: CompanyWiseGroup) =>
    subs(g).map((p, i) => (
      <TableCell
        key={`${g.label}:${p}`}
        className={cn(NUM, g.pct ? BANDS[g.band].pct : BANDS[g.band].cell, i === 0 && BANDS[g.band].edge)}
      >
        {cellText(g, loc.byPriority[p] ?? EMPTY_COMPANY_WISE_COUNTS)}
      </TableCell>
    ));

  return (
    <Table className={cn(TABLE_CLASS, "w-max min-w-full")}>
      <TableHeader>
        <TableRow>
          {showType ? (
            <TableHead rowSpan={2} className={cn(HEAD_CLASS, STICKY_TYPE, "z-30 bg-muted")}>
              Type
            </TableHead>
          ) : null}
          <TableHead rowSpan={2} className={cn(HEAD_CLASS, stickyLocation, "z-30 bg-muted")}>
            Location
          </TableHead>
          {BEFORE_COMPANY_TOTAL.map(groupHead)}
          <TableHead rowSpan={2} className={cn(HEAD_CLASS, BANDS.total.head, "border-x-2 border-x-sky-500/60 w-[72px]")}>
            Company Total
          </TableHead>
          {AFTER_COMPANY_TOTAL.map(groupHead)}
        </TableRow>
        <TableRow>
          {BEFORE_COMPANY_TOTAL.flatMap(priorityHeads)}
          {AFTER_COMPANY_TOTAL.flatMap(priorityHeads)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {locations.map((loc, i) => {
          const first = i === 0 || locations[i - 1].type !== loc.type;
          const span = locations.filter((l) => l.type === loc.type).length;
          return (
            <TableRow key={`${loc.type}:${loc.label}`} className="hover:bg-transparent">
              {first && showType ? (
                <TableCell rowSpan={span} className={cn(STICKY_TYPE, "align-middle font-semibold")}>
                  {loc.type}
                </TableCell>
              ) : null}
              <TableCell className={cn(stickyLocation, "whitespace-nowrap")}>{loc.label}</TableCell>
              {BEFORE_COMPANY_TOTAL.flatMap((g) => cells(loc, g))}
              <TableCell className={cn(NUM, BANDS.total.head, "border-x-2 border-x-sky-500/60 font-bold")}>
                {formatMailNumber(companyWiseTotal(loc, priorities))}
              </TableCell>
              {AFTER_COMPANY_TOTAL.flatMap((g) => cells(loc, g))}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * Stock Health → Summary: "Stock Availability Status - Company Wise" — the Monday Stock
 * Availability Status mail's two Company Wise tables in one, from the same data (the active
 * Shop Stock Status locations).
 */
export function StockHealthCompanyWiseCard({
  reloadKey = 0,
  onRefreshed,
}: {
  /** Bump to reload (after another Summary card's Refresh rebuilt the ERP data). */
  reloadKey?: number;
  /** Called after Refresh rebuilt the ERP data, so the whole Summary tab reloads. */
  onRefreshed?: () => void;
}) {
  const [data, setData] = useState<{ fetchedAt: string; locations: CompanyWiseLocation[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/purchasing/stock-health/company-wise${refresh ? "?refresh=1" : ""}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to load Company Wise");
      setData(body);
      return true;
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to load Company Wise");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load, reloadKey]);

  const downloadBreakdown = async () => {
    setDownloading(true);
    try {
      await downloadFile("/api/admin/purchasing/stock-health/company-wise/export", "shop-stock-status.xlsx");
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Company Wise - ROP Status</CardTitle>
          <p className="text-xs text-muted-foreground">
            {data
              ? `Live ERP stock vs OSF ROP per Shop Stock Status location (website drafts with no stock left out) as of ${formatAppIsoDateTime(data.fetchedAt)}.`
              : "Per shop and online company, by priority."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Per Common SKU and location: the same file as Shop Stock Status "Export (SHOP + ONLINE)". */}
          <Button variant="outline" size="sm" onClick={() => void downloadBreakdown()} disabled={downloading || loading}>
            {downloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            {downloading ? "Preparing…" : "Download breakdown"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(true).then((ok) => ok && onRefreshed?.())}
            disabled={loading}
          >
            <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
            {loading ? "Loading ERP stock…" : "Refresh"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {!data ? (
          <div className="flex h-32 items-center justify-center rounded-md border">
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : (
              <span className="text-sm text-muted-foreground">No data.</span>
            )}
          </div>
        ) : data.locations.length === 0 ? (
          <p className="rounded-md border p-4 text-sm text-muted-foreground">
            No Shop Stock Status locations are switched on.
          </p>
        ) : (
          <div className={cn("overflow-x-auto rounded-md border", loading && "opacity-60")}>
            <CompanyWiseTable locations={data.locations} />
          </div>
        )}
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>{COMPANY_WISE_PRIORITY_KEY}</p>
          <p>{COMPANY_WISE_PASS_FAIL_NOTE}</p>
          <p>{COMPANY_WISE_ZERO_STOCK_NOTE}</p>
        </div>
      </CardContent>
    </Card>
  );
}
