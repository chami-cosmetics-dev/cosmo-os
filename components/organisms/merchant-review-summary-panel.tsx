"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import { readMerchantReviewResponse } from "@/lib/merchant-review-response";
import { reviewSummaryColumns, reviewSummaryNotes, summaryDateRange, type MerchantReviewSummary, type ReviewSummaryRow } from "@/lib/merchant-review-summary";
import { countCustomerReviews, type ReviewCountCatalog, type ReviewCountPage } from "@/lib/merchant-review-customer-count";
import { formatAppDateTime } from "@/lib/format-datetime";

async function fetchCountData<T>(query: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/admin/merchant-reviews/summary/customer-count?${query}`, { cache: "no-store", signal });
  const data = await readMerchantReviewResponse<T & { error?: string }>(response);
  if (!response.ok) throw new Error(data.error || "Could not count TrustShop reviews.");
  return data;
}

export function MerchantReviewSummaryPanel({ defaultFrom, defaultTo }: { defaultFrom: string; defaultTo: string }) {
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [report, setReport] = useState<MerchantReviewSummary | null>(null);
  const [busy, setBusy] = useState<"generate" | "saved" | "count" | "download" | null>(null);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const counting = useRef<AbortController | null>(null);
  useEffect(() => () => counting.current?.abort(), []);
  const stale = report && (report.range.from !== from || report.range.to !== to);

  async function handleGenerate() {
    setBusy("generate");
    setReport(null);
    setProgress({ completed: 0, total: 0 });
    const controller = new AbortController();
    counting.current = controller;
    try {
      summaryDateRange(from, to);
      const response = await fetch(`/api/admin/merchant-reviews/summary?${new URLSearchParams({ from, to })}`, { cache: "no-store", signal: controller.signal });
      const data = await readMerchantReviewResponse<MerchantReviewSummary & { error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Could not generate the report.");
      setReport(data);
      if (data.customer.status === "ready") { notify.success("Saved review report loaded."); return; }
      setBusy("count");
      try {
        const catalog = await fetchCountData<ReviewCountCatalog>(new URLSearchParams({ from, to }), controller.signal);
        const customer = await countCustomerReviews(data, catalog,
          (productId, page) => fetchCountData<ReviewCountPage>(new URLSearchParams({ from, to, productId: String(productId), page: String(page) }), controller.signal),
          { signal: controller.signal, onProgress: (completed, total) => setProgress({ completed, total }) });
        setReport({ ...data, customer });
        notify.success("Review summary and Customer total generated.");
      } catch (error) {
        const message = controller.signal.aborted ? "Customer review counting was stopped. Generate the report again to include Customer and Grand Total."
          : error instanceof Error ? error.message : "Could not complete the Customer review count.";
        controller.abort();
        setReport({ ...data, customer: { ...data.customer, message } });
        notify.error(message);
      }
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not generate the report."); }
    finally { counting.current = null; setBusy(null); }
  }

  async function handleLoadSaved() {
    setBusy("saved");
    try {
      const response = await fetch("/api/admin/merchant-reviews/summary?saved=latest", { cache: "no-store" });
      const data = await readMerchantReviewResponse<MerchantReviewSummary & { error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Could not load the saved report.");
      setFrom(data.range.from); setTo(data.range.to); setReport(data);
      notify.success("Saved review report loaded.");
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not load the saved report."); }
    finally { setBusy(null); }
  }

  async function handleDownload() {
    if (!report || stale) return;
    setBusy("download");
    try {
      const { buildMerchantReviewSummaryWorkbook } = await import("@/lib/merchant-review-summary-excel");
      const bytes = await buildMerchantReviewSummaryWorkbook(report).xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `merchant-review-summary-${report.range.from}-to-${report.range.to}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify.success("Review summary downloaded.");
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not download the report."); }
    finally { setBusy(null); }
  }

  const cells = (row: ReviewSummaryRow) => reviewSummaryColumns.map(({ key }) => <td key={key} className="px-3 py-3 text-right tabular-nums">{
    key === "percentage" ? (row.percentage === null ? "—" : `${Math.round(row.percentage * 100)}%`) : row[key].toLocaleString()
  }</td>);

  return <details className="rounded-xl border border-border/70">
    <summary className="cursor-pointer px-5 py-4 font-semibold">Review summary report</summary>
    <div className="space-y-5 border-t border-border/50 p-5">
      <p className="text-sm text-muted-foreground">Merchant totals for completed orders and reviews collected. These dates are independent of the order queue filters.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-2 text-sm">Report start<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} disabled={!!busy} /></label>
        <label className="space-y-2 text-sm">Report end<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} disabled={!!busy} /></label>
        <Button type="button" onClick={handleGenerate} disabled={!!busy}>{(busy === "generate" || busy === "count") && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy === "generate" ? "Generating…" : busy === "count" ? "Counting TrustShop reviews…" : "Generate report"}</Button>
        {busy === "count" && <Button type="button" variant="outline" onClick={() => counting.current?.abort()}>Stop counting</Button>}
        <Button type="button" variant="outline" onClick={handleLoadSaved} disabled={!!busy}>{busy === "saved" && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy === "saved" ? "Loading…" : "Load latest saved report"}</Button>
        <Button type="button" variant="outline" onClick={handleDownload} disabled={!!busy || !report || !!stale}>{busy === "download" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}{busy === "download" ? "Downloading…" : "Download Excel"}</Button>
      </div>
      {busy === "count" && <p role="status" className="text-sm text-muted-foreground">{progress.total ? `Checked ${progress.completed.toLocaleString()} of ${progress.total.toLocaleString()} products. ` : "Loading the synced product catalog. "}Customer review details are not saved.</p>}
      {stale && <p className="text-sm text-muted-foreground">Dates changed. Generate the report again to update the results.</p>}
      {report && <>
        <p className="text-sm font-medium">{report.range.from} to {report.range.to}</p>
        {report.savedAt && <p className="text-sm text-muted-foreground">Saved overnight report · counted {formatAppDateTime(report.savedAt)} (Sri Lanka time). No live product scan was needed.</p>}
        {!!report.excludedCosmoReviewCount && <p className="text-sm text-muted-foreground">{report.excludedCosmoReviewCount} linked reviews for non-merchant staff are excluded from the merchant rows and Grand Total. They are not counted as Customer reviews.</p>}
        <div className="overflow-x-auto rounded-lg border border-border/70">
          <table className="w-full min-w-[1150px] text-sm">
            <thead className="bg-muted"><tr><th scope="col" className="px-3 py-3 text-left">Merchant</th>{reviewSummaryColumns.map(({ key, label }) => <th key={key} scope="col" className="px-3 py-3 text-right">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-border/50">{report.rows.map((row) => <tr key={row.merchantId}><th scope="row" className="px-3 py-3 text-left font-medium whitespace-nowrap">{row.merchant}</th>{cells(row)}</tr>)}</tbody>
            <tfoot className="border-t border-border bg-muted/50">
              <tr className="font-semibold"><th scope="row" className="px-3 py-3 text-left">Total</th>{cells(report.total)}</tr>
              <tr><th scope="row" className="px-3 py-3 text-left font-medium">Customer</th><td colSpan={8} /><td className="px-3 py-3 text-right">{report.customer.count?.toLocaleString() ?? "Pending"}</td><td /></tr>
              <tr className="font-semibold"><th scope="row" className="px-3 py-3 text-left">Grand Total</th><td colSpan={8} /><td className="px-3 py-3 text-right">{report.customer.count === null ? "Pending" : (report.total.reviewsCollected + report.customer.count).toLocaleString()}</td><td /></tr>
            </tfoot>
          </table>
        </div>
        {!report.rows.length && <p className="text-sm text-muted-foreground">No completed orders or saved reviews were found for this period.</p>}
        {report.customer.count === null && <p className="text-sm text-muted-foreground">{report.customer.message ?? "Customer and Grand Total are pending a verified TrustShop count for this period."}</p>}
        {report.customer.status === "ready" && <p className="text-sm text-muted-foreground">{report.customer.totalReviews?.toLocaleString()} TrustShop reviews − {report.cosmoReviewCount.toLocaleString()} saved reviews = {report.customer.count?.toLocaleString()} Customer reviews. Checked {report.customer.productsChecked?.toLocaleString()} synced or previously reviewed products.</p>}
        {report.missingReviewDates > 0 && <p className="text-sm text-amber-600">{report.missingReviewDates} saved reviews have no valid TrustShop posting date and are excluded from period review counts.</p>}
        <details className="text-sm text-muted-foreground"><summary className="cursor-pointer font-medium">How this report is calculated</summary><ul className="mt-3 list-disc space-y-2 pl-5">{reviewSummaryNotes.map((note) => <li key={note}>{note}</li>)}</ul></details>
      </>}
    </div>
  </details>;
}
