"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";

import {
  HEAD_CLASS,
  TABLE_CLASS,
} from "@/components/organisms/sales-budget-table-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  buildTimeline,
  checkLabelOf,
  historyStatusOf,
  searchHistory,
  type HistoryData,
  type HistoryRow,
  type HistoryTone,
} from "@/lib/discontinued-items/history";
import { PRESENT_IN_LABELS } from "@/lib/discontinued-items/purchasing-approval";
import {
  formatAppDateShort,
  formatAppDateTimeShort,
} from "@/lib/format-datetime";
import { cn } from "@/lib/utils";

const API = "/api/admin/discontinued-items/history";

const PILL_CLASS: Record<HistoryTone, string> = {
  amber: "bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300",
  violet:
    "bg-violet-500/15 text-violet-700 ring-violet-500/30 dark:text-violet-300",
  green:
    "bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300",
  sky: "bg-sky-500/15 text-sky-700 ring-sky-500/30 dark:text-sky-300",
  red: "bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300",
  grey: "bg-muted text-muted-foreground ring-border",
};

const DOT_CLASS: Record<HistoryTone, string> = {
  amber: "bg-amber-500",
  violet: "bg-violet-500",
  green: "bg-emerald-500",
  sky: "bg-sky-500",
  red: "bg-rose-500",
  grey: "bg-muted-foreground/60",
};

function Pill({ label, tone }: { label: string; tone: HistoryTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        PILL_CLASS[tone],
      )}
    >
      {label}
    </span>
  );
}

/** ERP disabled cell: the date; who clicked in the tooltip. */
function DisabledCell({
  date,
  by,
}: {
  date: string | null;
  by: string | null;
}) {
  if (!date) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={by ? `By ${by}` : undefined}>{formatAppDateShort(date)}</span>
  );
}

/** Summary strip: only the facts that have a value. */
function summaryOf(row: HistoryRow): { label: string; value: string }[] {
  const facts: { label: string; value: string | null }[] = [
    {
      label: "Max sale qty",
      value: row.maxSaleQty != null ? String(row.maxSaleQty) : null,
    },
    {
      label: "Times disabled",
      value: row.timesDisabled > 0 ? String(row.timesDisabled) : null,
    },
    {
      label: "Impressions",
      value: row.impressions != null ? row.impressions.toLocaleString() : null,
    },
    {
      label: "Clicks",
      value: row.clicks != null ? row.clicks.toLocaleString() : null,
    },
    {
      label: "Present in",
      value: row.presentIn ? PRESENT_IN_LABELS[row.presentIn] : null,
    },
  ];
  return facts.filter(
    (f): f is { label: string; value: string } => f.value != null,
  );
}

function HistoryPanel({ row }: { row: HistoryRow }) {
  const timeline = useMemo(() => buildTimeline(row), [row]);
  const status = historyStatusOf(row);
  const summary = summaryOf(row);
  return (
    // Fits the screen with its own scroll, so the table and the panel stay visible together.
    <Card className="lg:sticky lg:top-4 lg:max-h-[75vh] lg:overflow-y-auto">
      <CardContent className="space-y-4 p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold">{row.sku}</span>
            <span className="text-xs text-muted-foreground">
              Cycle {row.cycleNumber}
            </span>
            <Pill {...status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {row.productTitle ?? "—"}
          </p>
        </div>

        {summary.length > 0 && (
          <dl className="flex flex-wrap gap-2">
            {summary.map((fact) => (
              <div
                key={fact.label}
                className="rounded-md border bg-muted/40 px-2.5 py-1.5"
              >
                <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  {fact.label}
                </dt>
                <dd className="text-sm font-semibold tabular-nums">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <section>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Timeline
          </h3>
          {timeline.length === 0 ? (
            <p className="text-sm text-muted-foreground">No events yet.</p>
          ) : (
            <ol className="relative space-y-3 border-l border-border pl-4">
              {timeline.map((entry, i) => (
                <li key={`${entry.at}-${i}`} className="relative">
                  <span
                    className={cn(
                      "absolute -left-[21px] top-1.5 size-2.5 rounded-full ring-2 ring-background",
                      DOT_CLASS[entry.tone],
                    )}
                    aria-hidden
                  />
                  <p className="text-xs text-muted-foreground">
                    {entry.dateOnly
                      ? formatAppDateShort(entry.at)
                      : formatAppDateTimeShort(entry.at)}
                  </p>
                  <p className="text-sm font-medium">{entry.title}</p>
                  {entry.by && (
                    <p className="text-xs text-muted-foreground">
                      By {entry.by}
                    </p>
                  )}
                  {entry.detail && (
                    <p className="text-xs text-muted-foreground">
                      {entry.detail}
                    </p>
                  )}
                  {entry.link && (
                    <p className="text-xs text-muted-foreground">
                      Redirection link:{" "}
                      <a
                        href={entry.link}
                        target="_blank"
                        rel="noreferrer"
                        className="break-all text-primary underline"
                      >
                        {entry.link}
                      </a>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

/**
 * Manager: the full history (the "Download history" lines) — search, the table, and the selected
 * line's summary and timeline on the right. Read only.
 */
export function ItemDraftingHistory({
  active,
  reloadKey,
}: {
  active: boolean;
  reloadKey: number;
}) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);

  // Loads the first time the tab is opened, and again after a click elsewhere or Refresh.
  const wanted = active ? `${reloadKey}:${loadNonce}` : null;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || wanted === loadedKey) return;
    let live = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(API, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Failed to load history");
        if (live) {
          setData(body as HistoryData);
          setLoadedKey(wanted);
        }
      } catch (e) {
        if (live)
          setError(e instanceof Error ? e.message : "Failed to load history");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [wanted, loadedKey]);

  const rows = useMemo(
    () => searchHistory(data?.rows ?? [], query),
    [data, query],
  );
  // The first row is selected by default (and again when the selected one is filtered out).
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search
            className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search SKU or item name"
            className="pl-8"
            aria-label="Search SKU or item name"
          />
        </div>
        <span className="text-sm text-muted-foreground">
          {data ? `${rows.length} of ${data.rows.length} lines` : ""}
        </span>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => setLoadNonce((n) => n + 1)}
          disabled={loading}
        >
          {loading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
          )}
          Refresh
        </Button>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {!data && loading ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading
          history…
        </div>
      ) : data ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
          {/* One scroll box for both directions, so the left-right scroll bar is always at its bottom edge
              (the Table's own wrapper would put it under the last row). */}
          <div className="max-h-[75vh] overflow-auto rounded-md border [scrollbar-gutter:stable]">
            <Table
              className={TABLE_CLASS}
              containerClassName="overflow-visible"
            >
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  {[
                    "Item",
                    "Cycle",
                    "Present in",
                    "ERP 1 disabled",
                    "ERP 2 disabled",
                    "Draft clicked",
                    "Check",
                    "Status",
                  ].map((h) => (
                    <TableHead
                      key={h}
                      className={cn(
                        HEAD_CLASS,
                        // Item column width (SKU + item name): change min-w here and on the Item cell.
                        // Pinned left: stays in view while scrolling sideways.
                        h === "Item" && "sticky left-0 z-20 min-w-[240px] text-left",
                      )}
                    >
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      No history found for this search
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => {
                    const isSelected = row.id === selected?.id;
                    const check = checkLabelOf(row, row.attempts);
                    return (
                      <TableRow
                        key={row.id}
                        onClick={() => setSelectedId(row.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedId(row.id);
                          }
                        }}
                        tabIndex={0}
                        aria-selected={isSelected}
                        className={cn(
                          "group cursor-pointer text-xs",
                          isSelected
                            ? "bg-primary/10 hover:bg-primary/15"
                            : "hover:bg-muted/50",
                        )}
                      >
                        {/* Item: SKU above the item name, as on Purchasing Approval and Shopify Draft. */}
                        <TableCell
                          className={cn(
                            // Pinned left (solid background so scrolled cells pass under it); the
                            // ::before layer repeats the row's selected / hover shade on top of it.
                            "sticky left-0 z-[5] min-w-[240px] whitespace-normal bg-background",
                            "before:pointer-events-none before:absolute before:inset-0 before:content-['']",
                            isSelected
                              ? "border-l-2 border-l-primary before:bg-primary/10"
                              : "group-hover:before:bg-muted/50",
                          )}
                        >
                          <div className="relative">
                            <span className="font-mono text-xs">{row.sku}</span>
                            <p className="mt-0.5 text-sm leading-snug">
                              {row.productTitle ?? "-"}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          {row.cycleNumber}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {row.presentIn
                            ? PRESENT_IN_LABELS[row.presentIn]
                            : "—"}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <DisabledCell
                            date={row.erp1DisabledDate}
                            by={row.erp1DisabledBy}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <DisabledCell
                            date={row.erp2DisabledDate}
                            by={row.erp2DisabledBy}
                          />
                        </TableCell>
                        <TableCell
                          className="whitespace-nowrap"
                          title={
                            row.draftClickedBy
                              ? `By ${row.draftClickedBy}`
                              : undefined
                          }
                        >
                          {row.draftClickedDate ? (
                            formatAppDateShort(row.draftClickedDate)
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {check ? (
                            <Pill {...check} />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Pill {...historyStatusOf(row)} />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          {selected ? (
            <HistoryPanel row={selected} />
          ) : (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                No history found for this search
              </CardContent>
            </Card>
          )}
        </div>
      ) : null}
    </div>
  );
}
