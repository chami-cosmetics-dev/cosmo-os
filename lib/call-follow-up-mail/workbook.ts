import ExcelJS from "exceljs";

import type { CallFollowUpSummary } from "@/lib/call-follow-up-mail/calc";

const NAVY = "FF17365D";
export const CALL_FOLLOW_UP_EXCEL_COLUMNS = ["Contact Number", "Status"] as const;
export const CALL_FOLLOW_UP_FIXED_EXCEL_COLUMNS = ["Contact Number", "Category"] as const;

/**
 * Attachment, filters on the header row. Merchant mail: Contact Number + Status for
 * N/A / Not Responding / Busy. Fixed-email mail: Contact Number + Category for every number.
 */
export async function buildCallFollowUpWorkbook(
  rows: CallFollowUpSummary["followUpRows"],
  kind: CallFollowUpSummary["kind"] = "status"
): Promise<Buffer> {
  const columns = kind === "category" ? CALL_FOLLOW_UP_FIXED_EXCEL_COLUMNS : CALL_FOLLOW_UP_EXCEL_COLUMNS;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Call Follow-up", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  ws.columns = [{ width: 20 }, { width: kind === "category" ? 34 : 18 }];

  columns.forEach((label, i) => {
    const cell = ws.getCell(1, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  };

  rows.forEach((row, i) => {
    const r = ws.getRow(2 + i);
    // Text, so leading zeros stay.
    r.getCell(1).value = row.phone;
    r.getCell(1).numFmt = "@";
    r.getCell(2).value = row.status;
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
