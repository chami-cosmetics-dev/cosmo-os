import * as XLSX from "xlsx";

import type { CallQueueReportRow } from "@/lib/customer-insight/call-queue-report";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { formatIsoDate } from "@/lib/reports/csv";

/** Keep merchant text as a string so Excel does not treat "=..." as a formula. */
function writeTextColumn(
  sheet: XLSX.WorkSheet,
  header: string,
  values: string[]
) {
  const ref = sheet["!ref"];
  if (!ref) return;
  const range = XLSX.utils.decode_range(ref);
  let col = -1;
  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: 0, c })];
    if (String(cell?.v ?? "") === header) {
      col = c;
      break;
    }
  }
  if (col < 0) return;
  for (let i = 0; i < values.length; i++) {
    sheet[XLSX.utils.encode_cell({ r: i + 1, c: col })] = {
      t: "s",
      v: values[i] ?? "",
    };
  }
}

export function buildCallQueueSalesReportWorkbook(input: {
  rows: CallQueueReportRow[];
}): { buffer: Buffer; filename: string } {
  const emptyRow = {
    Merchant: "",
    Name: "",
    Phone: "",
    "Assigned date": "",
    Status: "",
    Category: "",
    "Loyalty stage": "",
    "Lifetime at assign": "",
    "Sales after assign": "",
    "Sales after contact": "",
    "First contact after assign": "",
    "First purchase": "",
    Remark: "",
  };

  const sheetRows =
    input.rows.length > 0
      ? input.rows.map((row) => ({
          Merchant: row.merchantLabel,
          Name: row.name,
          Phone: row.phoneNumber ?? "",
          "Assigned date": row.assignedAt,
          Status: row.status,
          Category: row.category?.trim() || "N/A",
          "Loyalty stage": row.loyaltyStage ?? "",
          "Lifetime at assign": row.lifetimeTotalAtAssign,
          "Sales after assign": row.salesAfterAssignment,
          "Sales after contact": row.salesAfterContact,
          "First contact after assign": row.firstContactAfterAssignAt ?? "",
          "First purchase": row.firstPurchaseAt
            ? formatIsoDate(new Date(row.firstPurchaseAt))
            : "",
          Remark: row.remark?.trim() ?? "",
        }))
      : [emptyRow];

  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(sheetRows);
  writeTextColumn(
    sheet,
    "Remark",
    sheetRows.map((row) => row.Remark)
  );
  XLSX.utils.book_append_sheet(workbook, sheet, "Sales report");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const filename = `call-queue-sales-report-${formatAppIsoDate(new Date())}.xlsx`;
  return { buffer, filename };
}
