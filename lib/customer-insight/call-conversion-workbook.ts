import ExcelJS from "exceljs";

import {
  CALL_CONVERSION_BUCKETS,
  callSharePercent,
  type FirstPurchaseCounts,
  type FirstPurchaseTable,
  type RepeatOrdersCounts,
  type RepeatOrdersTable,
} from "@/lib/customer-insight/call-conversion-calc";
import type { CallConversionDetailRow } from "@/lib/customer-insight/call-conversion";
import type { RepeatOrderDetailRow } from "@/lib/customer-insight/call-conversion-repeat-details";
import {
  purchaseChannelColumnGroups,
  type PurchaseChannelCounts,
  type PurchaseChannelTable,
} from "@/lib/customer-insight/call-conversion-channel";
import { formatAppIsoDateTime } from "@/lib/format-datetime";

const NAVY = "FF17365D";
/** Light amber fill of the unanswered-calls line under each merchant. */
const UNANSWERED_FILL = "FFFEF3C7";

export const FIRST_PURCHASE_COLUMNS = [
  "Merchant",
  "No. of calls taken",
  "% of calls",
  "Count of Active Orders",
  ...CALL_CONVERSION_BUCKETS.map((b) => b.label),
  "No purchase",
] as const;

export const REPEAT_ORDERS_COLUMNS = [
  "Merchant",
  "Unique Customers",
  "Count of Recurring Orders",
  ...CALL_CONVERSION_BUCKETS.map((b) => b.label),
] as const;

export type CallConversionWorkbookInput = {
  fromYmd: string;
  toYmd: string;
  firstPurchase: FirstPurchaseTable;
  purchaseChannel: PurchaseChannelTable;
  repeatOrders: RepeatOrdersTable;
};

const GROUP_FILLS: Record<string, { band: string; head: string; text: string }> = {
  online: { band: "FF0284C7", head: "FFE0F2FE", text: "FF0C4A6E" },
  shop: { band: "FF059669", head: "FFD1FAE5", text: "FF064E3B" },
  total: { band: "FF7C3AED", head: "FFEDE9FE", text: "FF4C1D95" },
};

function styleHeaderCell(cell: ExcelJS.Cell): void {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  cell.border = { left: { style: "thin", color: { argb: "FFFFFFFF" } } };
}

/** Table 2: Merchant | Count of Active Orders | ONLINE band | SHOP band. */
function addPurchaseChannelSheet(
  wb: ExcelJS.Workbook,
  subtitle: string,
  table: PurchaseChannelTable
): void {
  const ws = wb.addWorksheet("Purchase Channel", {
    views: [{ state: "frozen", ySplit: 3 }],
  });
  const groups = purchaseChannelColumnGroups(table).filter((g) => g.columns.length > 0);
  const channelColumns = groups.flatMap((g) => g.columns);
  const columnCount = 2 + channelColumns.length;
  ws.columns = Array.from({ length: columnCount }, (_, i) => ({
    width: i === 0 ? 28 : i === 1 ? 16 : 13,
  }));

  ws.getCell(1, 1).value = subtitle;
  ws.getCell(1, 1).font = { italic: true };

  // Row 2: group bands; Merchant / Count of Active Orders span rows 2-3.
  ws.getCell(2, 1).value = "Merchant";
  ws.getCell(2, 2).value = "Count of Active Orders";
  ws.mergeCells(2, 1, 3, 1);
  ws.mergeCells(2, 2, 3, 2);
  let col = 3;
  for (const group of groups) {
    ws.getCell(2, col).value = group.label;
    ws.mergeCells(2, col, 2, col + group.columns.length - 1);
    group.columns.forEach((c, i) => {
      ws.getCell(3, col + i).value = c.label;
    });
    col += group.columns.length;
  }
  for (const row of [2, 3]) {
    for (let c = 1; c <= columnCount; c++) styleHeaderCell(ws.getCell(row, c));
  }
  // Same colours as the screen: ONLINE blue, SHOP green, TOTAL purple.
  let colourCol = 3;
  for (const group of groups) {
    const colours = GROUP_FILLS[group.key];
    for (let i = 0; i < group.columns.length; i++) {
      const band = ws.getCell(2, colourCol + i);
      band.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: colours.band },
      };
      const head = ws.getCell(3, colourCol + i);
      head.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: colours.head },
      };
      head.font = { bold: true, color: { argb: colours.text } };
    }
    colourCol += group.columns.length;
  }
  ws.getRow(3).height = 30;

  const values = (r: PurchaseChannelCounts) => [
    r.activeOrders,
    ...channelColumns.map((c) => c.count(r)),
  ];
  // Two lines per merchant: answered, then the shaded unanswered line (name merged over both).
  table.rows.forEach((r, i) => {
    ws.getRow(4 + i * 2).values = [r.merchantLabel, ...values(r)];
    ws.getRow(5 + i * 2).values = ["", ...values(r.unanswered)];
  });
  const totalStart = 4 + table.rows.length * 2;
  ws.getRow(totalStart).values = ["Total", ...values(table.totals)];
  ws.getRow(totalStart + 1).values = ["", ...values(table.totals.unanswered)];
  for (let r = 4; r <= totalStart; r += 2) {
    ws.mergeCells(r, 1, r + 1, 1);
    ws.getCell(r, 1).alignment = { vertical: "middle", wrapText: true };
    for (let c = 1; c <= columnCount; c++) {
      ws.getCell(r + 1, c).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: UNANSWERED_FILL },
      };
    }
  }
  for (const rowNo of [totalStart, totalStart + 1]) ws.getRow(rowNo).font = { bold: true };
  ws.getRow(totalStart).eachCell((cell) => {
    cell.border = { top: { style: "thin" } };
  });

  const notMatched = table.totals.notMatched + table.totals.unanswered.notMatched;
  if (notMatched > 0) {
    const note = ws.getCell(totalStart + 3, 1);
    note.value = `${notMatched} first order(s) could not be placed (an online sale with no merchant, or a shop sale whose shop is unknown), so they are in Count of Active Orders but in no column. See "First order placed by" in Export call details.`;
    note.font = { italic: true };
  }
}

function addTableSheet(
  wb: ExcelJS.Workbook,
  name: string,
  subtitle: string,
  columns: readonly string[],
  rows: Array<Array<string | number>>,
  totals: Array<Array<string | number>>,
  /** Rows come in pairs (answered line, unanswered line): merge the name over both and tint the second. */
  pairs = false,
  /** 1-based column holding a 0-1 share, shown as a percentage. */
  percentColumn?: number
): void {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 3 }] });
  ws.columns = columns.map((_, i) => ({ width: i === 0 ? 28 : 16 }));

  ws.getCell(1, 1).value = subtitle;
  ws.getCell(1, 1).font = { italic: true };

  columns.forEach((label, i) => {
    const cell = ws.getCell(3, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
  });
  ws.getRow(3).height = 32;

  rows.forEach((values, i) => {
    ws.getRow(4 + i).values = values;
  });
  if (percentColumn) {
    const lastRow = 4 + rows.length + totals.length - 1;
    for (let r = 4; r <= lastRow; r++) ws.getCell(r, percentColumn).numFmt = "0.0%";
  }
  if (pairs) {
    const lastRow = 4 + rows.length + totals.length - 1;
    for (let r = 4; r < lastRow; r += 2) {
      ws.mergeCells(r, 1, r + 1, 1);
      ws.getCell(r, 1).alignment = { vertical: "middle", wrapText: true };
      for (let c = 1; c <= columns.length; c++) {
        ws.getCell(r + 1, c).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: UNANSWERED_FILL },
        };
      }
    }
  }
  totals.forEach((values, i) => {
    const totalRow = ws.getRow(4 + rows.length + i);
    totalRow.values = values;
    totalRow.font = { bold: true };
    if (i === 0) {
      totalRow.eachCell((cell) => {
        cell.border = { top: { style: "thin" } };
      });
    }
  });
}

export const CALL_DETAILS_COLUMNS = [
  "Call date & time",
  "Customer name",
  "Phone",
  "Merchant",
  "Saved by",
  "Merchant from",
  "Status",
  "Answered",
  "Counted in table",
  "First order date",
  "First order no.",
  "First order placed by",
  "Sale type",
  "MER code on order",
  "Assigned merchant on order",
  "POS profile",
  "Warehouse",
  "Days to first order",
  "Bucket",
  "Remark",
] as const;

/** Contact history report: every call in the range, one row per call. */
export async function buildCallDetailsWorkbook(input: {
  fromYmd: string;
  toYmd: string;
  rows: CallConversionDetailRow[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Call Details", {
    views: [{ state: "frozen", ySplit: 3 }],
  });
  ws.columns = [20, 26, 15, 26, 22, 18, 16, 10, 14, 15, 22, 30, 12, 14, 22, 20, 30, 12, 14, 40].map(
    (width) => ({ width })
  );

  ws.getCell(1, 1).value =
    `Call History ${input.fromYmd} to ${input.toYmd}. "Counted in table" = Yes for every call: answered calls are in No. of calls taken, the others in the Unanswered calls line. An order is credited to the customer's latest call of the same kind (answered / unanswered) saved before the order was placed (date and time). Merchant = the merchant who saved the call; if someone who is not a merchant saved it, the customer's allocated merchant ("Merchant from" says which).`;
  ws.getCell(1, 1).font = { italic: true };

  CALL_DETAILS_COLUMNS.forEach((label, i) => {
    const cell = ws.getCell(3, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
  });
  ws.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: 3, column: CALL_DETAILS_COLUMNS.length },
  };

  input.rows.forEach((row, i) => {
    const r = ws.getRow(4 + i);
    r.values = [
      formatAppIsoDateTime(row.callAt),
      row.customerName,
      row.phone,
      row.merchantLabel,
      row.savedBy,
      row.merchantSource,
      row.status,
      row.answered ? "Yes" : "No",
      row.counted ? "Yes" : "No",
      row.firstOrderYmd ?? "",
      row.firstOrderRef,
      row.firstOrderPlacedBy,
      row.firstOrderSource?.saleType ?? "",
      row.firstOrderSource?.merCode ?? "",
      row.firstOrderSource?.assignedMerchant ?? "",
      row.firstOrderSource?.posProfile ?? "",
      row.firstOrderSource?.warehouse ?? "",
      row.daysToFirstOrder ?? "",
      row.bucketLabel,
      row.remark,
    ];
    r.getCell(3).numFmt = "@"; // keep leading zeros
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

/** One .xlsx for all Call Conversion tables; each table is one sheet. */
export async function buildCallConversionWorkbook(
  input: CallConversionWorkbookInput
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const subtitle = `Call date ${input.fromYmd} to ${input.toYmd} (answered calls; orders up to today). The shaded line under each merchant is the same analysis for unanswered calls.`;

  const fp = input.firstPurchase;
  /** % of calls = this line's calls out of answered + unanswered calls, e.g. 68.2 (shown as 68.2%). */
  const fpValues = (r: FirstPurchaseCounts, other: FirstPurchaseCounts) => [
    r.callsTaken,
    callSharePercent(r.callsTaken, other.callsTaken) / 100,
    r.activeOrders,
    ...CALL_CONVERSION_BUCKETS.map((b) => r.buckets[b.key]),
    r.noPurchase,
  ];
  addTableSheet(
    wb,
    "First Purchase",
    subtitle,
    FIRST_PURCHASE_COLUMNS,
    fp.rows.flatMap((r) => [
      [r.merchantLabel, ...fpValues(r, r.unanswered)],
      ["", ...fpValues(r.unanswered, r)],
    ]),
    [
      ["Total", ...fpValues(fp.totals, fp.totals.unanswered)],
      ["", ...fpValues(fp.totals.unanswered, fp.totals)],
    ],
    true,
    3
  );
  addPurchaseChannelSheet(wb, subtitle, input.purchaseChannel);

  const ro = input.repeatOrders;
  const roValues = (r: RepeatOrdersCounts) => [
    r.uniqueCustomers,
    r.recurringOrders,
    ...CALL_CONVERSION_BUCKETS.map((b) => r.buckets[b.key]),
  ];
  addTableSheet(
    wb,
    "Repeat Orders",
    `${subtitle}. Rows = allocated merchant; days from the first order date. The shaded line under each merchant is the same analysis for unanswered calls.`,
    REPEAT_ORDERS_COLUMNS,
    ro.rows.flatMap((r) => [
      [r.merchantLabel, ...roValues(r)],
      ["", ...roValues(r.unanswered)],
    ]),
    [
      ["Total", ...roValues(ro.totals)],
      ["", ...roValues(ro.totals.unanswered)],
    ],
    true
  );

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

export const REPEAT_ORDER_DETAILS_COLUMNS = [
  "Allocated merchant",
  "Customer name",
  "Phone",
  "Call date & time",
  "Call type",
  "Call merchant",
  "First order date",
  "First order invoice no",
  "Repeat order date",
  "Days from first order",
  "Bucket",
  "Invoice no",
  "ERP invoice id",
  "Source",
  "POS sale",
  "Merchant",
  "Coupon code",
  "Company",
  "POS profile",
  "POS warehouse",
  "Grand total",
] as const;

/** Table 3 breakdown: one row per recurring order, order columns as in the Orders dump. */
export async function buildRepeatOrderDetailsWorkbook(input: {
  fromYmd: string;
  toYmd: string;
  rows: RepeatOrderDetailRow[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Repeat Order Details", {
    views: [{ state: "frozen", ySplit: 3 }],
  });
  ws.columns = [24, 26, 15, 20, 12, 24, 15, 18, 15, 12, 14, 18, 20, 14, 9, 24, 20, 20, 20, 28, 13].map(
    (width) => ({ width })
  );

  ws.getCell(1, 1).value =
    `Repeat Orders (Table 3) for calls ${input.fromYmd} to ${input.toYmd}: one row per recurring order. Rows = the customer's allocated merchant; days run from the first order date (same day = 0). Order columns are as in the Orders dump. "Call type" says which line of Table 3 the order is counted in (answered, or the shaded unanswered line). Row count per allocated merchant and call type = Count of Recurring Orders in Table 3.`;
  ws.getCell(1, 1).font = { italic: true };

  REPEAT_ORDER_DETAILS_COLUMNS.forEach((label, i) => {
    const cell = ws.getCell(3, i + 1);
    cell.value = label;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
  });
  ws.getRow(3).height = 32;
  ws.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: 3, column: REPEAT_ORDER_DETAILS_COLUMNS.length },
  };

  input.rows.forEach((row, i) => {
    const r = ws.getRow(4 + i);
    r.values = [
      row.allocatedMerchant,
      row.customerName,
      row.phone,
      formatAppIsoDateTime(row.callAt),
      row.callType,
      row.callMerchant,
      row.firstOrderYmd,
      row.firstOrderInvoiceNo,
      row.orderYmd,
      row.daysFromFirstOrder,
      row.bucketLabel,
      row.invoiceNo,
      row.erpInvoiceId,
      row.sourceName,
      row.posSale,
      row.merchant,
      row.couponCode,
      row.companyName,
      row.posProfile,
      row.posWarehouse,
      row.grandTotal,
    ];
    r.getCell(3).numFmt = "@";
    r.getCell(21).numFmt = "#,##0.00";
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}
