"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, Gauge, Loader2, RefreshCw, X } from "lucide-react";

import { priorityLabelClass } from "@/components/organisms/item-trends/priority-label";
import { ShopStockStatusDashboard } from "@/components/organisms/shop-stock-status-dashboard";
import {
  ShopStockLocationsManager,
  ShopStockUnmappedBanner,
} from "@/components/organisms/shop-stock-status-locations";
import {
  ShopStockNoRopTable,
  type NoRopView,
} from "@/components/organisms/shop-stock-status-no-rop";
import {
  downloadFile,
  formatNumber,
  formatPercent,
  HEAD_CLASS,
  SELECT_CLASS,
  TABLE_CLASS,
  TABLE_CONTAINER_CLASS,
} from "@/components/organisms/sales-budget-table-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatAppIsoDateTime } from "@/lib/format-datetime";
import { notify } from "@/lib/notify";
import {
  SHOP_STOCK_BAND_LABELS,
  SHOP_STOCK_TAB_LABELS,
  SHOP_STOCK_TABS,
  shopStockBandOf,
  type ShopStockBand,
  type ShopStockCell,
  type ShopStockColumn,
  type ShopStockRow,
  type ShopStockStatus,
  type ShopStockTab,
} from "@/lib/shop-stock-status/config";
import {
  parseShopStockPercentFilter,
  SHOP_STOCK_PERCENT_OP_LABELS,
  SHOP_STOCK_ZERO_LABEL,
  shopStockColourLabel,
  shopStockPercentFilterLabel,
  shopStockRowMatchesCells,
  type ShopStockColourFilter,
  type ShopStockPercentOp,
} from "@/lib/shop-stock-status/filters";
import { unmappedCount, type ShopStockUnmappedItem } from "@/lib/shop-stock-status/location-rules";
import { STOCK_HEALTH_STATUSES, type StockHealthStatus, isOptionalStockHealthStatus } from "@/lib/stock-health/config";
import { cn } from "@/lib/utils";

const BAND_CLASS: Record<ShopStockBand, string> = {
  fail: "bg-rose-500/20 font-medium text-rose-700 dark:text-rose-300",
  pass: "bg-yellow-400/25 font-medium text-yellow-800 dark:text-yellow-200",
  full: "bg-emerald-500/20 font-medium text-emerald-700 dark:text-emerald-300",
};
const BANDS: ShopStockBand[] = ["fail", "pass", "full"];
/** Before the first load (the locations come with the data). Stable, so table memos hold. */
const NO_COLUMNS: ShopStockColumn[] = [];
const PERCENT_OPS = Object.keys(SHOP_STOCK_PERCENT_OP_LABELS) as ShopStockPercentOp[];
const FILTER_SELECT_CLASS = cn(SELECT_CLASS, "min-w-[150px]");

/** What one tab shows: its filtered rows and the filters, for "Export filtered". */
type ShopStockView = { rows: ShopStockRow[]; filters: string };

/** The page's views: Dashboard (first, default), the SHOPS and ONLINE tables, then NO ROP. */
type PanelTab = "dashboard" | ShopStockTab | "no_rop" | "locations";

/** A Dashboard card click: set that table's Location filter (nonce = a new click each time). */
type LocationRequest = { key: string; nonce: number };

function bandOf(cell: ShopStockCell | undefined): ShopStockBand | null {
  return cell?.percent == null ? null : shopStockBandOf(cell.percent);
}

function PercentCell({ cell }: { cell: ShopStockCell }) {
  const band = bandOf(cell);
  if (band === null) {
    return (
      <TableCell className="text-center text-muted-foreground">-</TableCell>
    );
  }
  return (
    <TableCell
      className={cn("text-right tabular-nums", BAND_CLASS[band])}
      title={`Stock ${formatNumber(cell.stock)} / ROP ${formatNumber(cell.rop)}`}
    >
      {formatPercent(cell.percent)}
    </TableCell>
  );
}

/**
 * One tab's table + filters. Location alone keeps SKUs with a ROP there; Colour / Percentage
 * alone keep SKUs with a matching cell in any column; with a Location = a matching cell in that
 * location. Colour + Percentage together must hold on the same cell. "-" cells never match.
 */
function ShopStockTable({
  tab,
  rows,
  columns,
  loading,
  onViewChange,
  locationRequest,
}: {
  tab: ShopStockTab;
  rows: ShopStockRow[] | null;
  columns: ShopStockColumn[];
  loading: boolean;
  /** Reports the rows shown + filters (must be a stable callback). */
  onViewChange: (tab: ShopStockTab, view: ShopStockView) => void;
  /** From a Dashboard card: show just that location (other filters cleared). */
  locationRequest?: LocationRequest | null;
}) {
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState<StockHealthStatus | "all">("all");
  const [location, setLocation] = useState<string>("all");
  const [colour, setColour] = useState<ShopStockColourFilter>("all");
  const [percentOp, setPercentOp] = useState<ShopStockPercentOp>("off");
  const [percentValue, setPercentValue] = useState("");
  const percentFilter = useMemo(
    () => parseShopStockPercentFilter(percentOp, percentValue),
    [percentOp, percentValue],
  );
  const filtered =
    search.trim() !== "" ||
    priority !== "all" ||
    location !== "all" ||
    colour !== "all" ||
    percentOp !== "off" ||
    percentValue.trim() !== "";

  const priorities = useMemo(
    () =>
      STOCK_HEALTH_STATUSES.filter(
        (status) =>
          !isOptionalStockHealthStatus(status) ||
          (rows ?? []).some((row) => row.priority === status),
      ),
    [rows],
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const columnKeys = columns.map((c) => c.key);
    return (rows ?? []).filter((row) => {
      if (
        q &&
        !row.commonSku.toLowerCase().includes(q) &&
        !(row.itemName ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      if (priority !== "all" && row.priority !== priority) return false;
      return shopStockRowMatchesCells(row, columnKeys, location, colour, percentFilter);
    });
  }, [rows, columns, search, priority, location, colour, percentFilter]);

  const filterText = useMemo(() => {
    const parts: string[] = [];
    if (search.trim()) parts.push(`SKU / item contains "${search.trim()}"`);
    if (priority !== "all") parts.push(`Priority = ${priority}`);
    if (location !== "all") {
      parts.push(
        `Location = ${columns.find((c) => c.key === location)?.label ?? location}`,
      );
    }
    if (colour !== "all") parts.push(`Colour = ${shopStockColourLabel(colour)}`);
    if (percentFilter)
      parts.push(`Percentage = ${shopStockPercentFilterLabel(percentFilter)}`);
    return parts.join(" · ");
  }, [search, priority, location, colour, percentFilter, columns]);

  useEffect(() => {
    onViewChange(tab, { rows: shown, filters: filterText });
  }, [onViewChange, tab, shown, filterText]);

  // A new Dashboard card click (new request object): show just that location.
  const [seenRequest, setSeenRequest] = useState(locationRequest);
  if (locationRequest !== seenRequest) {
    setSeenRequest(locationRequest);
    if (locationRequest) {
      setSearch("");
      setPriority("all");
      setColour("all");
      setPercentOp("off");
      setPercentValue("");
      setLocation(locationRequest.key);
    }
  }

  const clear = () => {
    setSearch("");
    setPriority("all");
    setLocation("all");
    setColour("all");
    setPercentOp("off");
    setPercentValue("");
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          SKU / item
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="h-9 w-48 font-normal text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Priority
          <select
            className={cn(FILTER_SELECT_CLASS, "font-normal text-foreground")}
            value={priority}
            onChange={(e) =>
              setPriority(e.target.value as StockHealthStatus | "all")
            }
          >
            <option value="all">All</option>
            {priorities.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Location
          <select
            className={cn(FILTER_SELECT_CLASS, "font-normal text-foreground")}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          >
            <option value="all">All</option>
            {columns.map((column) => (
              <option key={column.key} value={column.key}>
                {column.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Colour
          <select
            className={cn(FILTER_SELECT_CLASS, "font-normal text-foreground")}
            value={colour}
            onChange={(e) => setColour(e.target.value as ShopStockColourFilter)}
          >
            <option value="all">All</option>
            {BANDS.map((band) => (
              <option key={band} value={band}>
                {SHOP_STOCK_BAND_LABELS[band]}
              </option>
            ))}
            <option value="zero">{SHOP_STOCK_ZERO_LABEL}</option>
          </select>
        </label>
        <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          <span id={`shop-stock-percent-${tab}`}>Percentage</span>
          <div className="flex gap-2">
            <select
              aria-labelledby={`shop-stock-percent-${tab}`}
              className={cn(SELECT_CLASS, "min-w-[110px] font-normal text-foreground")}
              value={percentOp}
              onChange={(e) => setPercentOp(e.target.value as ShopStockPercentOp)}
            >
              {PERCENT_OPS.map((op) => (
                <option key={op} value={op}>
                  {SHOP_STOCK_PERCENT_OP_LABELS[op]}
                </option>
              ))}
            </select>
            <Input
              type="number"
              inputMode="decimal"
              aria-label="Percentage value"
              value={percentValue}
              onChange={(e) => setPercentValue(e.target.value)}
              placeholder="%"
              className="h-9 w-20 font-normal text-foreground"
            />
          </div>
        </div>
        {filtered ? (
          <Button variant="ghost" size="sm" onClick={clear}>
            <X className="mr-1 h-4 w-4" />
            Clear
          </Button>
        ) : null}
        <p className="ml-auto text-xs text-muted-foreground">
          {rows
            ? `${formatNumber(shown.length)} of ${formatNumber(rows.length)} Common SKUs`
            : ""}
        </p>
      </div>

      <Table
        containerClassName={cn(
          TABLE_CONTAINER_CLASS,
          loading && rows && "opacity-60",
        )}
        className={TABLE_CLASS}
      >
        <TableHeader className="sticky top-0 z-10">
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(HEAD_CLASS, "min-w-[220px] text-left")}>
              Item / Priority
            </TableHead>
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={cn(HEAD_CLASS, "w-[84px]")}
              >
                {column.label}
              </TableHead>
            ))}
            <TableHead className={cn(HEAD_CLASS, "w-[120px]")}>
              Status
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns.length + 2}
                className="h-32 text-center"
              >
                {loading ? (
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {rows ? "No matches." : "No data."}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ) : (
            shown.map((row) => (
              <TableRow key={row.commonSku}>
                <TableCell className="whitespace-normal">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{row.commonSku}</span>
                    <span
                      className={cn(
                        "inline-flex select-none items-center rounded-full px-1.5 py-px text-[10px] font-semibold ring-1 ring-inset",
                        priorityLabelClass(row.priority),
                      )}
                    >
                      {row.priority}
                    </span>
                  </div>
                  {row.itemName ? (
                    <div className="text-xs text-muted-foreground">
                      {row.itemName}
                    </div>
                  ) : null}
                </TableCell>
                {columns.map((column) => (
                  <PercentCell key={column.key} cell={row.cells[column.key]} />
                ))}
                <TableCell className="whitespace-nowrap text-xs tabular-nums">
                  <span className="text-rose-700 dark:text-rose-300">
                    Fail: {row.fail}
                  </span>
                  {" | "}
                  <span className="text-emerald-700 dark:text-emerald-300">
                    Pass: {row.pass}
                  </span>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Per Common SKU: stock / ROP per shop and Online (Shops tab), and Online per company
 * (Online tab). Same live ERP data, Excluded SKUs and OSF ROP as Stock Health → ROP Status.
 */
export function ShopStockStatusPanel({
  canManageLocations = false,
  companyOnly = false,
}: {
  /** store.shop_stock_locations.manage: the LOCATIONS tab and the "not on any card" warning. */
  canManageLocations?: boolean;
  /** Vault OS: one card per company, no Shops side. */
  companyOnly?: boolean;
}) {
  const tableTabs: readonly ShopStockTab[] = companyOnly ? ["online"] : SHOP_STOCK_TABS;
  const [data, setData] = useState<ShopStockStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<PanelTab>("dashboard");
  const [pendingItem, setPendingItem] = useState<ShopStockUnmappedItem | null>(null);
  const clearPendingItem = useCallback(() => setPendingItem(null), []);
  const addUnmappedItem = useCallback((item: ShopStockUnmappedItem) => {
    setPendingItem(item);
    setTab("locations");
  }, []);
  const [locationRequests, setLocationRequests] = useState<
    Partial<Record<ShopStockTab, LocationRequest>>
  >({});
  const openLocation = useCallback((t: ShopStockTab, key: string) => {
    setLocationRequests((prev) => ({
      ...prev,
      [t]: { key, nonce: (prev[t]?.nonce ?? 0) + 1 },
    }));
    setTab(t);
  }, []);
  const [exporting, setExporting] = useState(false);
  const [exportingFiltered, setExportingFiltered] = useState(false);
  const [views, setViews] = useState<
    Partial<Record<ShopStockTab, ShopStockView>>
  >({});
  const reportView = useCallback((t: ShopStockTab, view: ShopStockView) => {
    setViews((prev) => ({ ...prev, [t]: view }));
  }, []);
  const [noRopView, setNoRopView] = useState<NoRopView | null>(null);
  const activeView =
    tab === "dashboard" || tab === "locations"
      ? undefined
      : tab === "no_rop"
        ? (noRopView ?? undefined)
        : views[tab];

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/store/shop-stock-status${refresh ? "?refresh=1" : ""}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(body.error || "Failed to load Shop Stock Status");
      setData(body as ShopStockStatus);
    } catch (error) {
      notify.error(
        error instanceof Error
          ? error.message
          : "Failed to load Shop Stock Status",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const exportSheets = async () => {
    setExporting(true);
    try {
      await downloadFile(
        "/api/admin/store/shop-stock-status/export",
        "shop-stock-status.xlsx",
      );
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  /** This tab only, the rows on screen (filters applied) — the main export is unchanged. */
  const exportFiltered = async () => {
    if (!data || !activeView) return;
    setExportingFiltered(true);
    try {
      if (tab === "no_rop") {
        await downloadFile(
          "/api/admin/store/shop-stock-status/export/no-rop",
          "shop-stock-status-no-rop-filtered.xlsx",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              channel: noRopView?.channel ?? "shops",
              rows: activeView.rows,
              filters: activeView.filters,
              fetchedAt: data.fetchedAt,
            }),
          },
        );
        return;
      }
      await downloadFile(
        "/api/admin/store/shop-stock-status/export/filtered",
        "shop-stock-status-filtered.xlsx",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tab,
            rows: activeView.rows,
            filters: activeView.filters,
            fetchedAt: data.fetchedAt,
          }),
        },
      );
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Export failed");
    } finally {
      setExportingFiltered(false);
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Gauge className="h-8 w-8 text-primary" aria-hidden />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Shop Stock Status
          </h1>
          <p className="text-sm text-muted-foreground">
            Stock as % of ROP per {companyOnly ? "company" : "shop and Online"}, for every Common SKU.
          </p>
        </div>
        {/* Outside the tabs: one file with both sheets (SHOP + ONLINE), all Common SKUs. */}
        <Button
          variant="outline"
          className="ml-auto"
          onClick={() => void exportSheets()}
          disabled={exporting || loading}
        >
          {exporting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Download className="mr-2 h-4 w-4" />
          )}
          {exporting ? "Preparing…" : companyOnly ? "Export" : "Export (SHOP + ONLINE)"}
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as PanelTab)}>
        <TabsList className="h-auto w-full justify-start gap-1 sm:w-fit">
          <TabsTrigger value="dashboard">DASHBOARD</TabsTrigger>
          {tableTabs.map((t) => (
            <TabsTrigger key={t} value={t}>
              {companyOnly ? "COMPANIES" : SHOP_STOCK_TAB_LABELS[t]}
            </TabsTrigger>
          ))}
          <TabsTrigger value="no_rop">NO ROP</TabsTrigger>
          {canManageLocations ? (
            <TabsTrigger value="locations">
              LOCATIONS
              {unmappedCount(data?.unmapped) > 0 ? (
                <AlertTriangle className="ml-1 h-3.5 w-3.5 text-amber-500" aria-label="Not on any card" />
              ) : null}
            </TabsTrigger>
          ) : null}
        </TabsList>

        <Card className="mt-4">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <div className="space-y-1">
              <CardTitle className="text-base">
                {tab === "dashboard"
                  ? "Dashboard"
                  : tab === "shops"
                    ? "Shops + Online"
                    : tab === "no_rop"
                      ? "No ROP - With Stock"
                      : tab === "locations"
                        ? "Locations"
                        : companyOnly
                          ? "By company"
                          : "Online by company"}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {tab === "locations"
                  ? `The ${companyOnly ? "companies" : "shops and online companies"} (cards): their ERP warehouses and OSF ROP columns, card order, on / off.`
                  : !data
                  ? "Common SKUs by stock against ROP."
                  : tab === "dashboard"
                    ? `Live ERP stock (website drafts with no stock left out) as of ${formatAppIsoDateTime(data.fetchedAt)}. Per location: Total ROP and Total Stock of the Common SKUs with a ROP there; Fulfilment = Total Stock ÷ Total ROP. Click a card to open its table.`
                    : tab === "no_rop"
                      ? `Live ERP stock (website drafts with no stock left out) as of ${formatAppIsoDateTime(data.fetchedAt)}. Items with stock but no ROP in at least one location; cells show the stock there, - = that location has a ROP or no stock. Total = the stock of the shown cells.`
                      : `Live ERP stock (website drafts with no stock left out) as of ${formatAppIsoDateTime(data.fetchedAt)}. Hover a % for its stock and ROP; - = no ROP (not counted).`}
              </p>
              {/* Colour rules for the % cells (stock ÷ ROP × 100); the Dashboard has its own legend. */}
              <div
                className={cn(
                  "flex flex-wrap items-center gap-2 pt-1 text-xs",
                  (tab === "dashboard" || tab === "no_rop" || tab === "locations") && "hidden",
                )}
              >
                <span className="text-muted-foreground">
                  Colours (stock as % of ROP):
                </span>
                {BANDS.map((band) => (
                  <span
                    key={band}
                    className={cn("rounded px-2 py-0.5", BAND_CLASS[band])}
                  >
                    {SHOP_STOCK_BAND_LABELS[band]}
                  </span>
                ))}
                <span className="text-muted-foreground">
                  Status: Fail = red cells, Pass = yellow + green cells.
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {tab !== "dashboard" && tab !== "locations" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void exportFiltered()}
                  disabled={
                    exportingFiltered ||
                    loading ||
                    !activeView ||
                    activeView.rows.length === 0
                  }
                  title={
                    activeView?.filters
                      ? `This tab, filtered: ${activeView.filters}`
                      : "This tab, all Common SKUs (no filters applied)"
                  }
                >
                  {exportingFiltered ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="mr-2 h-4 w-4" />
                  )}
                  {exportingFiltered
                    ? "Preparing…"
                    : `Export filtered (${formatNumber(activeView?.rows.length ?? 0)})`}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void load(true)}
                disabled={loading}
              >
                <RefreshCw
                  className={cn("mr-2 h-4 w-4", loading && "animate-spin")}
                />
                {loading ? "Loading ERP stock…" : "Refresh"}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <TabsContent value="dashboard" className="mt-0">
              {canManageLocations ? (
                <ShopStockUnmappedBanner unmapped={data?.unmapped} onAdd={addUnmappedItem} />
              ) : null}
              <ShopStockStatusDashboard
                data={data}
                loading={loading}
                onOpenLocation={openLocation}
                companyOnly={companyOnly}
              />
            </TabsContent>
            {/* forceMount keeps each tab's filters when switching; hidden while inactive. */}
            {tableTabs.map((t) => (
              <TabsContent
                key={t}
                value={t}
                forceMount
                className="mt-0 data-[state=inactive]:hidden"
              >
                <ShopStockTable
                  tab={t}
                  rows={data?.tabs[t] ?? null}
                  columns={data?.columns[t] ?? NO_COLUMNS}
                  loading={loading}
                  onViewChange={reportView}
                  locationRequest={locationRequests[t] ?? null}
                />
              </TabsContent>
            ))}
            <TabsContent
              value="no_rop"
              forceMount
              className="mt-0 data-[state=inactive]:hidden"
            >
              <ShopStockNoRopTable
                shopsRows={data?.tabs.shops ?? null}
                onlineRows={data?.tabs.online ?? null}
                columns={data?.columns ?? null}
                loading={loading}
                onViewChange={setNoRopView}
                companyOnly={companyOnly}
              />
            </TabsContent>
            {canManageLocations ? (
              <TabsContent value="locations" className="mt-0">
                <ShopStockLocationsManager
                  unmapped={data?.unmapped}
                  onChanged={() => void load(false)}
                  pendingItem={pendingItem}
                  onPendingHandled={clearPendingItem}
                  companyOnly={companyOnly}
                />
              </TabsContent>
            ) : null}
          </CardContent>
        </Card>
      </Tabs>
    </div>
  );
}
