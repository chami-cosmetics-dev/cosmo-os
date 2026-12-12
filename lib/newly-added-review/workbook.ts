import ExcelJS from "exceljs";

import {
  maxSaleQtyCell,
  monthLabel,
  type NewlyAddedReview,
  type NewlyAddedReviewRow,
} from "@/lib/newly-added-review/calc";
import { changedToLabel, dayLabel, type NewlyAddedChanges } from "@/lib/newly-added-review/changes";

const NAVY = "FF17365D";
export const NEWLY_ADDED_SHEETS = { needsCheck: "Needs Priority Check", all: "All Newly Added", changes: "Changes Since First Mail" } as const;
export const NEWLY_ADDED_COLUMNS = [
  "SKU",
  "Product title",
  "Priority status",
  "Created date",
  "Duration (months)",
  "Current stock",
] as const;
/** Both sheets, after Current stock. */
export const MAX_SALE_COLUMN = "Max Sale Qty";
/** Row 1: title. Row 2: note. Row 3: headers. Data from row 4. */
export const NEWLY_ADDED_HEADER_ROW = 3;

function addSheet(
  wb: ExcelJS.Workbook,
  name: string,
  note: string,
  rows: NewlyAddedReviewRow[],
) {
  const headers: string[] = [...NEWLY_ADDED_COLUMNS, MAX_SALE_COLUMN];
  const ws = wb.addWorksheet(name, {
    views: [{ state: "frozen", xSplit: 1, ySplit: NEWLY_ADDED_HEADER_ROW }],
  });
  ws.columns = [
    { width: 18 }, { width: 56 }, { width: 16 }, { width: 14 }, { width: 18 }, { width: 14 }, { width: 16 },
  ];
  ws.getCell(1, 1).value = name;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = note;
  ws.getCell(2, 1).font = { italic: true };

  headers.forEach((label, i) => {
    const cell = ws.getCell(NEWLY_ADDED_HEADER_ROW, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });
  ws.autoFilter = {
    from: { row: NEWLY_ADDED_HEADER_ROW, column: 1 },
    to: { row: NEWLY_ADDED_HEADER_ROW, column: headers.length },
  };

  rows.forEach((row, i) => {
    const r = ws.getRow(NEWLY_ADDED_HEADER_ROW + 1 + i);
    r.getCell(1).value = row.sku;
    r.getCell(2).value = row.productTitle ?? "";
    r.getCell(3).value = row.priorityStatus;
    r.getCell(4).value = row.createdDate ?? "-";
    r.getCell(5).value = row.durationMonths ?? "-";
    r.getCell(6).value = row.currentStock;
    // A number, or why there is none ("Under 1 month" / "No created date"), right-aligned like the numbers.
    r.getCell(7).value = maxSaleQtyCell(row);
    for (const c of [4, 5]) r.getCell(c).alignment = { horizontal: "center" };
    r.getCell(7).alignment = { horizontal: "right" };
  });
}

/** The follow-up's Sheet 3: the first mail's items that are no longer Newly Added. */
function addChangesSheet(wb: ExcelJS.Workbook, changes: NewlyAddedChanges | null) {
  const ws = wb.addWorksheet(NEWLY_ADDED_SHEETS.changes, {
    views: [{ state: "frozen", xSplit: 1, ySplit: NEWLY_ADDED_HEADER_ROW }],
  });
  ws.columns = [{ width: 18 }, { width: 56 }, { width: 18 }, { width: 18 }];
  ws.getCell(1, 1).value = NEWLY_ADDED_SHEETS.changes;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  const since = changes ? `since the first mail (${dayLabel(changes.firstMailDate)})` : "";
  ws.getCell(2, 1).value = !changes
    ? "Not available: there is no record of the items in a Newly Added Priority Review sent this month."
    : changes.items.length === 0
      ? `No changes were made ${since}.`
      : `${changes.items.length} items changed ${since}.`;
  ws.getCell(2, 1).font = { italic: true };
  ["SKU", "Product title", "Priority then", "Priority now"].forEach((label, i) => {
    const cell = ws.getCell(NEWLY_ADDED_HEADER_ROW, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });
  changes?.items.forEach((item, i) => {
    ws.getRow(NEWLY_ADDED_HEADER_ROW + 1 + i).values = [
      item.sku,
      item.productTitle ?? "",
      "Newly Added",
      changedToLabel(item.now),
    ];
  });
}

/**
 * The mail's attachment: Sheet 1 Needs Priority Check, Sheet 2 All Newly Added; the follow-up
 * (`changes` given, null = not available) also has Sheet 3 Changes Since First Mail.
 */
export async function buildNewlyAddedReviewWorkbook(
  review: NewlyAddedReview,
  stockAsOf: string,
  changes?: NewlyAddedChanges | null,
): Promise<{ fileName: string; buffer: Buffer }> {
  const wb = new ExcelJS.Workbook();
  const month = monthLabel(review.mailMonth);
  addSheet(
    wb,
    NEWLY_ADDED_SHEETS.needsCheck,
    `${month} review · ${review.needsCheck.length} items Newly Added for 3 full months or more — move each to Top, Low or Discontinue. Stock as of ${stockAsOf}. Max Sale Qty = most units sold in one month, from the created month to the month before this mail (all channels).`,
    review.needsCheck,
  );
  addSheet(
    wb,
    NEWLY_ADDED_SHEETS.all,
    `${month} review · all ${review.all.length} items currently Newly Added. Stock as of ${stockAsOf}. Max Sale Qty = most units sold in one month, from the created month to the month before this mail (all channels); "Under 1 month" = created this month, so no full month of sales yet.`,
    review.all,
  );
  if (changes !== undefined) addChangesSheet(wb, changes);
  return {
    fileName: `newly-added-priority-review-${review.mailMonth}.xlsx`,
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  };
}
