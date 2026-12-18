"use client";
import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { monthEnd } from "@/lib/meta-ads/model";

function currentMonth() {
  return formatAppIsoDate(new Date()).slice(0, 7);
}
function summaryStart(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return "";
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 6, 1)).toISOString().slice(0, 7);
}
export function MetaAdsReportPanel({ canGenerate }: { canGenerate: boolean }) {
  const [month, setMonth] = useState(currentMonth), [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(() => `${month}-01`), [to, setTo] = useState(() => monthEnd(month));
  const [summaryFrom, setSummaryFrom] = useState(() => summaryStart(month));
  const [accounts, setAccounts] = useState<string[]>([]), [account, setAccount] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [warnings, setWarnings] = useState<string[]>([]);
  const [progress, setProgress] = useState({ percent: 0, message: "" });
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/meta-ads-report", { signal: controller.signal, cache: "no-store" }).then(async response => {
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Unable to load Meta account settings");
      setAccounts(data.accounts); setAccount(data.accounts[0] ?? "");
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Unable to load settings"); }).finally(() => setLoading(false));
    return () => controller.abort();
  }, []);
  async function generate() {
    if (busy || !canGenerate) return;
    setBusy(true); setError(""); setWarnings([]); setProgress({ percent: 0, message: "Starting report" });
    try {
      const response = await fetch("/api/admin/meta-ads-report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account, from: custom ? from : `${month}-01`, to: custom ? to : monthEnd(month), summaryFrom }) });
      if (!response.ok) { const data = await response.json().catch(() => null); throw new Error(data?.error || `Report request failed (${response.status})`); }
      if (!response.body) throw new Error("Report download stream is unavailable");
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let pending = "", completed = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          pending += decoder.decode(value, { stream: !done });
          let newline: number;
          while ((newline = pending.indexOf("\n")) >= 0) {
            const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
            if (!line.trim()) continue;
            const event = JSON.parse(line);
            if (event.type === "error") throw new Error(event.message);
            if (event.type === "progress") setProgress({ percent: event.percent, message: event.message });
            if (event.type === "complete") {
              const bytes = Uint8Array.from(atob(event.file), c => c.charCodeAt(0));
              const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
              const a = document.createElement("a"); a.href = url; a.download = event.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
              setWarnings(event.warnings); setProgress({ percent: 100, message: "Report downloaded" }); completed = true; notify.success("Meta Ads report downloaded");
            }
          }
          if (done) break;
        }
        if (!completed) throw new Error("The report connection ended before completion. No complete report was downloaded.");
      } finally { await reader.cancel().catch(() => undefined); }
    } catch (e) { const message = e instanceof Error ? e.message : "Report generation failed"; setError(message); notify.error(message); }
    finally { setBusy(false); }
  }
  return <section className="space-y-6 rounded-2xl border bg-card p-6">
    <div><h1 className="text-2xl font-semibold">Meta Ads Reports</h1><p className="mt-2 text-muted-foreground">Generate the seven-sheet Excel report directly from Meta. Advertising data and generated reports are not stored in Cosmo.</p></div>
    <fieldset disabled={busy || loading} className="space-y-4">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={custom} onChange={e => setCustom(e.target.checked)} />Use a custom date range</label>
      <div className="flex flex-wrap gap-4">
        {!custom ? <label className="space-y-1 text-sm">Reporting month<Input type="month" value={month} onChange={e => { const value = e.target.value; setMonth(value); setSummaryFrom(summaryStart(value)); if (value) { setFrom(`${value}-01`); setTo(monthEnd(value)); } }} /></label> : <>
          <label className="space-y-1 text-sm">From date<Input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
          <label className="space-y-1 text-sm">To date<Input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
        </>}
        <label className="space-y-1 text-sm">Monthly Summary starting month<Input type="month" value={summaryFrom} max={(custom ? from : month).slice(0, 7)} onChange={e => setSummaryFrom(e.target.value)} /></label>
        {accounts.length > 1 && <label className="space-y-1 text-sm">Advertising account<select className="block h-10 rounded border bg-background px-3" value={account} onChange={e => setAccount(e.target.value)}>{accounts.map(id => <option key={id}>{id}</option>)}</select></label>}
      </div>
      <p className="text-sm text-muted-foreground">Monthly Summary starts on the first of the selected month and runs through the report end date. Partial months are labelled. Website Purchases uses current synced Shopify selling prices where products match. Total Sales is estimated as purchases × price. Unmatched prices remain editable in Excel.</p>
      <Button onClick={() => void generate()} disabled={busy || loading || !canGenerate || !account || !summaryFrom || (custom ? !from || !to : !month)}>{busy || loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}{loading ? "Loading settings…" : busy ? "Generating…" : "Generate & Download Report"}</Button>
      {!canGenerate && <p className="text-sm text-muted-foreground">Generate Meta Ads Reports permission is required to download reports.</p>}
    </fieldset>
    {progress.message && <div role="status" className="space-y-2"><p className="text-sm">{progress.message}</p><progress aria-label="Report generation progress" className="h-2 w-full" max={100} value={progress.percent} /></div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!!warnings.length && <div className="space-y-2 rounded border border-amber-500/40 p-4"><h2 className="font-semibold">Report notes</h2><ul className="list-disc space-y-1 pl-5 text-sm">{warnings.map(w => <li key={w}>{w}</li>)}</ul><p className="text-sm">These notes are also included as Excel cell comments.</p></div>}
  </section>;
}
