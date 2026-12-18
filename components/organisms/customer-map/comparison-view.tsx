"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CalendarRange, Loader2, MapPinned } from "lucide-react";

import { Segmented, todayIso } from "@/components/organisms/customer-map/filter-controls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { CustomerMapResult } from "@/lib/customer-map/calc";
import {
  changeBetween,
  loyaltyShare,
  periodTotals,
  topDistrictComparison,
  type Change,
  type Period,
  type SalesIncluded,
} from "@/lib/customer-map/compare";
import { cn } from "@/lib/utils";

const SALES_OPTIONS: Array<{ value: SalesIncluded; label: string }> = [
  { value: "all", label: "Online + Shop" },
  { value: "online", label: "Online only" },
];

type Periods = { a: Period; b: Period };

const EMPTY_PERIODS: Periods = { a: { from: "", to: "" }, b: { from: "", to: "" } };

async function loadPeriod(period: Period, signal: AbortSignal): Promise<CustomerMapResult> {
  const params = new URLSearchParams({
    loyalty: "all",
    from: period.from,
    to: period.to,
    history: "1",
  });
  const res = await fetch(`/api/admin/customer-analysis/customer-map?${params}`, { signal });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? "Could not load the comparison.");
  return body as CustomerMapResult;
}

const percentText = (value: number) => `${Math.abs(value).toFixed(1)}%`;
const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toLocaleString()}`;

function tone(direction: Change["direction"]) {
  if (direction === "down") return "text-red-600 dark:text-red-400";
  if (direction === "same") return "text-muted-foreground";
  return "text-emerald-600 dark:text-emerald-400";
}

function Arrow({ direction }: { direction: Change["direction"] }) {
  if (direction === "same") return null;
  const Icon = direction === "down" ? ArrowDown : ArrowUp;
  return <Icon className="size-3.5 shrink-0" aria-hidden />;
}

/** The green or red pill used on the cards and the district rows. */
function ChangeChip({
  direction,
  className,
  children,
}: {
  direction: Change["direction"];
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold tabular-nums",
        tone(direction),
        direction === "down" ? "bg-red-500/10" : direction === "same" ? "bg-muted" : "bg-emerald-500/10",
        className,
      )}
    >
      <Arrow direction={direction} />
      {children}
    </span>
  );
}

function CompareCard({
  title,
  a,
  b,
  direction,
  changeText,
}: {
  title: string;
  a: string;
  b: string;
  direction: Change["direction"];
  changeText: string;
}) {
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-5">
        <CardTitle className="text-muted-foreground text-sm font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-5">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
          {[
            ["Period A", a],
            ["Period B", b],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-muted-foreground text-xs">{label}</p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
            </div>
          ))}
        </div>
        <ChangeChip direction={direction}>{changeText}</ChangeChip>
      </CardContent>
    </Card>
  );
}

function countChangeText(change: Change) {
  if (change.direction === "same") return "no change";
  if (change.percent === null) return `new, ${signed(change.difference)}`;
  return `${percentText(change.percent)}, ${signed(change.difference)}`;
}

const percentOf = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

/** A change between two percentages, compared at the one decimal shown (never "up 0.0 pts"). */
function pointsChange(a: number, b: number, customersA: number) {
  const points = Math.round((b - a) * 10) / 10;
  const direction: Change["direction"] =
    customersA === 0 ? "new" : points > 0 ? "up" : points < 0 ? "down" : "same";
  const text =
    direction === "new" ? "new" : direction === "same" ? "no change" : `${Math.abs(points).toFixed(1)} pts`;
  return { direction, text };
}

function PeriodInputs({
  label,
  period,
  onChange,
}: {
  label: string;
  period: Period;
  onChange: (period: Period) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-muted-foreground text-xs font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="date"
          aria-label={`${label} start date`}
          value={period.from}
          max={period.to || todayIso()}
          onChange={(event) => onChange({ ...period, from: event.target.value })}
          className="h-9 w-40"
        />
        <span className="text-muted-foreground text-sm">to</span>
        <Input
          type="date"
          aria-label={`${label} end date`}
          value={period.to}
          min={period.from || undefined}
          max={todayIso()}
          onChange={(event) => onChange({ ...period, to: event.target.value })}
          className="h-9 w-40"
        />
      </div>
    </div>
  );
}

const samePeriods = (x: Periods, y: Periods) =>
  x.a.from === y.a.from && x.a.to === y.a.to && x.b.from === y.b.from && x.b.to === y.b.to;

export function ComparisonView() {
  const [draft, setDraft] = useState<Periods>(EMPTY_PERIODS);
  // Null until the first Apply: nothing is loaded before the dates are chosen. A new object
  // on every Apply, so applying again after an error reloads.
  const [applied, setApplied] = useState<Periods | null>(null);
  const [sales, setSales] = useState<SalesIncluded>("all");
  const [data, setData] = useState<{ a: CustomerMapResult; b: CustomerMapResult } | null>(null);
  const [answered, setAnswered] = useState<{ periods: Periods; error: string | null } | null>(null);

  const loading = applied !== null && answered?.periods !== applied;
  const error = loading ? null : (answered?.error ?? null);

  useEffect(() => {
    if (!applied) return;
    const controller = new AbortController();
    Promise.all([
      loadPeriod(applied.a, controller.signal),
      loadPeriod(applied.b, controller.signal),
    ])
      .then(([a, b]) => {
        setData({ a, b });
        setAnswered({ periods: applied, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setData(null);
        setAnswered({
          periods: applied,
          error: err instanceof Error ? err.message : "Could not load the comparison.",
        });
      });
    return () => controller.abort();
  }, [applied]);

  const incomplete = [draft.a, draft.b].some((p) => !p.from || !p.to);
  const backwards = [draft.a, draft.b].some((p) => p.from && p.to && p.from > p.to);
  const dirty = !applied || !samePeriods(draft, applied);
  const untouched = samePeriods(draft, EMPTY_PERIODS);
  const isDefault = sales === "all" && !applied && untouched;

  const clearFilters = () => {
    setSales("all");
    setDraft(EMPTY_PERIODS);
    setApplied(null);
    setData(null);
    setAnswered(null);
  };

  const totalsA = data ? periodTotals(data.a, sales) : null;
  const totalsB = data ? periodTotals(data.b, sales) : null;
  const empty = totalsA?.customers === 0 && totalsB?.customers === 0;
  const rows = data ? topDistrictComparison(data.a, data.b, sales) : [];
  const scale = Math.max(1, ...rows.flatMap((row) => [row.a, row.b]));

  const buyersA = data?.a.buyers[sales];
  const buyersB = data?.b.buyers[sales];
  let buyerCards = null;
  if (totalsA && totalsB && buyersA && buyersB) {
    const fresh = changeBetween(buyersA.newCustomers, buyersB.newCustomers);
    const returning = changeBetween(buyersA.existingCustomers, buyersB.existingCustomers);
    const rateA = percentOf(buyersA.repeatCustomers, totalsA.customers);
    const rateB = percentOf(buyersB.repeatCustomers, totalsB.customers);
    const rate = pointsChange(rateA, rateB, totalsA.customers);
    buyerCards = (
      <>
        <CompareCard
          title="New customers"
          a={buyersA.newCustomers.toLocaleString()}
          b={buyersB.newCustomers.toLocaleString()}
          direction={fresh.direction}
          changeText={countChangeText(fresh)}
        />
        <CompareCard
          title="Existing customers"
          a={buyersA.existingCustomers.toLocaleString()}
          b={buyersB.existingCustomers.toLocaleString()}
          direction={returning.direction}
          changeText={countChangeText(returning)}
        />
        <CompareCard
          title="Repeat purchase rate"
          a={`${rateA.toFixed(1)}%`}
          b={`${rateB.toFixed(1)}%`}
          direction={rate.direction}
          changeText={rate.text}
        />
      </>
    );
  }

  let cards = null;
  if (totalsA && totalsB) {
    const unique = changeBetween(totalsA.customers, totalsB.customers);
    const loyal = changeBetween(totalsA.loyaltyCustomers, totalsB.loyaltyCustomers);
    const shareA = loyaltyShare(totalsA);
    const shareB = loyaltyShare(totalsB);
    const share = pointsChange(shareA, shareB, totalsA.customers);
    cards = (
      <>
        <CompareCard
          title="Unique customers"
          a={totalsA.customers.toLocaleString()}
          b={totalsB.customers.toLocaleString()}
          direction={unique.direction}
          changeText={countChangeText(unique)}
        />
        <CompareCard
          title="Loyalty customers"
          a={totalsA.loyaltyCustomers.toLocaleString()}
          b={totalsB.loyaltyCustomers.toLocaleString()}
          direction={loyal.direction}
          changeText={countChangeText(loyal)}
        />
        <CompareCard
          title="Loyalty share"
          a={`${shareA.toFixed(1)}%`}
          b={`${shareB.toFixed(1)}%`}
          direction={share.direction}
          changeText={share.text}
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      <Card className="relative overflow-hidden py-4">
        {loading ? (
          <div
            className="bg-primary/20 absolute inset-x-0 top-0 h-1"
            role="progressbar"
            aria-label="Loading"
          >
            <div className="bg-primary h-full w-1/3 animate-pulse rounded-full" />
          </div>
        ) : null}
        <CardContent className="flex flex-wrap items-end gap-x-8 gap-y-4 px-5">
          <PeriodInputs
            label="Period A"
            period={draft.a}
            onChange={(a) => setDraft((cur) => ({ ...cur, a }))}
          />
          <PeriodInputs
            label="Period B"
            period={draft.b}
            onChange={(b) => setDraft((cur) => ({ ...cur, b }))}
          />
          <Segmented label="Sales included" options={SALES_OPTIONS} value={sales} onChange={setSales} />
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="sm"
              className="h-9"
              onClick={() => setApplied({ ...draft })}
              disabled={incomplete || backwards || loading || (!dirty && !error)}
            >
              {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Apply
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9"
              onClick={clearFilters}
              disabled={isDefault}
            >
              Clear filters
            </Button>
          </div>
          {!untouched && (incomplete || backwards) ? (
            <p className="text-destructive w-full text-xs">
              {incomplete
                ? "Both periods need a start and an end date."
                : "Each period's start date must be on or before its end date."}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {error ? (
        <Card className="border-destructive/40 py-4">
          <CardContent className="px-5 text-sm">
            <p className="text-destructive font-medium">{error}</p>
          </CardContent>
        </Card>
      ) : null}

      {!applied ? (
        <Card className="py-5">
          <CardContent className="text-muted-foreground flex min-h-48 flex-col items-center justify-center gap-2 px-5 text-center text-sm">
            <CalendarRange className="size-8 opacity-60" />
            <p>Select the dates to compare, then click Apply.</p>
          </CardContent>
        </Card>
      ) : loading && !data ? (
        <div className="space-y-5" role="status" aria-label="Loading the comparison">
          <div className="grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[148px] rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : empty ? (
        <Card className="py-5">
          <CardContent className="text-muted-foreground flex min-h-48 flex-col items-center justify-center gap-2 px-5 text-center text-sm">
            <MapPinned className="size-8 opacity-60" />
            <p>No customers found in either period.</p>
            <p className="text-xs">Try different dates.</p>
          </CardContent>
        </Card>
      ) : data ? (
        <div className={cn("space-y-5 transition-opacity", loading && "opacity-50")}>
          <div className="grid gap-4 sm:grid-cols-3">{cards}</div>
          <div className="grid gap-4 sm:grid-cols-3">{buyerCards}</div>

          <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-xs">
            <li>Unique customers: different people, not orders. Each is counted once per period.</li>
            <li>New: first recorded purchase is in that period. Existing: had bought before it started.</li>
            <li>Repeat purchase rate: customers who bought two or more times within the period.</li>
            <li>Someone who bought in both periods is counted in both, so the change is not new customers.</li>
            <li>Loyalty: buyers in that period who are Gold or Platinum today.</li>
            <li>Only completed purchases count. Error Number and staff sales are left out.</li>
            <li>District numbers may not add up to the total: some people buy in more than one, some in none.</li>
          </ul>

          <Card className="gap-3 py-5">
            <CardHeader className="px-5">
              <CardTitle className="text-base">Top 10 districts, Period A vs Period B</CardTitle>
              <div className="text-muted-foreground flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5">
                  <span className="bg-muted-foreground/60 size-3 rounded-full" aria-hidden />
                  Period A
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="bg-primary size-3 rounded-full" aria-hidden />
                  Period B
                </span>
              </div>
            </CardHeader>
            <CardContent className="px-5">
              {rows.length === 0 ? (
                <p className="text-muted-foreground py-6 text-center text-sm">
                  No districts to rank for Period B.
                </p>
              ) : (
                <ol className="divide-border divide-y">
                  {rows.map((row, index) => {
                    const change = changeBetween(row.a, row.b);
                    return (
                      <li key={row.district} className="flex items-center gap-3 py-3 sm:gap-5">
                        <span className="text-muted-foreground w-6 shrink-0 text-sm tabular-nums">
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="block truncate text-sm font-medium">{row.district}</span>
                          {[
                            { value: row.a, color: "bg-muted-foreground/60" },
                            { value: row.b, color: "bg-primary" },
                          ].map((bar) => (
                            <span key={bar.color} className="bg-muted block h-1.5 rounded-full" aria-hidden>
                              <span
                                className={cn("block h-full rounded-full", bar.color)}
                                style={{ width: `${(bar.value / scale) * 100}%` }}
                              />
                            </span>
                          ))}
                        </span>
                        <span className="shrink-0 text-right tabular-nums sm:w-28">
                          <span className="block text-base font-semibold">{row.b.toLocaleString()}</span>
                          <span className="text-muted-foreground block text-xs">
                            was {row.a.toLocaleString()}
                          </span>
                        </span>
                        <ChangeChip direction={change.direction} className="w-24 shrink-0 text-xs">
                          {change.direction === "same"
                            ? "0.0%"
                            : change.percent === null
                              ? "new"
                              : percentText(change.percent)}
                        </ChangeChip>
                      </li>
                    );
                  })}
                </ol>
              )}
              <p className="text-muted-foreground mt-4 text-xs">Districts are ranked by Period B.</p>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
