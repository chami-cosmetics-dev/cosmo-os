import "server-only";

import ExcelJS from "exceljs";

import { timesDisabledBySku, timesDisabledOf } from "@/lib/discontinued-items/cycles";
import { HOLD_EVENT_LABELS, HOLD_EVENTS } from "@/lib/discontinued-items/hold";
import {
  ERP_EVENT_LABELS,
  ERP_EVENT_TYPES,
  ERP_LABELS,
  HISTORY_FIELDS,
  historyValues,
  isErpName,
  type HistoryFieldKind,
} from "@/lib/discontinued-items/history";
import { clearTestDataIfLive } from "@/lib/discontinued-items/purchasing-approval.server";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { prisma } from "@/lib/prisma";

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Excel shows date cells as written (no time zone), so shift to Sri Lanka wall-clock time. */
const COLOMBO_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
export const colombo = (value: Date | null) => (value ? new Date(value.getTime() + COLOMBO_OFFSET_MS) : null);

export const DATE_FORMAT = "d mmm yyyy, hh:mm";
const HEADER_FILL = "FF17365D";

export type Column = { header: string; width: number; numFmt?: string };

const NUM_FORMATS: Partial<Record<HistoryFieldKind, string>> = {
  date: DATE_FORMAT,
  percent: "0.00%",
  decimal: "0.00",
};

/** Item History: one row per line (SKU + cycle) — the same fields the History tab's side panel shows. */
const ITEM_COLUMNS: Column[] = HISTORY_FIELDS.map((f) => ({
  header: f.header,
  width: f.width,
  ...(NUM_FORMATS[f.kind] ? { numFmt: NUM_FORMATS[f.kind] } : {}),
}));

const ATTEMPT_COLUMNS: Column[] = [
  { header: "SKU", width: 16 },
  { header: "Attempt number", width: 10 },
  { header: "Click date", width: 20, numFmt: DATE_FORMAT },
  { header: "Clicked by", width: 22 },
  { header: "Verification result", width: 18 },
  { header: "Check time", width: 20, numFmt: DATE_FORMAT },
  { header: "Cycle", width: 8 },
];

/** Hold History (Phase C): every hold event, oldest first within a line. */
const HOLD_COLUMNS: Column[] = [
  { header: "SKU", width: 16 },
  { header: "Cycle", width: 8 },
  { header: "Date", width: 20, numFmt: DATE_FORMAT },
  { header: "Event", width: 34 },
  { header: "Old value", width: 40 },
  { header: "New value", width: 40 },
  { header: "Note", width: 44 },
];

/** ERP Events (Phase F): every ERP disable / enable-again change the nightly check saw. */
const ERP_EVENT_COLUMNS: Column[] = [
  { header: "SKU", width: 16 },
  { header: "Cycle", width: 8 },
  { header: "Date", width: 20, numFmt: DATE_FORMAT },
  { header: "ERP", width: 8 },
  { header: "Event", width: 24 },
  { header: "Note", width: 44 },
];

const RESULT_LABELS = {
  AWAITING: "Waiting for check",
  PASS: "Pass",
  FAIL: "Fail (mismatch)",
  CHECK_FAILED: "Check failed",
} as const;

/** Header row styled, frozen, with filters; column widths and number / date formats. */
export function addSheet(wb: ExcelJS.Workbook, name: string, columns: Column[], rows: Array<Array<unknown>>) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.header,
    width: c.width,
    ...(c.numFmt ? { style: { numFmt: c.numFmt } } : {}),
  }));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 30;
  // null / undefined → a blank cell (never the text "null").
  for (const row of rows) ws.addRow(row.map((v) => (v === null || v === undefined || v === "" ? null : v)));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

/**
 * Full Discontinued Items history (Manager): every saved item — done and removed ones too — one row
 * each, plus every Draft click on the "Draft Attempts" sheet, every hold event on "Hold History" and every
 * ERP disable / enable-again change on "ERP Events".
 * Database reads only, no ERP/Shopify.
 */
export async function buildDiscontinuedItemsHistoryWorkbook(now: Date = new Date()) {
  await clearTestDataIfLive();
  const [items, attempts, events] = await Promise.all([
    // Every cycle of every SKU (history), oldest cycle first within a SKU.
    prisma.discontinuedItem.findMany({ orderBy: [{ sku: "asc" }, { cycleNumber: "asc" }] }),
    prisma.discontinuedItemDraftAttempt.findMany({
      orderBy: [{ item: { sku: "asc" } }, { item: { cycleNumber: "asc" } }, { clickedAt: "asc" }],
      include: { item: { select: { sku: true, cycleNumber: true } } },
    }),
    prisma.discontinuedItemHoldEvent.findMany({
      orderBy: [{ item: { sku: "asc" } }, { item: { cycleNumber: "asc" } }, { at: "asc" }, { createdAt: "asc" }],
      include: { item: { select: { sku: true, cycleNumber: true } } },
    }),
  ]);
  const timesDisabled = timesDisabledBySku(items);
  const holdTypes = new Set<string>(Object.values(HOLD_EVENTS));
  const holdEvents = events.filter((e) => holdTypes.has(e.event));
  const erpEvents = events.filter((e) => ERP_EVENT_TYPES.includes(e.event));

  const wb = new ExcelJS.Workbook();
  wb.created = now;

  addSheet(
    wb,
    "Item History",
    ITEM_COLUMNS,
    items.map((item) =>
      historyValues(item, timesDisabledOf(timesDisabled, item.sku)).map((v) => (v instanceof Date ? colombo(v) : v)),
    ),
  );

  const attemptNumber = new Map<string, number>();
  addSheet(
    wb,
    "Draft Attempts",
    ATTEMPT_COLUMNS,
    attempts.map((a) => {
      const n = (attemptNumber.get(a.itemId) ?? 0) + 1;
      attemptNumber.set(a.itemId, n);
      return [
        a.item.sku,
        n,
        colombo(a.clickedAt),
        a.clickedBy,
        RESULT_LABELS[a.result],
        colombo(a.checkedAt),
        a.item.cycleNumber,
      ];
    }),
  );

  addSheet(
    wb,
    "Hold History",
    HOLD_COLUMNS,
    holdEvents.map((e) => [
      e.item.sku,
      e.item.cycleNumber,
      colombo(e.at),
      HOLD_EVENT_LABELS[e.event] ?? e.event,
      e.oldValue,
      e.newValue,
      e.note,
    ]),
  );

  addSheet(
    wb,
    "ERP Events",
    ERP_EVENT_COLUMNS,
    erpEvents.map((e) => [
      e.item.sku,
      e.item.cycleNumber,
      colombo(e.at),
      isErpName(e.newValue) ? ERP_LABELS[e.newValue] : e.newValue,
      ERP_EVENT_LABELS[e.event] ?? e.event,
      e.note,
    ]),
  );

  return {
    fileName: `Discontinued_Items_History_${formatAppIsoDate(now)}.xlsx`,
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  };
}
