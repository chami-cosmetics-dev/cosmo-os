import ExcelJS from "exceljs";
import { trustShopBrand } from "@/lib/trustshop-brand";
import { formatAppDateTime } from "@/lib/format-datetime";
import { reviewSummaryColumns, reviewSummaryNotes, type MerchantReviewSummary, type ReviewSummaryRow } from "@/lib/merchant-review-summary";

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const green = "FFC6EFCE", peach = "FFFCE4D6", yellow = "FFFFF2CC";

export function buildMerchantReviewSummaryWorkbook(report: MerchantReviewSummary) {
  const book = new ExcelJS.Workbook();
  const { appName } = trustShopBrand();
  book.creator = appName;
  book.created = new Date(report.generatedAt);
  book.calcProperties.fullCalcOnLoad = true;
  const sheet = book.addWorksheet("Review Summary", { views: [{ state: "frozen", ySplit: 6, xSplit: 1, showGridLines: false }] });
  sheet.columns = [{ width: 28 }, ...reviewSummaryColumns.map(() => ({ width: 16 }))];
  sheet.getCell("A1").value = "Report start";
  sheet.getCell("B1").value = report.range.from;
  sheet.getCell("A2").value = "Report end";
  sheet.getCell("B2").value = report.range.to;
  sheet.mergeCells("C1:K2");
  sheet.getCell("C1").value = `MERCHANT REVIEW SUMMARY · ${appName.toUpperCase()}\nChange the report dates in ${appName} and generate a new export.`;
  sheet.getCell("C1").alignment = { vertical: "middle", wrapText: true };
  sheet.mergeCells("A4:A6");
  sheet.getCell("A4").value = "Merchant";
  sheet.mergeCells("B4:F4");
  const sameMonth = report.range.from.slice(0, 7) === report.range.to.slice(0, 7);
  sheet.getCell("B4").value = sameMonth
    ? `${new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(report.range.from))} Completed orders`
    : "Completed orders in report period";
  sheet.mergeCells("B5:F5");
  sheet.getCell("B5").value = appName.toUpperCase();
  reviewSummaryColumns.forEach((column, i) => {
    if (i < 5) sheet.getCell(6, i + 2).value = column.label;
    else { sheet.mergeCells(4, i + 2, 6, i + 2); sheet.getCell(4, i + 2).value = column.label; }
  });
  for (let r = 4; r <= 6; r++) {
    sheet.getRow(r).height = r === 6 ? 32 : 20;
    for (let c = 1; c <= 11; c++) {
      const cell = sheet.getCell(r, c);
      cell.fill = fill(green);
      cell.font = { name: "Calibri", size: 11, bold: true };
      cell.alignment = { horizontal: c === 1 ? "left" : "center", vertical: "middle", wrapText: true };
    }
  }
  const addRow = (data: ReviewSummaryRow, total = false) => {
    const row = sheet.addRow([data.merchant, ...reviewSummaryColumns.map(({ key }) => data[key])]);
    row.height = 22;
    row.getCell(1).fill = fill(total ? yellow : peach);
    const r = row.number;
    if (!total) {
      row.getCell(6).value = { formula: `SUM(B${r}:E${r})`, result: data.allStatuses };
      row.getCell(7).value = { formula: `F${r}`, result: data.totalNewOrders };
      row.getCell(9).value = { formula: `G${r}+H${r}`, result: data.totalOrders };
    } else {
      for (let c = 2; c <= 10; c++) {
        const column = row.getCell(c).address.replace(/\d+$/, "");
        row.getCell(c).value = report.rows.length ? { formula: `SUM(${column}7:${column}${r - 1})`, result: data[reviewSummaryColumns[c - 2].key] ?? 0 } : 0;
      }
      row.eachCell({ includeEmpty: true }, (cell) => { cell.fill = fill(yellow); cell.font = { name: "Calibri", size: 11, bold: true }; });
    }
    row.getCell(11).value = { formula: `IF(I${r}=0,"",J${r}/I${r})`, result: data.percentage ?? "" };
    row.getCell(11).numFmt = "0%";
    return r;
  };
  report.rows.forEach((row) => addRow(row));
  const totalRow = addRow(report.total, true);
  const customerRow = sheet.addRow(["Customer"]);
  customerRow.getCell(1).fill = fill(peach);
  customerRow.getCell(10).value = report.customer.count ?? "Pending";
  const grand = sheet.addRow(["Grand Total"]);
  grand.getCell(10).value = report.customer.count === null ? "Pending" : {
    formula: `J${totalRow}+J${customerRow.number}`, result: report.total.reviewsCollected + report.customer.count,
  };
  for (let c = 1; c <= 11; c++) {
    grand.getCell(c).fill = fill(yellow);
    grand.getCell(c).font = { name: "Calibri", size: 11, bold: true };
  }
  const lastTableRow = grand.number;
  sheet.addRow([]);
  const notes = [...reviewSummaryNotes];
  if (report.excludedCosmoReviewCount) notes.unshift(`${report.excludedCosmoReviewCount} linked reviews for non-merchant staff are excluded from the merchant rows and Grand Total, and are not counted as Customer reviews.`);
  if (report.customer.count === null) notes.unshift(report.customer.message ?? "Customer and Grand Total are pending a verified TrustShop review count for this period.");
  else notes.unshift(`Customer: ${report.customer.totalReviews} TrustShop reviews minus ${report.cosmoReviewCount} saved reviews. Count covers ${report.customer.productsChecked} synced or previously reviewed products. Checked ${formatAppDateTime(report.customer.checkedAt)} (Sri Lanka time).`);
  if (report.missingReviewDates) notes.unshift(`${report.missingReviewDates} saved reviews have no valid TrustShop posting date and are excluded from period review counts.`);
  for (const note of notes) {
    const row = sheet.addRow([note]);
    sheet.mergeCells(row.number, 1, row.number, 11);
    row.height = note.length > 180 ? 34 : 28;
    row.getCell(1).alignment = { wrapText: true, vertical: "middle" };
  }
  sheet.addRow([`Generated: ${formatAppDateTime(report.generatedAt)} (Sri Lanka time)`]);
  sheet.eachRow((row, rowNumber) => {
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { name: "Calibri", size: 11, ...cell.font };
      if (rowNumber >= 7 && rowNumber <= lastTableRow) {
        cell.alignment = { horizontal: col === 1 ? "left" : "center", vertical: "middle" };
        cell.border = { bottom: { style: "hair", color: { argb: "FFD0D0D0" } } };
      }
    });
  });
  sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:6" };
  sheet.pageSetup.printArea = `A1:K${sheet.rowCount}`;

  const addDetails = (name: string, headers: string[], rows: string[][], widths: number[]) => {
    const detail = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    detail.columns = widths.map((width) => ({ width }));
    detail.addRow(headers);
    rows.forEach((row) => detail.addRow(row));
    detail.getRow(1).height = 30;
    detail.getRow(1).eachCell((cell) => { cell.fill = fill(green); cell.font = { name: "Calibri", size: 11, bold: true }; cell.alignment = { wrapText: true, vertical: "middle" }; });
    detail.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, detail.rowCount), column: headers.length } };
    detail.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" };
  };
  addDetails("Orders", ["Order", "Assigned merchant", "Completed at (Sri Lanka)", "New / Old", "Report status"],
    report.orders.map((o) => [o.reference, o.merchant, formatAppDateTime(o.deliveredAt), o.category, o.status]), [24, 28, 30, 14, 32]);
  addDetails("Collected Reviews", ["TrustShop Review ID", "Assigned merchant", "Order", "Product", "SKU", "Posted at (Sri Lanka)", "Written / Claimed"],
    report.reviews.map((r) => [r.reviewId, r.merchant, r.order, r.product, r.sku, formatAppDateTime(r.postedAt), r.action]), [24, 28, 24, 55, 20, 30, 20]);
  return book;
}
