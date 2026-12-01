"use client";

import { useEffect, useState } from "react";
import { Download, Loader2, Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import { formatAppIsoDate } from "@/lib/format-datetime";
import type { OsfVariant } from "@/lib/osf/vat-membership";

type Vendor = { id: string; name: string };
type PriorityOption = { id: string; name: string };

function currentMonthColombo(): string {
  return formatAppIsoDate(new Date()).slice(0, 7);
}

function todayColombo(): string {
  return formatAppIsoDate(new Date());
}

function fallbackFilename(variant: OsfVariant, asOfDate: string, belowThresholdOnly: boolean): string {
  if (belowThresholdOnly) {
    if (variant === "vat") return `OSF-reorder-vat-items-${asOfDate}.xlsx`;
    if (variant === "non_vat") return `OSF-reorder-non-vat-${asOfDate}.xlsx`;
    return `OSF-reorder-${asOfDate}.xlsx`;
  }
  if (variant === "vat") return `OSF-vat-items-${asOfDate}.xlsx`;
  if (variant === "non_vat") return `OSF-non-vat-${asOfDate}.xlsx`;
  return `OSF-${asOfDate}.xlsx`;
}

function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="([^"]+)"/i.exec(header);
  return match?.[1]?.trim() || null;
}

export function OsfGeneratePanel({ canReorderOnly = false }: { canReorderOnly?: boolean }) {
  const [salesMonth, setSalesMonth] = useState(currentMonthColombo);
  const [asOfDate, setAsOfDate] = useState(todayColombo);
  const [skuPrefix, setSkuPrefix] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [itemStatus, setItemStatus] = useState("");
  const [osfVariant, setOsfVariant] = useState<OsfVariant>("main");
  const [maxStockPct, setMaxStockPct] = useState("");
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [priorities, setPriorities] = useState<PriorityOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyMode, setBusyMode] = useState<"full" | "reorder" | "portal" | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [portalLink, setPortalLink] = useState<string | null>(null);

  const variantDrivesMembership = osfVariant === "vat" || osfVariant === "non_vat";
  const historicalAsOf = /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) && asOfDate < todayColombo();

  useEffect(() => {
    fetch("/api/admin/vendors")
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Vendor[]) => setVendors(Array.isArray(list) ? list : []))
      .catch(() => undefined);
    fetch("/api/admin/product-items/page-data?page=1&limit=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { priorities?: PriorityOption[] } | null) => {
        if (data?.priorities) setPriorities(data.priorities);
      })
      .catch(() => undefined);
  }, []);

  function parseMaxStockPct(): number | undefined {
    const pctTrim = historicalAsOf ? "" : maxStockPct.trim();
    if (!pctTrim) return undefined;
    const n = Number(pctTrim);
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      throw new Error("Stock below % of ROP must be 1–100 or blank");
    }
    return n;
  }

  function osfLabel(): string {
    if (osfVariant === "vat") return "VAT Items OSF";
    if (osfVariant === "non_vat") return "Others (Non-VAT) OSF";
    return "Main OSF";
  }

  /** Same generate API as the Generate OSF button (workbook download). */
  async function runGenerateWorkbook(belowThresholdOnly: boolean): Promise<number> {
    const maxStockPctOfRop = parseMaxStockPct();
    const res = await fetch("/api/admin/osf/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        salesMonth,
        asOfDate,
        osfVariant,
        includeInactive: false,
        belowThresholdOnly,
        ...(skuPrefix.trim() ? { skuPrefix: skuPrefix.trim() } : {}),
        ...(vendorId ? { vendorIds: [vendorId] } : {}),
        ...(!variantDrivesMembership && itemStatus
          ? { itemStatusCategories: [itemStatus] }
          : {}),
        ...(!historicalAsOf && maxStockPctOfRop != null ? { maxStockPctOfRop } : {}),
      }),
    });

    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      const code = json.code as string | undefined;
      let message = json.error ?? `Generate failed (${res.status})`;
      if (code === "HISTORICAL_ROP_UNAVAILABLE") {
        message =
          "Past as-of date has no ROP history, so stock % of ROP and reorder-only stay off.";
      }
      if (code === "ERP_UNAVAILABLE") {
        message =
          "ERP is unreachable or credentials are missing. Stock and cost were not invented — fix ERP, then retry. ROP/OGF can still be set in the editor independently.";
      }
      setErrorDetail(json.detail ?? null);
      throw new Error(message);
    }

    const rowCount = Number(res.headers.get("X-OSF-Row-Count") ?? "0");
    const pctFilter = historicalAsOf ? "" : maxStockPct.trim();
    if (rowCount === 0 && (belowThresholdOnly || pctFilter)) {
      throw new Error(
        pctFilter
          ? `No SKUs with assigned ROP and stock below ${pctFilter}% of ROP.`
          : "No SKUs below reorder threshold — set warehouse ROPs first; only SKUs with stock/ROP under the threshold % are included.",
      );
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download =
      filenameFromContentDisposition(res.headers.get("Content-Disposition")) ??
      fallbackFilename(osfVariant, asOfDate, belowThresholdOnly);
    a.click();
    URL.revokeObjectURL(url);
    return rowCount;
  }

  async function pushToSupplierPortal(): Promise<{ count: number; link: string | null; replay: boolean }> {
    const maxStockPctOfRop = parseMaxStockPct();
    const priorityName =
      !variantDrivesMembership && itemStatus
        ? priorities.find((p) => p.id === itemStatus)?.name ?? itemStatus
        : undefined;
    const res = await fetch("/api/admin/osf/generate/send-to-portal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        osfVariant,
        ...(skuPrefix.trim() ? { skuPrefix: skuPrefix.trim() } : {}),
        ...(vendorId ? { vendorId } : {}),
        ...(priorityName ? { priority: priorityName } : {}),
        ...(maxStockPctOfRop != null ? { maxStockPctOfRop } : {}),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorDetail(typeof json.detail === "string" ? json.detail : null);
      throw new Error(json.error ?? `Send failed (${res.status})`);
    }
    return {
      count: Number(json.itemCount ?? 0),
      link: typeof json.deepLinkUrl === "string" ? json.deepLinkUrl : null,
      replay: Boolean(json.replay),
    };
  }

  async function sendToSupplierPortal() {
    setBusy(true);
    setErrorDetail(null);
    setPortalLink(null);
    try {
      if (historicalAsOf) {
        throw new Error("Past as-of date cannot send live reorder qty to Supplier Portal.");
      }
      if (!salesMonth) {
        throw new Error("Sales month is required to generate OSF before send.");
      }

      setBusyMode("full");
      await runGenerateWorkbook(false);
      notify.success(`${osfLabel()} generated — sending to Supplier Portal…`);

      setBusyMode("portal");
      const { count, link, replay } = await pushToSupplierPortal();
      setPortalLink(link);
      notify.success(
        replay
          ? `Already on Supplier Portal (${count} lines) — open the import link`
          : `Sent ${count} reorder line${count === 1 ? "" : "s"} to Supplier Portal`,
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Send to Supplier Portal failed");
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  }

  async function generate(belowThresholdOnly: boolean) {
    setBusy(true);
    setBusyMode(belowThresholdOnly ? "reorder" : "full");
    setErrorDetail(null);
    try {
      await runGenerateWorkbook(belowThresholdOnly);
      notify.success(
        belowThresholdOnly ? `Reorder-only ${osfLabel()} downloaded` : `${osfLabel()} downloaded`,
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Generate failed");
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-medium">Generate OSF</h3>
        <p className="text-sm text-muted-foreground">
          Main = full catalog. Discounted Price = live Shopify sell. VAT Items =
          ERP Product Priority Vat only. Others (Non-VAT) excludes Vat. Missing ERP
          stock/cost stays blank. A past as-of date replays stock, sales, and
          purchases through that day. ROP, order qty, Shopify price, OGF, and target
          rate stay blank.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-medium">
          OSF variant
          <select
            className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
            value={osfVariant}
            onChange={(e) => setOsfVariant(e.target.value as OsfVariant)}
            disabled={busy}
          >
            <option value="main">Main OSF</option>
            <option value="vat">VAT Items OSF</option>
            <option value="non_vat">Others (Non-VAT) OSF</option>
          </select>
        </label>
        <label className="text-xs font-medium">
          Sales month
          <Input
            type="month"
            className="mt-1"
            value={salesMonth}
            onChange={(e) => setSalesMonth(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="text-xs font-medium">
          As-of date
          <Input
            type="date"
            className="mt-1"
            value={asOfDate}
            onChange={(e) => setAsOfDate(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="text-xs font-medium">
          SKU prefix (optional)
          <Input
            className="mt-1"
            value={skuPrefix}
            placeholder="e.g. CAN"
            onChange={(e) => setSkuPrefix(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="text-xs font-medium">
          Brand / vendor (optional)
          <select
            className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
            disabled={busy}
          >
            <option value="">All</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          ERP Product Priority (optional)
          <select
            className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
            value={variantDrivesMembership ? "" : itemStatus}
            onChange={(e) => setItemStatus(e.target.value)}
            disabled={busy || variantDrivesMembership}
          >
            <option value="">All</option>
            {priorities
              .filter((p) => p.name.trim().toLowerCase() !== "discontinue")
              .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          Stock below % of ROP (optional)
          <Input
            type="number"
            min={1}
            max={100}
            step="any"
            inputMode="decimal"
            className="mt-1"
            value={maxStockPct}
            placeholder="e.g. 27.5"
            onChange={(e) => setMaxStockPct(e.target.value)}
            disabled={busy || historicalAsOf}
          />
        </label>
      </div>

      {variantDrivesMembership ? (
        <p className="text-xs text-muted-foreground">
          {osfVariant === "vat"
            ? "VAT Items OSF membership uses ERP Product Priority = Vat (ERP1 or ERP2). Priority dropdown is ignored. Total ROP uses Cosmetics.lk ROP only; shop ROPs show for planning."
            : "Others (Non-VAT) OSF excludes SKUs with ERP Product Priority = Vat. Priority dropdown is ignored."}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() => void generate(false)}
          disabled={busy || !salesMonth}
        >
          {busyMode === "full" ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Download className="size-4" />
          )}
          {busyMode === "full" ? "Generating…" : "Generate OSF"}
        </Button>
        {canReorderOnly && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void generate(true)}
            disabled={busy || !salesMonth || historicalAsOf}
          >
            {busyMode === "reorder" ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Download className="size-4" />
            )}
            {busyMode === "reorder" ? "Generating…" : "Download reorder-only OSF"}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={() => void sendToSupplierPortal()}
          disabled={busy || historicalAsOf || !salesMonth}
        >
          {busyMode === "full" || busyMode === "portal" ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Send className="size-4" />
          )}
          {busyMode === "full"
            ? "Generating OSF…"
            : busyMode === "portal"
              ? "Sending…"
              : "Send to Supplier Portal"}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        Send to Supplier Portal first generates the OSF workbook (same as Generate OSF — download),
        then pushes SKUs with TOTAL ORDER QTY &gt; 0 into the Portal OSF board and Draft import.
        One-time push — later OSF changes are not automatic until always-on Cosmo sync is turned on.
      </p>
      {portalLink ? (
        <p className="text-sm" role="status">
          <a className="underline" href={portalLink} target="_blank" rel="noreferrer">
            Open Supplier Portal import
          </a>
        </p>
      ) : null}

      {historicalAsOf ? (
        <p className="text-xs text-muted-foreground">
          Past as-of date. Stock comes from the ERP stock ledger through that day.
          Latest cost is the last purchase on or before that day. ROP, order qty,
          Shopify price, OGF, target rate, and margins stay blank. Reorder filter
          stays off because ROP history is not stored.
        </p>
      ) : null}
      {maxStockPct.trim() && !historicalAsOf ? (
        <p className="text-xs text-muted-foreground">
          Workbook includes only SKUs with warehouse ROP set and total stock ÷ total ROP
          strictly below {maxStockPct.trim()}%. SKUs without ROP are skipped.
          {osfVariant === "vat" ? " For VAT Items OSF, total ROP is Cosmetics.lk ROP only." : ""}
        </p>
      ) : null}
      {canReorderOnly && (
        <p className="text-xs text-muted-foreground">
          Reorder-only includes SKUs with warehouse ROP set and total stock ÷ total ROP below
          that SKU’s threshold (default 70%). SKUs without ROP are skipped.
        </p>
      )}
      {errorDetail && (
        <p className="text-xs text-destructive/90 whitespace-pre-wrap">{errorDetail}</p>
      )}
    </div>
  );
}
