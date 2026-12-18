"use client";
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { DEFAULT_ERROR_NUMBERS, type ErrorNumbersReport } from "@/lib/reports/error-numbers";
import type { CustomerNumberSummary } from "@/lib/reports/customer-number-summary";
import { CustomerReportSettings } from "./customer-report-settings";
import { CUSTOMER_COLORS, customerChannelBreakdown } from "@/lib/reports/customer-report-presentation";
const NO_MERCHANTS: string[] = [];
type CustomerReport = ErrorNumbersReport & { outletCustomers: CustomerNumberSummary; onlineCustomers: CustomerNumberSummary; availableOnlineMerchants: string[] };

export function ErrorNumbersReportPanel() {
  const [view, setView] = useState<"report" | "settings">("report");
  const [to, setTo] = useState(() => formatAppIsoDate(new Date()));
  const [from, setFrom] = useState(() => `${formatAppIsoDate(new Date()).slice(0, 7)}-01`);
  const [numbers, setNumbers] = useState(DEFAULT_ERROR_NUMBERS.join(", "));
  const [report, setReport] = useState<CustomerReport | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | null>(null);
  const [error, setError] = useState("");
  async function load() {
    if (busy) return;
    setBusy("load"); setError(""); setReport(null);
    try {
      const response = await fetch("/api/admin/contacts/error-numbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to, numbers: numbers.split(/[,\n;]+/).map(s => s.trim()).filter(Boolean) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Report failed");
      setReport(data);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to load report";
      setError(message); toast.error(message);
    } finally { setBusy(null); }
  }
  async function download() {
    if (!report || busy) return;
    setBusy("export");
    try {
      const { default: ExcelJS } = await import("exceljs");
      const { addCustomerReportCharts } = await import("@/lib/reports/customer-report-charts");
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Error Numbers", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }] });
      sheet.addRow(["Error Numbers", `${report.from} to ${report.to}`]);
      sheet.addRow(["POS invoices only; voided and returned-to-store invoices excluded."]);
      sheet.addRow(["Shipping phone matches", report.numbers.join(", ")]);
      sheet.addRow(["Customer phone / Outlet / Merchant", ...report.days.map(day => new Date(`${day}T00:00:00Z`)), "Grand Total"]);
      sheet.getColumn(1).width = 48;
      for (let col = 2; col <= report.days.length + 1; col++) {
        sheet.getColumn(col).width = 4.5;
        const header = sheet.getRow(4).getCell(col);
        header.numFmt = "d-mmm";
        header.alignment = { textRotation: 90, horizontal: "center", vertical: "middle" };
      }
      sheet.getColumn(report.days.length + 2).width = 9;
      sheet.getRow(4).height = 62;
      sheet.getRow(4).getCell(1).alignment = { vertical: "bottom" };
      sheet.getRow(4).getCell(report.days.length + 2).alignment = { wrapText: true, horizontal: "center", vertical: "bottom" };
      sheet.getRow(4).eachCell(cell => { cell.font = { bold: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC2E7F3" } }; });
      for (const row of report.rows) {
        const excelRow = sheet.addRow([row.label, ...row.counts.map(n => n || null), row.total]);
        excelRow.getCell(1).alignment = { indent: row.level === "merchant" ? 2 : row.level === "outlet" ? 1 : 0 };
        excelRow.font = { bold: row.level !== "merchant" };
        excelRow.eachCell({ includeEmpty: true }, cell => {
          cell.border = { bottom: { style: "thin", color: { argb: "FFD1D5DB" } } };
          if (row.level === "phone" || row.level === "total") cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: row.level === "phone" ? "FFA9CBEA" : "FFC2E7F3" } };
        });
      }
      for (const [name, summary] of [["Outlet Customers", report.outletCustomers], ["Online Customers", report.onlineCustomers]] as const) {
        const summarySheet = workbook.addWorksheet(name, { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }] });
        summarySheet.addRow([name, `${report.from} to ${report.to}`]);
        summarySheet.addRow(["Unique customers per outlet/merchant; registration date determines New/Existing."]);
        summarySheet.addRow(["123455555: Foreign; 123456789: New. These shared numbers count per invoice."]);
        summarySheet.addRow(["Customer category", ...summary.columns, "Grand Total"]);
        summarySheet.getColumn(1).width = 25;
        for (let col = 2; col <= summary.columns.length + 2; col++) summarySheet.getColumn(col).width = 19;
        summarySheet.getRow(4).height = 48;
        summarySheet.getRow(4).eachCell(cell => {
          cell.font = { bold: true }; cell.alignment = { wrapText: true, vertical: "bottom" };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC2E7F3" } };
        });
        for (const row of summary.rows) {
          const excelRow = summarySheet.addRow([row.label, ...row.counts, row.total]);
          excelRow.eachCell(cell => { cell.border = { bottom: { style: "thin", color: { argb: "FFD1D5DB" } } }; });
          if (row.label === "Grand Total") {
            excelRow.font = { bold: true };
            excelRow.eachCell(cell => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC2E7F3" } }; });
          }
        }
        if (summary.rows.some(row => row.label === "Unmatched Customers")) summarySheet.addRow(["Unmatched: no customer registration on or before the report end was found; not assumed New."]);
        const start = Math.max(16, summarySheet.rowCount + 5);
        for (let col = 2; col <= 6; col++) summarySheet.getColumn(col).width = 11;
        summarySheet.mergeCells(start, 2, start, 6);
        summarySheet.getCell(start, 2).value = "👥 CUSTOMER BREAKDOWN BY CHANNEL";
        summarySheet.getCell(start, 2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${CUSTOMER_COLORS.darkBlue}` } };
        summarySheet.getCell(start, 2).font = { name: "Calibri", bold: true, size: 11, color: { argb: "FFFFFFFF" } };
        summarySheet.getRow(start).height = 16;
        const headers = ["Channel", "Existing\nCustomer", "New\nCustomer", "Total", "New\nCustomer %"];
        headers.forEach((label, index) => {
          const cell = summarySheet.getCell(start + 1, index + 2); cell.value = label;
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${CUSTOMER_COLORS.blue}` } };
          cell.font = { name: "Calibri", bold: true, size: 11, color: { argb: "FFFFFFFF" } };
          cell.alignment = { wrapText: true, horizontal: index ? "center" : "left", vertical: "middle" };
        });
        summarySheet.getRow(start + 1).height = 30;
        customerChannelBreakdown(report.outletCustomers, report.onlineCustomers).forEach((row, index) => {
          const r = start + 2 + index;
          const total = row.channel === "Total";
          [total ? "Total" : row.channel === "Shop" ? "🏬 Shop" : "🌐 Online", row.existing, row.fresh, row.total, total ? null : row.percent].forEach((value, col) => {
            const cell = summarySheet.getCell(r, col + 2); cell.value = value;
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${total ? CUSTOMER_COLORS.darkBlue : CUSTOMER_COLORS.paleBlue}` } };
            cell.font = { name: "Calibri", bold: true, size: 11, color: { argb: total ? "FFFFFFFF" : col === 1 ? `FF${CUSTOMER_COLORS.brightGreen}` : col === 2 ? `FF${CUSTOMER_COLORS.orange}` : "FF000000" } };
            cell.alignment = { horizontal: col ? "center" : "left", vertical: "middle" };
            if (col) cell.numFmt = col === 4 ? "0.0%" : "#,##0";
          });
          summarySheet.getCell(r, 5).value = { formula: `C${r}+D${r}`, result: row.total };
          if (!total) summarySheet.getCell(r, 6).value = { formula: `IFERROR(D${r}/E${r},0)`, result: row.percent };
          summarySheet.getRow(r).height = 15;
        });
        summarySheet.getCell(start + 6, 2).value = "New % = New / (Existing + New). Foreign and unmatched customers excluded.";
        summarySheet.getCell(start + 6, 2).font = { size: 10, italic: true, color: { argb: "FF595959" } };

      }
      const bytes = await addCustomerReportCharts(new Uint8Array(await workbook.xlsx.writeBuffer()), [
        { sheet: 2, name: "Outlet Customers", summary: report.outletCustomers, online: false },
        { sheet: 3, name: "Online Customers", summary: report.onlineCustomers, online: true },
      ], report.from, report.to);
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a"); link.href = url; link.download = `customer-and-error-numbers-${report.from}-to-${report.to}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast.error("Unable to export the error numbers report"); }
    finally { setBusy(null); }
  }
  return <section className="space-y-4 rounded-2xl border bg-card p-5" aria-label="Customer and error number report">
    <div><h2 className="text-xl font-semibold">Customer &amp; Error Number Report</h2><p className="mt-1 text-sm text-muted-foreground">Error-number invoices, outlet customers and online customers in one report. Excludes voided and returned-to-store invoices.</p></div>
    <div className="flex gap-2 rounded-xl border bg-white/5 p-1"><Button disabled={!!busy} variant={view === "report" ? "default" : "ghost"} onClick={() => setView("report")}>Report</Button><Button disabled={!!busy} variant={view === "settings" ? "default" : "ghost"} onClick={() => setView("settings")}>Online Summary Settings</Button></div>
    {view === "settings" ? <CustomerReportSettings reportMerchants={report?.availableOnlineMerchants ?? NO_MERCHANTS} onSaved={() => { setReport(null); setView("report"); }}/> : <>
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">From date<Input type="date" value={from} max={to} disabled={!!busy} onChange={e => setFrom(e.target.value)}/></label>
      <label className="space-y-1 text-sm">To date<Input type="date" value={to} min={from} disabled={!!busy} onChange={e => setTo(e.target.value)}/></label>
      <label className="min-w-64 flex-1 space-y-1 text-sm">Error phone numbers (comma separated)<Input value={numbers} disabled={!!busy} onChange={e => setNumbers(e.target.value)}/></label>
      <Button onClick={() => void load()} disabled={!!busy || !from || !to || !numbers.trim()}>{busy === "load" && <Loader2 className="size-4 animate-spin"/>}{busy === "load" ? "Generating…" : "Generate report"}</Button>
      <Button variant="outline" onClick={() => void download()} disabled={!!busy || !report}>{busy === "export" ? <Loader2 className="size-4 animate-spin"/> : <Download className="size-4"/>}{busy === "export" ? "Exporting…" : "Download Excel"}</Button>
    </div>
    <p className="text-xs text-muted-foreground">Error-number filters apply only to the Error Numbers sheet. Customer summaries count each customer once per outlet/merchant, using their registration date for the whole period. Shared numbers 123455555 (Foreign) and 123456789 (New) count per invoice. Dates use Sri Lanka time. Maximum range: 93 days.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {report && <><p className="text-sm font-medium">{report.from} to {report.to} · {report.total.toLocaleString()} invoices</p>
      <CustomerSummaryTable title="Outlet Customer Summary" summary={report.outletCustomers}/>
      <CustomerSummaryTable title="Online Customer Summary" summary={report.onlineCustomers}/>
      <h3 className="font-semibold">Error Numbers</h3>
      {!report.total ? <p className="text-muted-foreground">No matching error-number invoices in this period.</p> : <div className="overflow-x-auto rounded border"><table className="w-full text-sm"><thead className="bg-sky-100 text-slate-950"><tr><th className="min-w-80 p-2 text-left">Customer phone / Outlet / Merchant</th>{report.days.map(day => <th key={day} className="min-w-16 p-2 text-right">{day.slice(8)}-{day.slice(5, 7)}</th>)}<th className="min-w-24 p-2 text-right">Grand Total</th></tr></thead>
        <tbody>{report.rows.map(row => <tr key={row.key} className={row.level === "phone" ? "border-t bg-blue-100 font-semibold text-slate-950" : row.level === "total" ? "border-t bg-sky-100 font-bold text-slate-950" : row.level === "outlet" ? "border-t font-semibold" : "border-t"}><td className={`p-2 ${row.level === "merchant" ? "pl-10" : row.level === "outlet" ? "pl-6" : ""}`}>{row.label}</td>{row.counts.map((count, i) => <td key={report.days[i]} className="p-2 text-right tabular-nums">{count || ""}</td>)}<td className="p-2 text-right tabular-nums">{row.total}</td></tr>)}</tbody></table></div>}
    </>}
    </>}
  </section>;
}

function CustomerSummaryTable({ title, summary }: { title: string; summary: CustomerNumberSummary }) {
  return <div className="space-y-2"><h3 className="font-semibold">{title}</h3>
    <div className="overflow-x-auto rounded border"><table className="w-full text-sm">
      <thead className="bg-sky-100 text-slate-950"><tr><th className="min-w-44 p-2 text-left">Customer category</th>{summary.columns.map(column => <th key={column} className="min-w-28 p-2 text-left">{column}</th>)}<th className="min-w-24 p-2">Grand Total</th></tr></thead>
      <tbody>{summary.rows.map(row => <tr key={row.label} className={row.label === "Grand Total" ? "border-t bg-sky-100 font-bold text-slate-950" : "border-t"}><td className="p-2">{row.label}</td>{row.counts.map((count, i) => <td key={summary.columns[i]} className="p-2 text-right tabular-nums">{count.toLocaleString()}</td>)}<td className="p-2 text-right font-semibold tabular-nums">{row.total.toLocaleString()}</td></tr>)}</tbody>
    </table></div>
    {summary.rows.some(row => row.label === "Unmatched Customers") && <p className="text-sm text-amber-600">Unmatched customers have no registration date on or before the report end. They are shown separately rather than assumed to be new.</p>}
  </div>;
}
