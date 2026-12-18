"use client";

import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Download, Loader2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  CALL_CONVERSION_BUCKETS,
  callSharePercent,
  type FirstPurchaseTable,
  type RepeatOrdersCounts,
  type RepeatOrdersTable,
} from "@/lib/customer-insight/call-conversion-calc";
import {
  purchaseChannelColumnGroups,
  type ChannelChartCounts,
  type ChannelChartRow,
  type PurchaseChannelCounts,
  type PurchaseChannelTable,
} from "@/lib/customer-insight/call-conversion-channel";
import { notify } from "@/lib/notify";

type CallConversionData = {
  range: { fromYmd: string; toYmd: string };
  firstPurchase: FirstPurchaseTable;
  purchaseChannel: PurchaseChannelTable;
  repeatOrders: RepeatOrdersTable;
  channelChart: ChannelChartRow[];
};

type ExportReport = "tables" | "details" | "repeat-details";
const EXPORT_FILE_SUFFIX: Record<ExportReport, string> = {
  tables: "",
  details: "-call-details",
  "repeat-details": "-repeat-order-details",
};
const EXPORT_DONE: Record<ExportReport, string> = {
  tables: "Call conversion downloaded.",
  details: "Call details downloaded.",
  "repeat-details": "Repeat order details downloaded.",
};

function todayIsoDate() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

/** Collapsed by default; the title is the only text next to the arrow. */
function CollapsibleCard({
  title,
  onFirstOpen,
  children,
}: {
  title: string;
  onFirstOpen?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <Card>
      <CardHeader className="pb-2">
        <button
          type="button"
          className="flex w-full items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (next && !opened) {
              setOpened(true);
              onFirstOpen?.();
            }
          }}
        >
          {open ? (
            <ChevronDown className="size-4 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-4 shrink-0" aria-hidden />
          )}
          <CardTitle className="text-base">{title}</CardTitle>
        </button>
      </CardHeader>
      {open ? (
        <CardContent className="space-y-3">{children}</CardContent>
      ) : null}
    </Card>
  );
}

/**
 * Range + load + Excel export shared by every Call Conversion card. The API
 * returns all tables for the range; each card renders its own table.
 */
function useCallConversion() {
  const [from, setFrom] = useState(todayIsoDate);
  const [to, setTo] = useState(todayIsoDate);
  const [data, setData] = useState<CallConversionData | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | "details" | null>(null);

  /** The data shown covers every call ("Up to now") instead of From/To. */
  const [allCalls, setAllCalls] = useState(false);

  function params() {
    const p = new URLSearchParams();
    p.set("from", from.trim() || todayIsoDate());
    p.set("to", to.trim() || todayIsoDate());
    return p.toString();
  }

  /** allCalls: every call from the first one up to today (Channel Chart "Up to now"). */
  async function load(all = false) {
    setAllCalls(all);
    setBusy("load");
    try {
      const res = await fetch(
        `/api/admin/customer-insight/call-conversion?${all ? "all=1" : params()}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error ?? "Failed to load call conversion.");
        return;
      }
      setData(json as CallConversionData);
    } catch {
      notify.error("Failed to load call conversion.");
    } finally {
      setBusy(null);
    }
  }

  /** "tables": the Call Conversion workbook. "details": contact history, one row per call. */
  async function exportExcel(report: ExportReport = "tables") {
    setBusy(report === "tables" ? "export" : "details");
    try {
      const qs = params();
      const reportQs = report === "tables" ? "" : `&report=${report}`;
      const res = await fetch(
        `/api/admin/customer-insight/call-conversion/export?${qs}${reportQs}`,
        { credentials: "include" },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        notify.error(json.error ?? "Export failed");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const sp = new URLSearchParams(qs);
      a.href = url;
      a.download = `call-conversion${EXPORT_FILE_SUFFIX[report]}-${sp.get("from")}-to-${sp.get("to")}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success(EXPORT_DONE[report]);
    } catch {
      notify.error("Export failed");
    } finally {
      setBusy(null);
    }
  }

  /** "Apply to all": take over another card's range and the data loaded for it. */
  function adopt(next: CallConversionData) {
    setFrom(next.range.fromYmd);
    setTo(next.range.toYmd);
    setAllCalls(false);
    setData(next);
  }

  return {
    from,
    setFrom,
    to,
    setTo,
    data,
    busy,
    setBusy,
    allCalls,
    params,
    load,
    adopt,
    exportExcel,
  };
}

type CallConversionState = ReturnType<typeof useCallConversion>;

/** Second export button: call details (Tables 1-2) or repeat order details (Table 3). */
type DetailsExport = { report: Exclude<ExportReport, "tables">; label: string };
const CALL_DETAILS_EXPORT: DetailsExport = {
  report: "details",
  label: "Export call details",
};

function RangeFilters({
  state,
  onApplyToAll,
  applyToAllDisabled,
  detailsExport = CALL_DETAILS_EXPORT,
  exports = true,
}: {
  state: CallConversionState;
  onApplyToAll: (state: CallConversionState) => void;
  applyToAllDisabled: boolean;
  detailsExport?: DetailsExport;
  /** false = no export buttons (Channel Chart). */
  exports?: boolean;
}) {
  const disabled = state.busy !== null;
  const [confirming, setConfirming] = useState(false);
  const from = state.from || todayIsoDate();
  const to = state.to || todayIsoDate();
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">From</span>
          <Input
            type="date"
            value={state.from}
            disabled={disabled}
            onChange={(e) => state.setFrom(e.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">To</span>
          <Input
            type="date"
            value={state.to}
            disabled={disabled}
            onChange={(e) => state.setTo(e.target.value)}
          />
        </label>
        <Button
          type="button"
          size="sm"
          disabled={disabled}
          onClick={() => void state.load()}
        >
          {state.busy === "load" ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              Loading...
            </>
          ) : (
            "Apply range"
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || applyToAllDisabled}
          onClick={() => {
            if (from > to) {
              notify.error("From must be on or before To.");
              return;
            }
            setConfirming(true);
          }}
        >
          Apply to all
        </Button>
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Apply these dates to all 4?</AlertDialogTitle>
              <AlertDialogDescription>
                First Purchase, Purchase Channel, Channel Chart and Repeat
                Orders will all show calls from {from} to {to}. Their current
                dates will be replaced.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => onApplyToAll(state)}>
                Apply to all
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => void state.load()}
        >
          {state.busy === "load" ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              Refreshing...
            </>
          ) : (
            "Refresh"
          )}
        </Button>
        {exports ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void state.exportExcel(detailsExport.report)}
            >
              {state.busy === "details" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Exporting...
                </>
              ) : (
                <>
                  <Download aria-hidden />
                  {detailsExport.label}
                </>
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => void state.exportExcel()}
            >
              {state.busy === "export" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Exporting...
                </>
              ) : (
                <>
                  <Download aria-hidden />
                  Export Excel
                </>
              )}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Unanswered-calls line under each merchant: amber tint so it reads apart from the answered line. */
const UNANSWERED_ROW =
  "bg-amber-50 text-amber-900 dark:bg-[rgba(251,191,36,0.08)] dark:text-[#fbbf24]";

/** Sticky "Count of Active Orders" cell of an unanswered line: tint stays opaque so scrolled columns don't show through. */
const STICKY_ACTIVE_SHADED =
  "sticky left-45 w-20 min-w-20 bg-amber-50 text-amber-900 dark:bg-[color-mix(in_srgb,#fbbf24_8%,var(--background))] dark:text-[#fbbf24] shadow-[inset_1px_0_0_var(--border),inset_-1px_0_0_var(--border)]";

function UnansweredLegend() {
  return (
    <p className="text-muted-foreground flex items-center gap-2 text-xs">
      <span
        aria-hidden
        className={`inline-block h-3 w-6 rounded-sm border dark:border-[rgba(251,191,36,0.5)] ${UNANSWERED_ROW}`}
      />
      Shaded line under each merchant = the same analysis for unanswered calls.
    </p>
  );
}

function FirstPurchaseTableView({ table }: { table: FirstPurchaseTable }) {
  if (table.rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No answered calls in this range.
      </p>
    );
  }
  const cells = (
    r: FirstPurchaseTable["totals"]["unanswered"],
    share: number,
  ) => [
    r.callsTaken,
    `${share.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`,
    r.activeOrders,
    ...CALL_CONVERSION_BUCKETS.map((b) => r.buckets[b.key]),
    r.noPurchase,
  ];
  /** % of calls = this line's calls out of answered + unanswered calls. */
  const numberCells = (
    r: FirstPurchaseTable["totals"]["unanswered"],
    other: FirstPurchaseTable["totals"]["unanswered"],
    shaded = false,
  ) =>
    cells(r, callSharePercent(r.callsTaken, other.callsTaken)).map((n, i, all) => (
      <td
        key={i}
        className={`${i === 0 || i === 3 || i === all.length - 1 ? "border-l " : ""}${shaded && i === 0 ? "dark:shadow-[inset_3px_0_0_rgba(251,191,36,0.5)] " : ""}px-2 py-1 text-center tabular-nums`}
      >
        {typeof n === "number" ? n.toLocaleString() : n}
      </td>
    ));
  return (
    <div className="flex flex-col gap-2">
      <UnansweredLegend />
      <div className="max-h-[28rem] overflow-auto rounded-md border">
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th
                className={`sticky top-0 z-20 bg-background w-40 px-3 py-2 text-center font-medium whitespace-normal`}
              >
                Merchant
              </th>
              <th
                className={`sticky top-0 z-20 bg-background w-28 border-l px-2 py-2 text-center leading-tight font-medium whitespace-normal`}
              >
                No. of calls taken
              </th>
              <th
                className={`sticky top-0 z-20 bg-background w-24 px-2 py-2 text-center leading-tight font-medium whitespace-normal`}
              >
                % of calls
              </th>
              <th
                className={`sticky top-0 z-20 bg-background w-32 px-2 py-2 text-center leading-tight font-medium whitespace-normal`}
              >
                Count of Active Orders
              </th>
              {CALL_CONVERSION_BUCKETS.map((b, i) => (
                <th
                  key={b.key}
                  className={`${i === 0 ? "border-l " : ""}sticky top-0 z-20 bg-background w-20 px-1.5 py-2 text-center leading-tight font-medium whitespace-normal`}
                >
                  {b.label}
                </th>
              ))}
              <th className="sticky top-0 z-20 bg-background w-24 border-l px-1.5 py-2 text-center leading-tight font-medium whitespace-normal">
                No purchase
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.rows.map((row) => (
              <Fragment key={row.merchantKey}>
                <tr className="border-t">
                  <td
                    rowSpan={2}
                    className="px-3 py-2 align-middle"
                  >
                    {row.merchantLabel}
                  </td>
                  {numberCells(row, row.unanswered)}
                </tr>
                <tr className={UNANSWERED_ROW} title="Unanswered calls">
                  {numberCells(row.unanswered, row, true)}
                </tr>
              </Fragment>
            ))}
            <tr className="border-t-2 font-medium">
              <td rowSpan={2} className="px-3 py-2 align-middle">
                Total
              </td>
              {numberCells(table.totals, table.totals.unanswered)}
            </tr>
            <tr
              className={`${UNANSWERED_ROW} font-medium`}
              title="Unanswered calls"
            >
              {numberCells(table.totals.unanswered, table.totals, true)}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Merchant + Count of Active Orders stay pinned while the channel columns scroll sideways. */
// Merchant width must be the same in w-, min-w- and max-w-, and STICKY_ACTIVE's left- must match it.
const STICKY_MERCHANT = "sticky left-0 w-45 min-w-45 max-w-45 bg-background";
const STICKY_ACTIVE =
  "sticky left-45 w-20 min-w-20 bg-background shadow-[inset_1px_0_0_var(--border),inset_-1px_0_0_var(--border)]";

/**
 * Colour per header band: ONLINE blue, SHOP green, TOTAL purple. Light theme:
 * solid bands. Dark theme: soft tints of equal strength over the opaque thead.
 */
const GROUP_STYLE: Record<
  string,
  { band: string; head: string; cell: string }
> = {
  online: {
    band: "bg-sky-600 text-white dark:bg-sky-400/25 dark:text-sky-100",
    head: "bg-sky-100 text-sky-900 dark:bg-sky-400/10 dark:text-sky-300",
    cell: "bg-sky-50/60 dark:bg-sky-400/[0.04]",
  },
  shop: {
    band: "bg-emerald-600 text-white dark:bg-emerald-400/25 dark:text-emerald-100",
    head: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-300",
    cell: "bg-emerald-50/60 dark:bg-emerald-400/[0.04]",
  },
  total: {
    band: "bg-violet-600 text-white dark:bg-violet-400/25 dark:text-violet-100",
    head: "bg-violet-100 text-violet-900 dark:bg-violet-400/10 dark:text-violet-300",
    cell: "bg-violet-50/70 dark:bg-violet-400/[0.06]",
  },
};
const FIXED_HEAD =
  "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200";
const groupOf = (columnKey: string) => GROUP_STYLE[columnKey.split(":")[0]];

function PurchaseChannelTableView({ table }: { table: PurchaseChannelTable }) {
  if (table.rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No answered calls in this range.
      </p>
    );
  }
  // A left border starts each group band (first ONLINE / first SHOP column).
  const groups = purchaseChannelColumnGroups(table).filter(
    (g) => g.columns.length > 0,
  );
  const channelColumns = groups.flatMap((g) => g.columns);
  const notMatched =
    table.totals.notMatched + table.totals.unanswered.notMatched;
  const groupStart = new Set(groups.map((g) => g.columns[0].key));
  const cells = (r: PurchaseChannelCounts, shaded = false) => (
    <>
      <td
        className={`${shaded ? STICKY_ACTIVE_SHADED : STICKY_ACTIVE} z-10 px-3 py-2 text-center tabular-nums`}
      >
        {r.activeOrders.toLocaleString()}
      </td>
      {channelColumns.map((c) => (
        <td
          key={c.key}
          className={`${groupStart.has(c.key) ? "border-l " : ""}${c.key.startsWith("total:") ? "font-semibold " : ""}${shaded ? UNANSWERED_ROW : (groupOf(c.key)?.cell ?? "")} px-3 py-2 text-center tabular-nums`}
        >
          {c.count(r).toLocaleString()}
        </td>
      ))}
    </>
  );
  return (
    <div className="space-y-2">
      <div className="max-h-[28rem] overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-20 bg-background">
            <tr className="text-muted-foreground">
              <th
                rowSpan={2}
                className={`${STICKY_MERCHANT} ${FIXED_HEAD} z-30 border-b px-3 py-2 text-center align-middle font-semibold`}
              >
                Merchant
              </th>
              <th
                rowSpan={2}
                className={`${STICKY_ACTIVE} ${FIXED_HEAD} z-30 border-b px-3 py-2 text-center align-middle font-semibold`}
              >
                Count of Active Orders
              </th>
              {groups.map((g) => (
                <th
                  key={g.key}
                  colSpan={g.columns.length}
                  className={`${GROUP_STYLE[g.key].band} border-b border-l px-3 py-1.5 text-center text-xs font-bold tracking-widest`}
                >
                  {/* Stays readable while scrolling: pinned just right of the two fixed columns (45 + 20, plus padding). */}
                  <span className="sticky left-68 inline-block">{g.label}</span>
                </th>
              ))}
            </tr>
            <tr className="border-b text-muted-foreground">
              {channelColumns.map((c) => (
                <th
                  key={c.key}
                  className={`${groupStart.has(c.key) ? "border-l " : ""}${groupOf(c.key)?.head ?? ""} border-b px-3 py-2 text-center font-semibold`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.rows.map((row) => (
              <Fragment key={row.merchantKey}>
                <tr className="border-t">
                  <td
                    rowSpan={2}
                    className={`${STICKY_MERCHANT} z-10 px-3 py-2 align-middle`}
                  >
                    {row.merchantLabel}
                  </td>
                  {cells(row)}
                </tr>
                <tr title="Unanswered calls">{cells(row.unanswered, true)}</tr>
              </Fragment>
            ))}
            <tr className="border-t-2 font-medium">
              <td
                rowSpan={2}
                className={`${STICKY_MERCHANT} z-10 px-3 py-2 align-middle`}
              >
                Total
              </td>
              {cells(table.totals)}
            </tr>
            <tr className="font-medium" title="Unanswered calls">
              {cells(table.totals.unanswered, true)}
            </tr>
          </tbody>
        </table>
      </div>
      <UnansweredLegend />
      {notMatched > 0 ? (
        <p className="text-muted-foreground text-xs">
          {notMatched.toLocaleString()} first order
          {notMatched === 1 ? " " : "s "}could not be placed (an online sale
          with no merchant, or a shop sale whose shop is unknown), so{" "}
          {notMatched === 1 ? "it is" : "they are"} in Count of Active Orders
          but in no column. See &quot;First order placed by&quot; in Export call
          details.
        </p>
      ) : null}
    </div>
  );
}

/** Customer Insight → Admin tools: Call Conversion cards (between Purchase Performance and Loyalty eligible). */
/**
 * Table 3 (Repeat Orders) sizes — edit here. For a fixed column width keep the
 * same number in w-, min-w- and max-w- (the table stretches columns otherwise).
 */
const T3_BOX = "max-h-[28rem]"; // max height before it scrolls down
const T3_TEXT = "text-sm"; // font size of the whole table
const T3_CELL = "px-3 py-2"; // cell padding: px = left/right, py = top/bottom (row height)
const T3_MERCHANT_COL = "w-48 min-w-48 max-w-48"; // Merchant column
const T3_CUSTOMERS_COL = "w-24 min-w-24 max-w-24"; // Unique Customers column
const T3_COUNT_COL = "w-20 min-w-20 max-w-20"; // Count of Recurring Orders column
const T3_BUCKET_COL = "w-28 min-w-28"; // each of the 6 bucket columns

function RepeatOrdersTableView({ table }: { table: RepeatOrdersTable }) {
  if (table.rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No answered calls in this range.
      </p>
    );
  }
  const cells = (r: RepeatOrdersCounts, shaded = false) =>
    [
      r.uniqueCustomers,
      r.recurringOrders,
      ...CALL_CONVERSION_BUCKETS.map((b) => r.buckets[b.key]),
    ].map((n, i) => (
      <td
        key={i}
        className={`${i <= 2 ? "border-l " : ""}${shaded && i === 0 ? "dark:shadow-[inset_3px_0_0_rgba(251,191,36,0.5)] " : ""}${T3_CELL} text-center tabular-nums`}
      >
        {n.toLocaleString()}
      </td>
    ));
  return (
    <div className="flex flex-col gap-2">
      <UnansweredLegend />
      <div className={`${T3_BOX} overflow-auto rounded-md border`}>
        <table className={`w-full ${T3_TEXT}`}>
          <thead className="sticky top-0 bg-background">
            <tr className="border-b text-center text-muted-foreground">
              <th className={`${T3_MERCHANT_COL} ${T3_CELL} text-center font-medium`}>
                Merchant
              </th>
              <th
                className={`${T3_CUSTOMERS_COL} border-l ${T3_CELL} text-center font-medium`}
              >
                Unique Customers
              </th>
              <th
                className={`${T3_COUNT_COL} border-l ${T3_CELL} text-center font-medium`}
              >
                Count of Recurring Orders
              </th>
              {CALL_CONVERSION_BUCKETS.map((b, i) => (
                <th
                  key={b.key}
                  className={`${i === 0 ? "border-l " : ""}px-3 py-2 text-center font-medium`}
                >
                  {b.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.rows.map((row) => (
              <Fragment key={row.merchantKey}>
                <tr className="border-t">
                  <td rowSpan={2} className={`${T3_CELL} align-middle`}>
                    {row.merchantLabel}
                  </td>
                  {cells(row)}
                </tr>
                <tr className={UNANSWERED_ROW} title="Unanswered calls">
                  {cells(row.unanswered, true)}
                </tr>
              </Fragment>
            ))}
            <tr className="border-t-2 font-medium">
              <td rowSpan={2} className={`${T3_CELL} align-middle`}>
                Total
              </td>
              {cells(table.totals)}
            </tr>
            <tr
              className={`${UNANSWERED_ROW} font-medium`}
              title="Unanswered calls"
            >
              {cells(table.totals.unanswered, true)}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Channel Chart — Table 2's first orders per calling merchant, in 3 groups
// ---------------------------------------------------------------------------

const CHART_SEGMENTS = [
  {
    key: "through",
    label: "Through the calling merchant",
    color: "#a78bfa",
    tip: "through the merchant",
  },
  {
    key: "otherOnline",
    label: "Another online merchant",
    color: "#38bdf8",
    tip: "other online",
  },
  { key: "shop", label: "Shop outlet", color: "#fbbf24", tip: "shop" },
] as const;
/** Only when Table 2 has unplaced first orders, so each bar still adds up. */
const NOT_MATCHED_SEGMENT = {
  key: "notMatched",
  label: "Not matched",
  color: "#94a3b8",
  tip: "not matched",
} as const;
const CHART_BAR_TEXT = "#10142a";
/** Show a count inside a segment only when wider than this share of the longest bar. */
const CHART_LABEL_MIN = 0.07;

/** "DM - General (MER115 / DM_General)" → "DM - General"; the tooltip keeps the full label. */
const chartMerchantName = (label: string) =>
  label.replace(/\s*\([^)]*\)\s*$/, "").trim() || label;

type ChartCalls = "range" | "all";

type ChartSegment = {
  key: "through" | "otherOnline" | "shop" | "notMatched";
  label: string;
  color: string;
  tip: string;
};

function UnansweredBarLegend() {
  return (
    <p className="text-muted-foreground flex items-center gap-2 text-xs">
      <span
        aria-hidden
        className={`inline-block h-3 w-6 rounded-sm border dark:border-[rgba(251,191,36,0.5)] ${UNANSWERED_ROW}`}
      />
      Thinner, shaded bar under a merchant = first orders after unanswered
      calls.
    </p>
  );
}

/** One merchant bar: first orders by who placed them. `unanswered` = thinner bar on the shaded background. */
function ChartBar({
  label,
  counts,
  max,
  segments,
  unanswered = false,
}: {
  label: string;
  counts: ChannelChartCounts;
  max: number;
  segments: readonly ChartSegment[];
  unanswered?: boolean;
}) {
  const pct =
    counts.total > 0 ? Math.round((counts.through / counts.total) * 100) : 0;
  const tip =
    `${label || "Unanswered calls"}${unanswered ? " (unanswered calls)" : ""}: ${counts.through} through the merchant, ${counts.otherOnline} other online, ${counts.shop} shop` +
    (counts.notMatched > 0 ? `, ${counts.notMatched} not matched` : "") +
    ` (${pct}% through the merchant)`;
  return (
    <div
      title={tip}
      className={`grid grid-cols-[100px_1fr_auto] items-center gap-2 text-sm sm:grid-cols-[170px_1fr_auto] ${unanswered ? "rounded-sm bg-amber-50 dark:bg-[rgba(251,191,36,0.08)] dark:shadow-[inset_3px_0_0_rgba(251,191,36,0.5)]" : ""}`}
    >
      <span className="truncate pl-2">{chartMerchantName(label)}</span>
      <div className={unanswered ? "h-4" : "h-6"}>
        <div
          className="flex h-full overflow-hidden rounded-sm"
          style={{ width: `${(counts.total / max) * 100}%` }}
        >
          {segments.map((s) => {
            const n = counts[s.key];
            if (n <= 0) return null;
            return (
              <div
                key={s.key}
                className="flex items-center justify-center text-xs font-medium tabular-nums"
                style={{
                  flexGrow: n,
                  flexBasis: 0,
                  backgroundColor: s.color,
                  color: CHART_BAR_TEXT,
                }}
              >
                {n / max > CHART_LABEL_MIN && !unanswered ? n : null}
              </div>
            );
          })}
        </div>
      </div>
      <span className="flex w-10 flex-col items-end pr-1 leading-tight tabular-nums">
        <span className="font-medium">{counts.total}</span>
        <span
          className="text-muted-foreground text-xs"
          aria-label="through the calling merchant"
        >
          {pct}%
        </span>
      </span>
    </div>
  );
}

function ChannelChartCard({
  state,
  onApplyToAll,
  applyToAllDisabled,
}: {
  state: CallConversionState;
  onApplyToAll: (state: CallConversionState) => void;
  applyToAllDisabled: boolean;
}) {
  // Calls in the From/To range, or every call since calling started.
  const calls: ChartCalls = state.allCalls ? "all" : "range";
  const pickCalls = (next: ChartCalls) => {
    if (next === calls || state.busy !== null) return;
    void state.load(next === "all");
  };

  // Most first orders at the top.
  const rows = [...(state.data?.channelChart ?? [])]
    .filter((r) => r.total > 0 || r.unanswered.total > 0)
    .sort(
      (a, b) =>
        b.total - a.total ||
        a.merchantLabel.localeCompare(b.merchantLabel, undefined, {
          sensitivity: "base",
        }),
    );
  const total = rows.reduce((n, r) => n + r.total, 0);
  const through = rows.reduce((n, r) => n + r.through, 0);
  const unansweredTotal = rows.reduce((n, r) => n + r.unanswered.total, 0);
  const max = Math.max(
    1,
    ...rows.map((r) => Math.max(r.total, r.unanswered.total)),
  );
  const segments = rows.some(
    (r) => r.notMatched > 0 || r.unanswered.notMatched > 0,
  )
    ? [...CHART_SEGMENTS, NOT_MATCHED_SEGMENT]
    : CHART_SEGMENTS;

  return (
    <>
      {state.data && total + unansweredTotal > 0 ? (
        <p className="text-sm">
          <span className="font-medium">{total.toLocaleString()}</span> first
          orders,{" "}
          <span className="font-medium">
            {Math.round((through / total) * 100)}%
          </span>{" "}
          placed through the calling merchant
        </p>
      ) : null}
      <div className="space-y-1 text-sm">
        <span className="text-muted-foreground">Calls</span>
        <div
          role="radiogroup"
          aria-label="Calls"
          className="flex w-fit rounded-md border p-0.5"
        >
          {(
            [
              { value: "range", label: "Selected dates" },
              { value: "all", label: "Up to now" },
            ] as const
          ).map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={calls === o.value}
              disabled={state.busy !== null}
              onClick={() => pickCalls(o.value)}
              className={`rounded px-3 py-1 text-sm transition-colors ${
                calls === o.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      {calls === "range" ? (
        <RangeFilters
          state={state}
          onApplyToAll={onApplyToAll}
          applyToAllDisabled={applyToAllDisabled}
          exports={false}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">
            {state.data
              ? `Every call from the first one (${state.data.range.fromYmd}) up to today (${state.data.range.toYmd}).`
              : "Every call from the first one up to today."}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={state.busy !== null}
            onClick={() => void state.load(true)}
          >
            {state.busy === "load" ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />
                Refreshing...
              </>
            ) : (
              "Refresh"
            )}
          </Button>
        </div>
      )}

      {!state.data ? (
        state.busy === "load" ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : null
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No answered calls with a first order fall in these dates.
        </p>
      ) : (
        <div className="space-y-3">
          <UnansweredBarLegend />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {segments.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="size-3 rounded-sm"
                  style={{ backgroundColor: s.color }}
                  aria-hidden
                />
                {s.label}
              </span>
            ))}
          </div>
          <div className="space-y-1.5">
            {rows.map((r) => (
              <Fragment key={r.merchantKey}>
                {r.total > 0 ? (
                  <ChartBar
                    label={r.merchantLabel}
                    counts={r}
                    max={max}
                    segments={segments}
                  />
                ) : null}
                {r.unanswered.total > 0 ? (
                  <ChartBar
                    label={r.total > 0 ? "" : r.merchantLabel}
                    counts={r.unanswered}
                    max={max}
                    segments={segments}
                    unanswered
                  />
                ) : null}
              </Fragment>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            {calls === "range"
              ? "Calls answered in the selected dates; each call's first order is counted whenever it was placed, up to today (same as Table 2)."
              : "Every answered call since calling started; each call's first order is counted whenever it was placed, up to today."}
          </p>
        </div>
      )}
    </>
  );
}

export function CallConversionCards() {
  const firstPurchase = useCallConversion();
  const purchaseChannel = useCallConversion();
  const repeatOrders = useCallConversion();
  const channelChart = useCallConversion();
  const all = [firstPurchase, purchaseChannel, channelChart, repeatOrders];

  /** One request: the API returns every table for the range, so all cards share it. */
  async function applyToAll(source: CallConversionState) {
    all.forEach((s) => s.setBusy("load"));
    try {
      const res = await fetch(
        `/api/admin/customer-insight/call-conversion?${source.params()}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error ?? "Failed to load call conversion.");
        return;
      }
      all.forEach((s) => s.adopt(json as CallConversionData));
      notify.success("Dates applied to all 4.");
    } catch {
      notify.error("Failed to load call conversion.");
    } finally {
      all.forEach((s) => s.setBusy(null));
    }
  }
  const applyProps = {
    onApplyToAll: (s: CallConversionState) => void applyToAll(s),
    // Wait for any running load, so it cannot overwrite the applied range.
    applyToAllDisabled: all.some((s) => s.busy !== null),
  };
  /** First open: load, unless "Apply to all" already did or is doing it. */
  const firstOpen = (s: CallConversionState) => {
    if (!s.data && s.busy === null) void s.load();
  };

  return (
    <>
      <CollapsibleCard
        title="Call Conversion - First Purchase"
        onFirstOpen={() => firstOpen(firstPurchase)}
      >
        <RangeFilters state={firstPurchase} {...applyProps} />
        {firstPurchase.data ? (
          <FirstPurchaseTableView table={firstPurchase.data.firstPurchase} />
        ) : firstPurchase.busy === "load" ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : null}
      </CollapsibleCard>
      <CollapsibleCard
        title="Call Conversion - Purchase Channel"
        onFirstOpen={() => firstOpen(purchaseChannel)}
      >
        <RangeFilters state={purchaseChannel} {...applyProps} />
        {purchaseChannel.data ? (
          <PurchaseChannelTableView
            table={purchaseChannel.data.purchaseChannel}
          />
        ) : purchaseChannel.busy === "load" ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : null}
      </CollapsibleCard>
      <CollapsibleCard
        title="Call Conversion - Channel Chart"
        onFirstOpen={() => firstOpen(channelChart)}
      >
        <ChannelChartCard state={channelChart} {...applyProps} />
      </CollapsibleCard>
      <CollapsibleCard
        title="Call Conversion - Repeat Orders"
        onFirstOpen={() => firstOpen(repeatOrders)}
      >
        <RangeFilters
          state={repeatOrders}
          {...applyProps}
          detailsExport={{
            report: "repeat-details",
            label: "Export repeat order details",
          }}
        />
        {repeatOrders.data ? (
          <RepeatOrdersTableView table={repeatOrders.data.repeatOrders} />
        ) : repeatOrders.busy === "load" ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : null}
      </CollapsibleCard>
    </>
  );
}
