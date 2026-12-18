import * as XLSX from 'xlsx-js-style';
import { prisma } from '@/lib/prisma';
import { INVENTORY_AGEING_DAILY_KEY, builtinTemplateByKey } from '@/lib/email-templates/catalog';
import { escapeEmailHtml, parseEmailAddressList, renderEmailTemplatePlaceholders } from '@/lib/email-templates/render';
import { sendErpSyncFailureAlertEmail } from '@/lib/maileroo';
import { AGE_BUCKETS } from './calculate';
import { loadInventoryAgeing } from './load-new';

type Report = Awaited<ReturnType<typeof loadInventoryAgeing>>;
const labels = ['0–30', '31–60', '61–90', '91–150', 'Above 150'];
const numeric = (value: number) => value.toLocaleString('en-LK', { maximumFractionDigits: 2 });
const bucketValues = (buckets: Report['items'][number]['buckets']) => AGE_BUCKETS.flatMap((bucket) => [buckets[bucket].qty, buckets[bucket].cost]);

export function buildInventoryAgeingWorkbook(report: Report): Buffer {
  const book = XLSX.utils.book_new();
  const add = (title: string, rows: (string | number | null)[][], grouped = false) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    if (grouped) sheet['!merges'] = [...Array.from({ length: 9 }, (_, c) => ({ s: { r: 0, c }, e: { r: 1, c } })), ...labels.map((_, index) => ({ s: { r: 0, c: 9 + index * 2 }, e: { r: 0, c: 10 + index * 2 } })), { s: { r: 0, c: 19 }, e: { r: 1, c: 19 } }];
    sheet['!cols'] = rows[0]?.map((value) => ({ wch: Math.max(15, Math.min(42, String(value ?? '').length + 3)) }));
    const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1');
    for (let r = 0; r < (grouped ? 2 : 1); r++) for (let c = 0; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell) cell.s = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '254A78' } } };
    }
    XLSX.utils.book_append_sheet(book, sheet, title);
  };
  add('Ageing Summary', [
    ['Item Code', 'Barcode', 'Description', 'Brand', 'Selling Rate', 'Eligible PR Stock', 'Total Cost', 'Pending Cost Qty', 'Unallocated Qty', ...labels.flatMap((label) => [label, null]), 'Cost Status'],
    [null, null, null, null, null, null, null, null, null, ...labels.flatMap(() => ['Qty', 'Cost']), null],
    ...[...report.items].sort((a, b) => b.totalStockLeft - a.totalStockLeft || a.itemCode.localeCompare(b.itemCode)).map((row) => [row.itemCode, row.barcode, row.description, row.brand, row.sellingRate, row.totalStockLeft, row.totalCost, row.unpricedQty, row.unallocatedQty, ...bucketValues(row.buckets), row.costStatus]),
  ], true);
  add('Brand Summary', [
    ['Brand', 'Currency', 'UOM', 'Stock', 'Confirmed Cost', 'Pending Cost Qty', 'Unallocated Qty', ...labels.flatMap((label) => [`${label} Qty`, `${label} Cost`]), 'Cost Status'],
    ...[...report.brandSummary].sort((a, b) => b.totalStock - a.totalStock || a.brand.localeCompare(b.brand)).map((row) => [row.brand, row.currency, row.stockUom, row.totalStock, row.totalCost, row.unpricedQty, row.unallocatedQty, ...bucketValues(row.buckets), row.costStatus]),
  ]);
  add('Grand Total', [
    ['Currency', 'UOM', 'Stock', 'Confirmed Cost', 'Pending Cost Qty', 'Unallocated Qty', ...labels.flatMap((label) => [`${label} Qty`, `${label} Cost`]), 'Cost Status'],
    ...report.grandTotal.map((row) => [row.currency, row.stockUom, row.totalStock, row.totalCost, row.unpricedQty, row.unallocatedQty, ...bucketValues(row.buckets), row.costStatus]),
  ]);
  add('Reconciliation', [
    ['Company', 'Item Code', 'Warehouse', 'Issue', 'Detail', 'Difference'],
    ...report.reconciliation.discrepancies.map((row) => [row.company, row.itemCode, row.warehouse, row.kind, row.detail, row.difference ?? null]),
  ]);
  const exceptions = report.items.filter((row) => row.unallocatedQty > 0 || row.unpricedQty > 0);
  if (exceptions.length) add('Exceptions', [
    ['Item Code', 'Description', 'Brand', 'Actual Remaining Stock', 'Allocated Qty', 'Unallocated Qty', 'Confirmed Cost', 'Pending Cost Qty', 'Source PR IDs', 'Reason'],
    ...exceptions.map((row) => [row.itemCode, row.description, row.brand, row.totalStockLeft + row.unallocatedQty, row.totalStockLeft, row.unallocatedQty, row.totalCost, row.unpricedQty, [...new Set(row.layers.map((layer) => layer.prName))].join(', '), [row.unallocatedQty > 0 ? 'No eligible external PR layer; origin may be reconciliation or another movement' : '', row.unpricedQty > 0 ? 'Missing or partial submitted PI' : ''].filter(Boolean).join('; ')]),
  ]);
  const bytes = XLSX.write(book, { bookType: 'xlsx', type: 'buffer', cellStyles: true }) as Buffer;
  return Buffer.from(bytes);
}

export function brandSummaryHtml(report: Report): string {
  const cell = (value: string) => `<td style="border:1px solid #b8c7d9;padding:6px;">${escapeEmailHtml(value)}</td>`;
  const values = (row: Report['brandSummary'][number] | (Report['grandTotal'][number] & { brand: string })) => [row.brand, numeric(row.totalStock), numeric(row.totalCost), ...AGE_BUCKETS.flatMap((bucket) => [numeric(row.buckets[bucket].qty), numeric(row.buckets[bucket].cost)])];
  const totals = report.grandTotal.map((row) => ({ ...row, brand: `Grand Total (${row.currency ?? 'Unknown'} / ${row.stockUom || 'Unknown UOM'})` }));
  const header = ['Brand', 'Total Stock', 'Total Cost', ...labels.flatMap((label) => [`${label} Qty`, `${label} Cost`])];
  return `<table style="border-collapse:collapse;font-size:12px;"><thead><tr style="background:#254A78;color:#fff;">${header.map((name) => `<th style="border:1px solid #b8c7d9;padding:6px;">${escapeEmailHtml(name)}</th>`).join('')}</tr></thead><tbody>${[...report.brandSummary].sort((a, b) => b.totalStock - a.totalStock || a.brand.localeCompare(b.brand)).map((row) => `<tr>${values(row).map(cell).join('')}</tr>`).join('')}${totals.map((total) => `<tr style="background:#e2f0d9;font-weight:bold;">${values(total).map(cell).join('')}</tr>`).join('')}</tbody></table>`;
}

export function inventoryAgeingWarningHtml(report: Report): string {
  const affected = report.items.filter((item) => item.unallocatedQty > 0 || item.unpricedQty > 0);
  return affected.length ? `<p style="color:#a75c00;">${affected.length} items have incomplete costing or purchase allocation: ${numeric(report.reconciliation.unpricedEligibleQty)} pending cost units; ${numeric(report.reconciliation.unallocatedStockQty)} unallocated units. See Exceptions in the attachment.</p>` : '';
}

export async function runInventoryAgeingDailyEmail(input: { companyId: string; reportDate: string; preview?: boolean }) {
  const company = await prisma.company.findUnique({ where: { id: input.companyId }, select: { id: true, name: true } });
  if (!company) return { status: 'skipped_no_company' as const, companyId: input.companyId };
  const builtin = builtinTemplateByKey(INVENTORY_AGEING_DAILY_KEY)!;
  const stored = await prisma.emailTemplate.findUnique({ where: { companyId_key: { companyId: company.id, key: INVENTORY_AGEING_DAILY_KEY } } });
  const toEmails = parseEmailAddressList(stored?.recipients ?? builtin.recipients);
  if (!toEmails.length) return { status: 'skipped_no_recipients' as const, companyId: company.id };
  const report = await loadInventoryAgeing(company.id, input.reportDate);
  const affected = report.items.filter((item) => item.unallocatedQty > 0 || item.unpricedQty > 0);
  const warningHtml = inventoryAgeingWarningHtml(report);
  const vars = { companyName: company.name, reportDate: input.reportDate, summaryTableHtml: brandSummaryHtml(report), warningHtml };
  const subject = renderEmailTemplatePlaceholders(stored?.subject || builtin.subject, vars);
  if (input.preview) return { status: 'preview' as const, companyId: company.id, subject, itemCount: report.items.length };
  const workbook = buildInventoryAgeingWorkbook(report);
  const result = await sendErpSyncFailureAlertEmail({ toEmails, ccEmails: parseEmailAddressList(stored?.ccRecipients ?? builtin.ccRecipients), subject, html: renderEmailTemplatePlaceholders(stored?.bodyHtml || builtin.bodyHtml, vars), plain: `Inventory ageing summary for ${input.reportDate}. ${affected.length} items require review.`, attachments: [{ fileName: `inventory-ageing-${input.reportDate}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', contentBase64: workbook.toString('base64') }] });
  if (!result.success) throw new Error(result.message ?? 'Failed to send inventory ageing email');
  return { status: 'sent' as const, companyId: company.id, subject, itemCount: report.items.length };
}
