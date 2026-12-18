"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, MapPinned } from "lucide-react";

import { ComparisonView } from "@/components/organisms/customer-map/comparison-view";
import { Segmented, todayIso } from "@/components/organisms/customer-map/filter-controls";
import {
  SriLankaMap,
  type MapView,
} from "@/components/organisms/customer-map/sri-lanka-map";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CustomerMapResult, LoyaltyFilter } from "@/lib/customer-map/calc";
import type { District } from "@/lib/customer-map/district";
import {
  HEAT_GRADIENT_CSS,
  heatColor,
  heatFraction,
} from "@/lib/customer-map/heat";
import { cn } from "@/lib/utils";

type Tab = "online" | "all" | "compare";

/** What the API sends: the counts, and whether they came from the nightly snapshot. */
type MapPayload = CustomerMapResult & { source?: "snapshot" | "live"; updatedAt?: string | null };

function snapshotNote(data: MapPayload): string | null {
  if (data.source === "live") return "Live count (the snapshot has not been built yet, so this is slower).";
  if (data.source !== "snapshot" || !data.updatedAt) return null;
  return `Snapshot checked ${new Date(data.updatedAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })}; new orders are added on each load.`;
}

const LOYALTY_OPTIONS: Array<{ value: LoyaltyFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "loyalty", label: "Loyalty only" },
  { value: "non_loyalty", label: "Non-loyalty" },
];

const VIEW_OPTIONS: Array<{ value: MapView; label: string }> = [
  { value: "heatmap", label: "Heatmap" },
  { value: "shading", label: "District shading" },
];

const SHOP_TEAL = "#14b8a6";
const TOP_LIST_SIZE = 10;

function StatCard({
  title,
  value,
  hint,
}: {
  title: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-5">
        <CardTitle className="text-muted-foreground text-sm font-medium">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        <p className="text-3xl font-semibold tracking-tight tabular-nums">
          {value}
        </p>
        {hint ? (
          <p className="text-muted-foreground mt-1 text-xs">{hint}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function CustomerMapPanel() {
  const [tab, setTab] = useState<Tab>("online");
  // Mounted on first visit, then only hidden, so its periods survive a tab switch.
  const [compareOpened, setCompareOpened] = useState(false);
  const [view, setView] = useState<MapView>("heatmap");
  const [loyalty, setLoyalty] = useState<LoyaltyFilter>("all");
  // What the date boxes show (a draft) vs what the screen is actually using.
  const [draftAllTime, setDraftAllTime] = useState(true);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [applied, setApplied] = useState({ allTime: true, from: "", to: "" });
  const { allTime, from, to } = applied;
  const [selected, setSelected] = useState<District | null>(null);
  const [data, setData] = useState<MapPayload | null>(null);
  // Which request the screen last heard back from, and how it ended.
  const [answered, setAnswered] = useState<{
    query: string;
    error: string | null;
  } | null>(null);

  const rangeError =
    !draftAllTime && draftFrom && draftTo && draftFrom > draftTo
      ? "From must be on or before To."
      : null;
  const missingDates = !draftAllTime && !draftFrom && !draftTo;
  const dirty =
    draftAllTime !== applied.allTime ||
    (!draftAllTime && (draftFrom !== applied.from || draftTo !== applied.to));
  const isDefault =
    loyalty === "all" &&
    applied.allTime &&
    !applied.from &&
    !applied.to &&
    draftAllTime &&
    !draftFrom &&
    !draftTo;
  const clearFilters = () => {
    setLoyalty("all");
    setDraftAllTime(true);
    setDraftFrom("");
    setDraftTo("");
    setApplied({ allTime: true, from: "", to: "" });
    setSelected(null);
  };
  const applyRange = () => {
    if (rangeError || missingDates) return;
    setApplied({ allTime: draftAllTime, from: draftFrom, to: draftTo });
  };
  const query = useMemo(() => {
    const params = new URLSearchParams({ loyalty });
    if (!allTime && from) params.set("from", from);
    if (!allTime && to) params.set("to", to);
    return params.toString();
  }, [loyalty, allTime, from, to]);
  const loading = answered?.query !== query;
  const error = answered?.query === query ? answered.error : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/customer-analysis/customer-map?${query}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok)
          throw new Error(body?.error ?? "Could not load the customer map.");
        setData(body as MapPayload);
        setAnswered({ query, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setAnswered({
          query,
          error:
            err instanceof Error
              ? err.message
              : "Could not load the customer map.",
        });
      });
    return () => controller.abort();
  }, [query]);

  const isAll = tab === "all";
  const totals = data ? (isAll ? data.totals.all : data.totals.online) : null;
  const unique = totals?.customers ?? 0;
  const loyal = totals?.loyaltyCustomers ?? 0;

  // Districts count delivery addresses only; showroom customers are shown on the shop dots.
  const topDistricts = useMemo(() => {
    if (!data) return [];
    return data.districts
      .filter((d) => d.online.customers > 0)
      .sort(
        (a, b) =>
          b.online.customers - a.online.customers || a.district.localeCompare(b.district),
      )
      .slice(0, TOP_LIST_SIZE)
      .map((d) => ({ ...d, total: d.online.customers }));
  }, [data]);

  const { maxOnline, minOnline } = useMemo(() => {
    const counts = (data?.districts ?? [])
      .map((d) => d.online.customers)
      .filter((n) => n > 0);
    return {
      maxOnline: Math.max(0, ...counts),
      minOnline: Math.min(...counts),
    };
  }, [data]);

  const toggle = (district: District) =>
    setSelected((cur) => (cur === district ? null : district));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="flex items-center gap-3">
          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value as Tab);
              if (value === "compare") setCompareOpened(true);
            }}
          >
            <TabsList>
              <TabsTrigger value="online">Online only</TabsTrigger>
              <TabsTrigger value="all">All (Online + Shop)</TabsTrigger>
              <TabsTrigger value="compare">Comparison</TabsTrigger>
            </TabsList>
          </Tabs>
          {loading && tab !== "compare" ? (
            <span
              className="text-muted-foreground flex items-center gap-2 text-sm"
              role="status"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Updating…
            </span>
          ) : null}
        </div>
      </div>

      {compareOpened ? (
        <div hidden={tab !== "compare"}>
          <ComparisonView />
        </div>
      ) : null}

      <div className="space-y-5" hidden={tab === "compare"}>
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
            <Segmented
              label="Map view"
              options={VIEW_OPTIONS}
              value={view}
              onChange={setView}
            />
            <Segmented
              label="Customers"
              options={LOYALTY_OPTIONS}
              value={loyalty}
              onChange={setLoyalty}
            />
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs font-medium">
                Order date
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draftAllTime}
                    onChange={(event) => setDraftAllTime(event.target.checked)}
                    className="accent-primary size-4"
                  />
                  All time
                </label>
                <Input
                  type="date"
                  aria-label="From date"
                  value={draftFrom}
                  max={draftTo || todayIso()}
                  disabled={draftAllTime}
                  onChange={(event) => setDraftFrom(event.target.value)}
                  className="h-9 w-40"
                />
                <span className="text-muted-foreground text-sm">to</span>
                <Input
                  type="date"
                  aria-label="To date"
                  value={draftTo}
                  min={draftFrom || undefined}
                  max={todayIso()}
                  disabled={draftAllTime}
                  onChange={(event) => setDraftTo(event.target.value)}
                  className="h-9 w-40"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-9"
                  onClick={applyRange}
                  disabled={
                    !dirty || Boolean(rangeError) || missingDates || loading
                  }
                >
                  {loading && !dirty ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : null}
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
              {rangeError ? (
                <p className="text-destructive text-xs">{rangeError}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 sm:grid-cols-3">
          {loading && !data ? (
            [0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[104px] rounded-xl" />
            ))
          ) : (
            <>
              <StatCard
                title="Unique customers"
                value={unique.toLocaleString()}
                hint={
                  isAll
                    ? "Online and shop, each customer once"
                    : "Customers with an online order"
                }
              />
              <StatCard
                title="Loyalty customers"
                value={loyal.toLocaleString()}
              />
              <StatCard
                title="Loyalty share"
                value={
                  unique > 0 ? `${((loyal / unique) * 100).toFixed(1)}%` : "0%"
                }
                hint="Of unique customers"
              />
            </>
          )}
        </div>

        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-xs">
          <li>Unique customers: different people, not orders. Each is counted once.</li>
          <li>Loyalty: buyers counted here who are Gold or Platinum today.</li>
          <li>District numbers may not add up to the total: some people buy in more than one, some in none.</li>
        </ul>

        {error ? (
          <Card className="border-destructive/40 py-4">
            <CardContent className="px-5 text-sm">
              <p className="text-destructive font-medium">{error}</p>
            </CardContent>
          </Card>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
          <Card className="gap-3 py-5">
            <CardHeader className="px-5">
              <CardTitle className="text-base">Customers by district</CardTitle>
            </CardHeader>
            <CardContent className="px-5">
              {loading && !data ? (
                <Skeleton className="mx-auto aspect-[450/793] w-full max-w-[420px] rounded-xl" />
              ) : data && unique === 0 ? (
                <div className="text-muted-foreground flex min-h-80 flex-col items-center justify-center gap-2 text-center text-sm">
                  <MapPinned className="size-8 opacity-60" />
                  <p>No customers found for these filters.</p>
                  <p className="text-xs">
                    Try All time, or another customer group.
                  </p>
                </div>
              ) : data ? (
                <div
                  className={cn(
                    "relative transition-opacity",
                    loading && "opacity-50",
                  )}
                >
                  {loading ? (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                      <span className="bg-background/90 flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm shadow">
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                        Updating map…
                      </span>
                    </div>
                  ) : null}
                  <div className="mx-auto mb-4 w-full max-w-[420px] space-y-2 text-xs lg:absolute lg:top-0 lg:right-0 lg:z-20 lg:mx-0 lg:mb-0 lg:w-72 lg:max-w-none">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">Fewer</span>
                        <span
                          className="h-2.5 w-32 rounded-full"
                          style={{ background: HEAT_GRADIENT_CSS }}
                          aria-hidden
                        />
                        <span className="text-muted-foreground">More</span>
                      </div>
                      {isAll ? (
                        <div className="flex items-center gap-1.5">
                          <span
                            className="size-3 rounded-full"
                            style={{ background: SHOP_TEAL }}
                            aria-hidden
                          />
                          <span className="text-muted-foreground">
                            Shop customers
                          </span>
                        </div>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground">
                      Colours show customers by delivery address.
                    </p>
                    <div className="text-muted-foreground space-y-1 text-[11px]">
                      <p className="font-medium">What is counted</p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        <li>
                          {isAll
                            ? "Completed and Delivery Completed orders, including shop sales and older sales history."
                            : "Completed and Delivery Completed online orders, including older online sales history."}
                        </li>
                        <li>
                          Numbers allocated to Error Number and staff sales are left out.
                        </li>
                        {isAll ? <li>Showroom customers appear on the shop dots.</li> : null}
                      </ul>
                    </div>
                    {snapshotNote(data) ? (
                      <p className="text-muted-foreground text-[11px]">{snapshotNote(data)}</p>
                    ) : null}
                    <p className="text-muted-foreground text-[11px]">
                      Map: Sri Lanka by Abiseban Pirapaharan (svg-maps), licensed{" "}
                      <a
                        href="https://creativecommons.org/licenses/by/4.0/"
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        CC BY 4.0
                      </a>
                      .
                    </p>
                  </div>

                  <SriLankaMap
                    districts={data.districts}
                    shops={data.shops}
                    cities={data.cities}
                    uncitied={data.uncitied}
                    view={view}
                    showShops={isAll}
                    selected={selected}
                    onSelect={setSelected}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="gap-3 py-5">
            <CardHeader className="px-5">
              <CardTitle className="text-base">Top 10 districts</CardTitle>
            </CardHeader>
            <CardContent className="px-3">
              {loading && !data ? (
                <div className="space-y-2 px-2">
                  {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-12 rounded-lg" />
                  ))}
                </div>
              ) : topDistricts.length === 0 ? (
                <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                  No districts to rank yet.
                </p>
              ) : (
                <ol className={cn("space-y-1", loading && "opacity-50")}>
                  {topDistricts.map((row, index) => (
                    <li key={row.district}>
                      <button
                        type="button"
                        aria-pressed={selected === row.district}
                        onClick={() => toggle(row.district)}
                        className={cn(
                          "hover:bg-muted/60 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
                          "focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]",
                          selected === row.district &&
                            "bg-muted ring-border ring-1",
                        )}
                      >
                        <span className="text-muted-foreground w-5 text-right text-sm tabular-nums">
                          {index + 1}
                        </span>
                        <span
                          className="size-3 shrink-0 rounded-full"
                          style={{
                            background: heatColor(
                              heatFraction(
                                row.online.customers,
                                maxOnline,
                                minOnline,
                              ),
                            ),
                          }}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {row.district}
                          </span>
                          <span className="text-muted-foreground block truncate text-xs">
                            {`${row.online.loyaltyCustomers.toLocaleString()} loyalty`}
                          </span>
                        </span>
                        <span className="text-sm font-semibold tabular-nums">
                          {row.total.toLocaleString()}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
