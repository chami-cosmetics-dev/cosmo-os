import type * as ExcelJS from "exceljs";

/** Layout from DUMP2 - 17.12.2026.xlsx / New Sheet. Values come from the
 * report engine; the example's historical targets and external formulas do not. */
export type SalesReportRow = {
  name: string;
  key: string;
  outlet: string;
  showroomTarget: number | null;
  onlineTarget: number | null;
  vatTarget: number | null;
  palmersTarget: number | null;
  showroom: number;
  online: number;
  vat: number;
  palmers: number;
  workingDaysLeft: number;
};
type Outlet = Pick<SalesReportRow, "outlet" | "showroomTarget" | "showroom" | "vat" | "palmers" | "vatTarget" | "palmersTarget" | "workingDaysLeft">;
type Layout = {
  title: string;
  daysElapsed: number;
  daysInMonth: number;
  groups: Array<{ outlet: string; rows: SalesReportRow[] }>;
  outlets: Outlet[];
};
type Measures = "showroomTarget" | "onlineTarget" | "showroom" | "online" | "vat" | "palmers" | "balance" | "perDay" | "forecast";
type WrittenRow = { source: SalesReportRow; refs: Record<Measures, string>; values: Record<Measures, number> };
const colors = { header: "FF8EA9DB", achievement: "FFB4C6E7", percent: "FFDDEBF7", shop: "FFFFF2CC", total: "FFFBE3D6", online: "FFD9F2D0", vat: "FFCCCCFF", vatTotal: "FFF0E1FF", palmers: "FFFFC58B", white: "FFFFFFFF" };
const money = '#,##0;[Red](#,##0);"-"';
const percent = '0.0%;[Red](0.0%);"-"';
const edge: ExcelJS.Border = { style: "thin", color: { argb: "FF000000" } };
const lower = (value: string) => value.trim().toLowerCase();
const keys = (row: SalesReportRow) => (row.key || row.name).split(",").map(lower).filter(Boolean);
const sum = (rows: SalesReportRow[], key: keyof SalesReportRow) => rows.reduce((value, row) => value + (Number(row[key]) || 0), 0);

function paint(cell: ExcelJS.Cell, color: string) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };
}
function formula(ws: ExcelJS.Worksheet, address: string, expression: string, result: number | null) {
  ws.getCell(address).value = { formula: expression, result: result == null || !Number.isFinite(result) ? "" : result };
}
function ratio(ws: ExcelJS.Worksheet, address: string, numerator: string, denominator: string, value: number, target: number) {
  formula(ws, address, `IFERROR(${numerator}/(${denominator}),"")`, target ? value / target : null);
  ws.getCell(address).numFmt = percent;
}

/** New Sheet (20 December): these achievements use the sales target, not the
 * separately configured VAT/Palmers targets. Keep references live in Excel. */
function categoryAchievement(ws: ExcelJS.Worksheet, address: string, saleRef: string, targetRef: string, sale: number, target: number, multiplier: number) {
  formula(ws, address, `IFERROR(IF((${targetRef})=0,"",(${saleRef}/(${targetRef}))*${multiplier}),"")`, target ? sale / target * multiplier : null);
  ws.getCell(address).numFmt = percent;
}

function sheet(wb: ExcelJS.Workbook, name: string, title: string, end: string, data: Layout) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 5, showGridLines: false }] });
  // Same widths and gutter as the supplied New Sheet.
  [0.89, 5, 23.33, 15.11, 12.44, 14.22, 13.78, 14.33, 13.44, 12, 13.66, 14.89, 16.89, 13.55, 11.66, 11.66, 14.11, 10].forEach((width, i) => { ws.getColumn(i + 1).width = width; });
  ws.getCell("V1").value = data.daysElapsed;
  ws.getCell("X1").value = data.daysInMonth;
  for (let c = 22; c <= 24; c++) ws.getColumn(c).hidden = true;
  ws.mergeCells(`B2:${end}2`);
  ws.getCell("B2").value = title;
  ws.getCell("B2").font = { name: "Calibri", size: 12, bold: true };
  ws.getCell("B2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(1).height = 11.4;
  ws.getRow(2).height = 18;
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  return ws;
}

function header(ws: ExcelJS.Worksheet, at: number, kind: "online" | "shop" | "outlet") {
  const outlet = kind === "outlet", start = outlet ? 3 : 2, end = outlet ? 14 : 18;
  for (let r = at; r <= at + 1; r++) for (let c = start; c <= end; c++) {
    const cell = ws.getCell(r, c);
    paint(cell, colors.header);
    cell.font = { name: "Calibri", size: 12, bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { top: edge, bottom: edge, left: edge, right: edge };
  }
  ws.getRow(at).height = 15.6;
  ws.getRow(at + 1).height = 31.2;
  const fixed: Record<string, string> = outlet
    ? { C: "Outlet Name", G: "Balance", H: "Per Day Target", I: "Forecast Month End Achievement", J: "Forecast Achievement %", K: "VAT Sale", L: "Palmers Sale", M: "VAT Sale %", N: "Palmers Sale %" }
    : { B: "No", C: "Merchant Name", D: "Outlet Name", K: "Balance", L: "Per Day Target", M: "Forecast Month End Achievement", N: "Forecast Achievement %", O: "VAT Sale", P: "Palmers Sale", Q: "VAT Sale %", R: "Palmers Sale %" };
  for (const [col, title] of Object.entries(fixed)) {
    ws.mergeCells(`${col}${at}:${col}${at + 1}`);
    ws.getCell(`${col}${at}`).value = title;
  }
  const sections = outlet ? [["D", "F", "Shop"]] : kind === "online" ? [["E", "J", "Achievement"]] : [["E", "G", "Shop"], ["H", "J", "Online"]];
  for (const [from, to, text] of sections) {
    ws.mergeCells(`${from}${at}:${to}${at}`);
    ws.getCell(`${from}${at}`).value = text;
  }
  const labels: Record<string, string> = outlet ? { D: "Showroom Target", E: "Showroom Sale", F: "Showroom Sale %" }
    : kind === "online" ? { E: "Total Target", G: "Showroom Sale", H: "Online Sale", I: "Total Sale", J: "Total Sale %" }
      : { E: "Showroom Target", F: "Showroom Sale", G: "Showroom Sale %", H: "Online Target", I: "Online Sale", J: "Online Sale %" };
  if (kind === "online") ws.mergeCells(`E${at + 1}:F${at + 1}`);
  for (const [col, text] of Object.entries(labels)) {
    const cell = ws.getCell(`${col}${at + 1}`);
    cell.value = text;
    if (text.endsWith("%")) paint(cell, colors.percent);
    else if (text.endsWith("Sale")) paint(cell, colors.achievement);
  }
}

function body(ws: ExcelJS.Worksheet, at: number, first: number, last: number, fill: string, vatStart: number, bold: boolean, forecastRatio: number | null, summary = false) {
  ws.getRow(at).height = 19.8;
  for (let col = first; col <= last; col++) {
    const cell = ws.getCell(at, col);
    cell.font = { name: "Calibri", size: 12, bold, color: { argb: !summary && forecastRatio != null && Math.round(forecastRatio * 1000) < 900 ? "FFFF0000" : "FF000000" } };
    cell.alignment = { vertical: "middle", horizontal: col < (first === 3 && last === 14 ? 4 : 5) ? "left" : "right" };
    cell.numFmt = money;
    if (summary) {
      cell.fill = { type: "pattern", pattern: "none" };
      cell.border = { bottom: edge };
    } else {
      paint(cell, col >= vatStart && fill !== colors.palmers ? (bold ? colors.vatTotal : colors.vat) : fill);
      cell.border = { top: edge, bottom: edge, left: edge, right: edge };
    }
  }
}

export function writeSalesReportSheets(wb: ExcelJS.Workbook, data: Layout) {
  wb.calcProperties.fullCalcOnLoad = true;
  const ws = sheet(wb, "Merchant Wise", data.title, "R", data);
  const allRows = data.groups.flatMap((group) => group.rows);
  // Group by mapped identity, not outlet. Preserve the configured order within
  // each section and show a merchant's online row before their showroom rows.
  const merchantGroups: Array<{ rows: SalesReportRow[]; online: boolean; name: string }> = [];
  for (const source of allRows) {
    let group = merchantGroups.find((item) => item.rows.some((row) => keys(row).some((key) => keys(source).includes(key))));
    if (!group) merchantGroups.push(group = { rows: [], online: false, name: source.name });
    group.rows.push(source);
    if (lower(source.outlet) === "online") { group.online = true; group.name = source.name; }
  }
  const written: WrittenRow[] = [];
  let next = 4;
  for (const online of [true, false]) {
    header(ws, next, online ? "online" : "shop");
    next += 2;
    let number = 0;
    const groups = merchantGroups.filter((group) => group.online === online);
    if (online) groups.sort((a, b) => allRows.findIndex((r) => r === a.rows.find((x) => lower(x.outlet) === "online")) - allRows.findIndex((r) => r === b.rows.find((x) => lower(x.outlet) === "online")));
    for (const group of groups) {
      number++;
      const start = next;
      const entries: WrittenRow[] = [];
      const sources = [...group.rows].sort((a, b) => Number(lower(b.outlet) === "online") - Number(lower(a.outlet) === "online"));
      for (const source of sources) {
        const r = next++, st = source.showroomTarget || 0, ot = source.onlineTarget || 0;
        const target = online ? st + ot : st, sale = online ? source.showroom + source.online : source.showroom;
        const balance = target - sale, forecast = target ? sale / data.daysElapsed * data.daysInMonth : 0;
        const isPalmers = /palmers/i.test(source.name), isStaff = /staff sales/i.test(source.name);
        const fill = isPalmers ? colors.palmers : isStaff || (online && sources.length > 1) ? colors.white : online ? colors.online : sources.length > 1 ? colors.shop : colors.total;
        body(ws, r, 2, 18, fill, 15, sources.length === 1, target ? forecast / target : null);
        ws.getCell(`D${r}`).value = source.outlet;
        ws.getCell(`E${r}`).value = target || null;
        ws.getCell(`O${r}`).value = source.vat;
        ws.getCell(`P${r}`).value = source.palmers;
        let refs: WrittenRow["refs"];
        if (online) {
          ws.mergeCells(`E${r}:F${r}`);
          ws.getCell(`G${r}`).value = source.showroom;
          ws.getCell(`H${r}`).value = source.online;
          formula(ws, `I${r}`, `SUM(G${r}:H${r})`, sale);
          ratio(ws, `J${r}`, `I${r}`, `E${r}`, sale, target);
          refs = { showroomTarget: `${st}`, onlineTarget: st ? `E${r}-${st}` : `E${r}`, showroom: `G${r}`, online: `H${r}`, vat: `O${r}`, palmers: `P${r}`, balance: `K${r}`, perDay: `L${r}`, forecast: `M${r}` };
        } else {
          ws.getCell(`F${r}`).value = source.showroom;
          ws.getCell(`H${r}`).value = ot || null;
          ws.getCell(`I${r}`).value = source.online;
          ratio(ws, `G${r}`, `F${r}`, `E${r}`, source.showroom, st);
          ratio(ws, `J${r}`, `I${r}`, `H${r}`, source.online, ot);
          refs = { showroomTarget: `E${r}`, onlineTarget: `H${r}`, showroom: `F${r}`, online: `I${r}`, vat: `O${r}`, palmers: `P${r}`, balance: `K${r}`, perDay: `L${r}`, forecast: `M${r}` };
        }
        const salesCol = online ? "I" : "F";
        formula(ws, `K${r}`, `IF(E${r}=0,"",E${r}-${salesCol}${r})`, target ? balance : null);
        formula(ws, `L${r}`, `IF(E${r}=0,"",IFERROR(K${r}/${source.workingDaysLeft},""))`, target && source.workingDaysLeft > 0 ? balance / source.workingDaysLeft : null);
        // Keep the existing calendar-day forecast method, independent of working days.
        formula(ws, `M${r}`, `IF(E${r}=0,"",${salesCol}${r}/$V$1*$X$1)`, target ? forecast : null);
        ratio(ws, `N${r}`, `M${r}`, `E${r}`, forecast, target);
        const combinedTarget = online ? `E${r}` : `E${r}+H${r}`;
        if (!isPalmers && !isStaff) {
          categoryAchievement(ws, `Q${r}`, `O${r}`, combinedTarget, source.vat, st + ot, 10);
          categoryAchievement(ws, `R${r}`, `P${r}`, combinedTarget, source.palmers, st + ot, 20);
        }
        const item = { source, refs, values: { showroomTarget: st, onlineTarget: ot, showroom: source.showroom, online: source.online, vat: source.vat, palmers: source.palmers, balance: target ? balance : 0, perDay: target && source.workingDaysLeft > 0 ? balance / source.workingDaysLeft : 0, forecast } };
        entries.push(item);
        written.push(item);
      }
      if (entries.length > 1) {
        const r = next++;
        const target = sum(sources, "showroomTarget") + (online ? sum(sources, "onlineTarget") : 0);
        const sale = sum(sources, "showroom") + (online ? sum(sources, "online") : 0);
        const forecast = sale / data.daysElapsed * data.daysInMonth;
        body(ws, r, 2, 18, online ? colors.online : colors.total, 15, true, target ? forecast / target : null);
        ws.getCell(`D${r}`).value = "Total";
        const column = online ? { E: "showroomTarget", G: "showroom", H: "online", O: "vat", P: "palmers", K: "balance", L: "perDay", M: "forecast" } : { E: "showroomTarget", F: "showroom", H: "onlineTarget", I: "online", O: "vat", P: "palmers", K: "balance", L: "perDay", M: "forecast" };
        for (const [col, key] of Object.entries(column)) aggregate(ws, `${col}${r}`, entries, key as Measures);
        if (online) {
          ws.mergeCells(`E${r}:F${r}`);
          formula(ws, `E${r}`, `SUM(${entries.map((e) => `E${Number(e.refs.showroom.slice(1))}`).join(",")})`, target);
          formula(ws, `I${r}`, `SUM(G${r}:H${r})`, sum(sources, "showroom") + sum(sources, "online"));
        } else ratio(ws, `G${r}`, `F${r}`, `E${r}`, sum(sources, "showroom"), target);
        formula(ws, `K${r}`, `IF(E${r}=0,"",E${r}-${online ? "I" : "F"}${r})`, target ? target - sale : null);
        if (online) {
          const remaining = sources.find((row) => lower(row.outlet) === "online")!.workingDaysLeft;
          formula(ws, `L${r}`, `IF(E${r}=0,"",IFERROR(K${r}/${remaining},""))`, target && remaining > 0 ? (target - sale) / remaining : null);
        }
        formula(ws, `M${r}`, `IF(E${r}=0,"",${online ? "I" : "F"}${r}/$V$1*$X$1)`, target ? forecast : null);
        ratio(ws, `J${r}`, `I${r}`, `${online ? "E" : "H"}${r}`, online ? sum(sources, "showroom") + sum(sources, "online") : sum(sources, "online"), online ? target : sum(sources, "onlineTarget"));
        ratio(ws, `N${r}`, `M${r}`, `E${r}`, forecast, target);
        const totalTarget = sum(sources, "showroomTarget") + sum(sources, "onlineTarget");
        if (!/palmers|staff sales/i.test(group.name)) {
          for (const [col, saleCol, measure, multiplier] of [["Q", "O", "vat", 10], ["R", "P", "palmers", 20]] as const) {
            categoryAchievement(ws, `${col}${r}`, `${saleCol}${r}`, online ? `E${r}` : `E${r}+H${r}`, sum(sources, measure), totalTarget, multiplier);
          }
        }
      }
      ws.getCell(start, 2).value = number;
      ws.getCell(start, 3).value = group.name;
      if (next - 1 > start) for (const col of [2, 3]) ws.mergeCells(start, col, next - 1, col);
      ws.getCell(start, 3).alignment = { vertical: "middle", horizontal: "left", wrapText: true };
      ws.getCell(start, 3).font = { ...ws.getCell(start, 3).font, bold: true };
      if (next - start === 1 && group.name.length > 20) ws.getRow(start).height = 39.6;
      for (const col of [2, 3]) paint(ws.getCell(start, col), online ? colors.online : sources.length > 1 ? colors.shop : colors.total);
    }
    ws.getRow(next++).height = 13.2;
  }
  const isOnline = (entry: WrittenRow) => lower(entry.source.outlet) === "online";
  const summaries: Array<[string, WrittenRow[]]> = [
    ["Showroom Total", written.filter((r) => !isOnline(r))],
    ["Merchant Total", written.filter((r) => isOnline(r) && !/dm\s*general|palmers|staff\s*sales/i.test(r.source.name))],
    ["DM General Total", written.filter((r) => isOnline(r) && /dm\s*general/i.test(r.source.name))],
    ["Maheshi - Palmers", written.filter((r) => isOnline(r) && /palmers/i.test(r.source.name))],
    ["Grand Total", written],
  ];
  for (const [label, entries] of summaries) {
    if (label === "Grand Total") ws.getRow(next++).height = 13.2;
    const r = next++;
    body(ws, r, 3, 18, colors.white, 19, true, null, true);
    ws.mergeCells(`C${r}:D${r}`);
    ws.getCell(`C${r}`).value = label;
    for (const [col, key] of Object.entries({ E: "showroomTarget", F: "showroom", H: "onlineTarget", I: "online", O: "vat", P: "palmers", L: "perDay" })) aggregate(ws, `${col}${r}`, entries, key as Measures);
    const st = totalValue(entries, "showroomTarget"), ot = totalValue(entries, "onlineTarget"), sales = totalValue(entries, "showroom") + totalValue(entries, "online");
    ratio(ws, `G${r}`, `F${r}`, `E${r}`, totalValue(entries, "showroom"), st);
    ratio(ws, `J${r}`, `I${r}`, `H${r}`, totalValue(entries, "online"), ot);
    formula(ws, `K${r}`, `SUM(E${r},H${r})-SUM(F${r},I${r})`, st + ot - sales);
    formula(ws, `M${r}`, `SUM(F${r},I${r})/$V$1*$X$1`, sales / data.daysElapsed * data.daysInMonth);
    ratio(ws, `N${r}`, `M${r}`, `E${r}+H${r}`, sales / data.daysElapsed * data.daysInMonth, st + ot);
    // The supplied reference leaves Grand Total percentages blank, and compares
    // Maheshi - Palmers directly to its full target (without the 10/20 factors).
    if (label !== "Grand Total") {
      for (const [col, saleCol, measure, multiplier] of [["Q", "O", "vat", 10], ["R", "P", "palmers", 20]] as const) {
        categoryAchievement(ws, `${col}${r}`, `${saleCol}${r}`, `E${r}+H${r}`, totalValue(entries, measure), st + ot, label === "Maheshi - Palmers" ? 1 : multiplier);
      }
    }
  }
  ws.pageSetup.printArea = `B2:R${next - 1}`;

  const ow = sheet(wb, "Outlet Wise", data.title, "N", data);
  header(ow, 4, "outlet");
  let r = 6;
  for (const outlet of data.outlets) {
    const target = outlet.showroomTarget || 0, sale = outlet.showroom;
    const forecast = sale / data.daysElapsed * data.daysInMonth;
    body(ow, r, 3, 14, colors.total, 11, true, target ? forecast / target : null);
    ow.getCell(`C${r}`).value = outlet.outlet;
    ow.getCell(`D${r}`).value = target || null;
    ow.getCell(`E${r}`).value = sale;
    ratio(ow, `F${r}`, `E${r}`, `D${r}`, sale, target);
    formula(ow, `G${r}`, `IF(D${r}=0,"",D${r}-E${r})`, target ? target - sale : null);
    formula(ow, `H${r}`, `IF(D${r}=0,"",IFERROR(G${r}/${outlet.workingDaysLeft},""))`, target && outlet.workingDaysLeft > 0 ? (target - sale) / outlet.workingDaysLeft : null);
    formula(ow, `I${r}`, `IF(D${r}=0,"",E${r}/$V$1*$X$1)`, target ? forecast : null);
    ratio(ow, `J${r}`, `I${r}`, `D${r}`, forecast, target);
    ow.getCell(`K${r}`).value = outlet.vat;
    ow.getCell(`L${r}`).value = outlet.palmers;
    categoryAchievement(ow, `M${r}`, `K${r}`, `D${r}`, outlet.vat, target, 10);
    categoryAchievement(ow, `N${r}`, `L${r}`, `D${r}`, outlet.palmers, target, 20);
    r++;
  }
  ow.pageSetup.printArea = `C2:N${r - 1}`;
}

function totalValue(rows: WrittenRow[], key: Measures) { return rows.reduce((n, row) => n + row.values[key], 0); }
function aggregate(ws: ExcelJS.Worksheet, address: string, rows: WrittenRow[], key: Measures) {
  formula(ws, address, rows.length ? `SUM(${rows.map((r) => r.refs[key]).join(",")})` : "0", totalValue(rows, key));
}
