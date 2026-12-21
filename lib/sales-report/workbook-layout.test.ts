import * as ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import SaleEngine from "./engine";
import { writeSalesReportSheets, type SalesReportRow } from "./workbook-layout";
import { HyperFormula } from "hyperformula";

const sales = [
  ["OGF Shop", "Naduni", 0, 100], ["Kiribathgoda Shop", "Naduni", 0, 200], ["Online", "Naduni", 50, 0],
  ["Online", "Amy", 300, 0], ["Pepiliyana Shop", "Amy", 0, 40], ["Cool Planet Shop", "Amy", 0, 60],
  ["Online", "DM General", 80, 0], ["Online", "Maheshi - Palmers", 90, 0], ["Online", "Staff Sales", 20, 0],
] as const;

function fixture(extraSales: Array<[string, string, number, number]> = []) {
  const records = [...sales, ...extraSales];
  const byKey = new Map<string, number[]>(), byShopKey = new Map<string, number[]>();
  const vatByKey = new Map<string, number>(), vatByShop = new Map<string, number>();
  const palmByKey = new Map<string, number>(), palmByShop = new Map<string, number>();
  for (const [shop, merchant, online, showroom] of records) {
    const key = merchant.toLowerCase(), shopKey = `${shop.toLowerCase()}|${key}`, v = byKey.get(key) || [0, 0];
    byKey.set(key, [v[0] + online, v[1] + showroom]);
    byShopKey.set(shopKey, [online, showroom]);
    vatByKey.set(key, (vatByKey.get(key) || 0) + (online + showroom) / 10);
    vatByShop.set(shopKey, (online + showroom) / 10);
    palmByKey.set(key, (palmByKey.get(key) || 0) + (online + showroom) / 20);
    palmByShop.set(shopKey, (online + showroom) / 20);
  }
  const pivot = [...new Set(records.map((row) => row[0]))].map((shop) => ({ shop, showroom: records.filter((r) => r[0] === shop).reduce((n, r) => n + r[3], 0), merchants: records.filter((r) => r[0] === shop).map((r) => ({ merchant: r[1], online: r[2], showroom: r[3] })) }));
  const row = (outlet: string, name: string, showroomTarget: number, onlineTarget: number) => ({ outlet, name, key: name, showroomTarget, onlineTarget });
  const settings = {
    rows: [row("OGF", "Naduni", 1000, 0), row("Kiribathgoda", "Naduni", 2000, 500), row("Pepiliyana", "Imandi", 1000, 0), row("Online", "Amy", 0, 1000), row("Online", "DM General", 0, 200), row("Online", "Maheshi - Palmers", 0, 200), row("Online", "Staff Sales", 0, 0)],
    outletWarehouses: [["OGF", "OGF Shop"], ["Kiribathgoda", "Kiribathgoda Shop"], ["Pepiliyana", "Pepiliyana Shop"], ["Cool Planet", "Cool Planet Shop"]],
    workingDays: [["OGF", 25, 15], ["Kiribathgoda", 28, 28], ["Online", 24, 16]],
  };
  return { settings, result: { byKey, byShopKey, pivot, days: { report: SaleEngine.isoToSerial("2026-12-17"), dayNo: 17, daysInMonth: 31, remDays: 14, monthName: "DECEMBER" }, vat: { byKey: vatByKey, byShopKey: vatByShop, palmByKey, palmByShopKey: palmByShop } } };
}

const numeric = (cell: ExcelJS.Cell) => typeof cell.value === "number" ? cell.value : cell.value && typeof cell.value === "object" && "result" in cell.value ? Number(cell.value.result) || 0 : 0;
function find(ws: ExcelJS.Worksheet, col: string, label: string) {
  let found = 0;
  ws.eachRow((row) => { if (!found && row.getCell(col).value === label) found = row.number; });
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

describe("New Sheet sales report template", () => {
  let workbook: ExcelJS.Workbook;
  beforeAll(async () => {
    const { settings, result } = fixture();
    const bytes = await SaleEngine.buildCosmoReport(ExcelJS, result, settings);
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
  });

  it("keeps two tabs and separates online and shop headers with merchant grouping", () => {
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual(["Merchant Wise", "Outlet Wise"]);
    const ws = workbook.getWorksheet("Merchant Wise")!;
    expect(ws.getCell("C4").value).toBe("Merchant Name");
    expect(ws.getCell("D4").value).toBe("Outlet Name");
    expect(ws.getCell("E5").value).toBe("Total Target");
    expect(ws.getCell("G5").value).toBe("Showroom Sale");
    expect(ws.getCell("O4").value).toBe("VAT Sale");
    expect(ws.getCell("Q4").value).toBe("VAT Sale %");
    const amy = find(ws, "C", "Amy"), naduni = find(ws, "C", "Naduni");
    expect(amy).toBeLessThan(naduni);
    expect(ws.getCell(`C${naduni + 1}`).master.address).toBe(`C${naduni}`);
    expect(ws.getCell(`D${naduni + 2}`).value).toBe("Total");
    expect(numeric(ws.getCell(`F${naduni + 2}`))).toBe(300);
    expect(numeric(ws.getCell(`I${naduni + 2}`))).toBe(50); // online attributed once
    expect(numeric(ws.getCell(`G${amy + 2}`))).toBe(100); // both showroom locations
    expect(numeric(ws.getCell(`H${amy + 2}`))).toBe(300);
    expect(numeric(ws.getCell(`K${amy + 2}`))).toBe(600); // includes the zero-target outlet's sales
    expect(numeric(ws.getCell(`L${amy + 2}`))).toBe(75);
    expect(numeric(ws.getCell(`M${amy + 2}`))).toBeCloseTo(400 / 17 * 31);
    expect(workbook.getWorksheet("Outlet Wise")!.getCell("D5").value).toBe("Showroom Target");
  });

  it("uses configured remaining days with no month field and preserves calendar forecasts", () => {
    const ws = workbook.getWorksheet("Merchant Wise")!, n = find(ws, "C", "Naduni"), a = find(ws, "C", "Amy");
    expect(numeric(ws.getCell(`L${n}`))).toBe(90); // (1000 - 100) / (25 - 15)
    expect(numeric(ws.getCell(`L${n + 1}`))).toBe(0); // no remaining workdays
    expect(numeric(ws.getCell(`M${n}`))).toBeCloseTo(100 / 17 * 31);
    expect(numeric(ws.getCell(`L${a}`))).toBe(82.5); // (1000 - 340) / 8
    expect(numeric(ws.getCell(`M${a}`))).toBeCloseTo(340 / 17 * 31);
  });

  it("reconciles grand totals without counting subtotals or online sales twice", () => {
    const ws = workbook.getWorksheet("Merchant Wise")!, r = find(ws, "C", "Grand Total");
    expect(numeric(ws.getCell(`F${r}`))).toBe(400);
    expect(numeric(ws.getCell(`I${r}`))).toBe(540);
    expect(numeric(ws.getCell(`O${r}`))).toBeCloseTo(94);
    expect(numeric(ws.getCell(`P${r}`))).toBeCloseTo(47);
    expect(numeric(ws.getCell(`E${r}`))).toBe(4000);
    expect(numeric(ws.getCell(`H${r}`))).toBe(1900);
    const outlet = workbook.getWorksheet("Outlet Wise")!;
    const pep = find(outlet, "C", "Pepiliyana"), cool = find(outlet, "C", "Cool Planet");
    expect(numeric(outlet.getCell(`E${pep}`))).toBe(40);
    expect(numeric(outlet.getCell(`E${cool}`))).toBe(60);
  });

  it("keeps summaries unfilled, Palmers orange and all exported formulas local", () => {
    const ws = workbook.getWorksheet("Merchant Wise")!, p = find(ws, "C", "Maheshi - Palmers"), s = find(ws, "C", "Showroom Total");
    for (let col = 4; col <= 18; col++) expect(ws.getCell(p, col).fill).toMatchObject({ fgColor: { argb: "FFFFC58B" } });
    expect(ws.getCell(`E${s}`).fill).toMatchObject({ pattern: "none" });
    expect(ws.getRow(s - 1).height).toBe(13.2);
    for (const sheet of workbook.worksheets) sheet.eachRow((row) => row.eachCell((cell) => {
      if (cell.value && typeof cell.value === "object" && "formula" in cell.value) {
        expect(cell.value.formula).not.toMatch(/#REF!|Table\d|\[.*xlsx\]/);
        expect(cell.value.result).not.toMatchObject({ error: expect.anything() });
      }
    }));
  });

  it("assigns an unmapped merchant's online and Pepiliyana sales only once", async () => {
    const { settings, result } = fixture([["Online", "UNMAPPED NEW", 50, 0], ["OGF Shop", "UNMAPPED NEW", 0, 100], ["Kiribathgoda Shop", "UNMAPPED NEW", 0, 200], ["Pepiliyana Shop", "UNMAPPED NEW", 0, 30]]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await SaleEngine.buildCosmoReport(ExcelJS, result, settings));
    const ws = wb.getWorksheet("Merchant Wise")!, r = find(ws, "C", "Grand Total");
    expect(numeric(ws.getCell(`F${r}`))).toBe(730);
    expect(numeric(ws.getCell(`I${r}`))).toBe(590);
    expect(numeric(ws.getCell(`O${r}`))).toBeCloseTo(132);
    expect(numeric(ws.getCell(`P${r}`))).toBeCloseTo(66);
  });

  it("uses the sales target for percentages even when separate VAT and Palmers targets are configured", async () => {
    const { settings, result } = fixture();
    Object.assign(settings.rows.find((r) => r.name === "Amy")!, { vatTarget: 200, palmersTarget: 100 });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await SaleEngine.buildCosmoReport(ExcelJS, result, settings));
    const ws = wb.getWorksheet("Merchant Wise")!, r = find(ws, "C", "Amy");
    expect(numeric(ws.getCell(`Q${r}`))).toBeCloseTo(34 / 1000 * 10);
    expect(numeric(ws.getCell(`R${r}`))).toBeCloseTo(17 / 1000 * 20);
    const total = r + 2;
    expect(numeric(ws.getCell(`Q${total}`))).toBeCloseTo(40 / 1000 * 10);
    expect(numeric(ws.getCell(`R${total}`))).toBeCloseTo(20 / 1000 * 20);
  });

  it("matches the December 20 reference for online, shop, subtotal, outlet and special summary formulas", async () => {
    const row = (name: string, outlet: string, showroomTarget: number, onlineTarget: number, vat: number, palmers: number): SalesReportRow => ({
      name, key: name, outlet, showroomTarget, onlineTarget, vat, palmers,
      showroom: 0, online: 0, workingDaysLeft: 10, vatTarget: 1, palmersTarget: 1,
    });
    const rows = [row("Ishadi", "Online", 0, 2500000, 103948.07, 47370),
      row("Maheshi - Palmers", "Online", 0, 1000000, 392344.02, 230644.02),
      row("Staff Sales", "Online", 0, 0, 0, 0), row("No target", "Online", 0, 0, 100, 50),
      row("Semini", "OGF", 7000000, 1500000, 544845.5, 190250),
      row("Naduni", "OGF", 3000000, 0, 213491, 67000),
      row("Naduni", "Kiribathgoda", 3400000, 800000, 219059.75, 114605)];
    const original = new ExcelJS.Workbook();
    writeSalesReportSheets(original, { title: "Reference formula check", daysElapsed: 20, daysInMonth: 31,
      groups: [{ outlet: "", rows }],
      outlets: [row("", "OGF", 10000000, 0, 758336.5, 257250), row("", "Zero target", 0, 0, 100, 50)],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await original.xlsx.writeBuffer());
    const ws = wb.getWorksheet("Merchant Wise")!, ow = wb.getWorksheet("Outlet Wise")!;
    const ishadi = find(ws, "C", "Ishadi"), semini = find(ws, "C", "Semini"), naduni = find(ws, "C", "Naduni") + 2;
    for (const [r, vatPct, palmersPct] of [[ishadi, .41579228, .37896], [semini, .640994705882353, .4476470588235294], [naduni, .6007649305555556, .5044583333333333]]) {
      expect(numeric(ws.getCell(`Q${r}`))).toBeCloseTo(vatPct, 10);
      expect(numeric(ws.getCell(`R${r}`))).toBeCloseTo(palmersPct, 10);
    }
    const palmersSummary = find(ws, "C", "Grand Total") - 2;
    expect(ws.getCell(`C${palmersSummary}`).value).toBe("Maheshi - Palmers");
    expect(numeric(ws.getCell(`Q${palmersSummary}`))).toBeCloseTo(.39234402);
    expect(numeric(ws.getCell(`R${palmersSummary}`))).toBeCloseTo(.23064402);
    for (const label of ["Maheshi - Palmers", "Staff Sales", "Grand Total"]) {
      const r = find(ws, "C", label);
      expect(ws.getCell(`Q${r}`).value).toBeNull(); expect(ws.getCell(`R${r}`).value).toBeNull();
    }
    const merchantSummary = find(ws, "C", "Merchant Total");
    expect(numeric(ws.getCell(`Q${merchantSummary}`))).toBeCloseTo(104048.07 / 2500000 * 10);
    const showroomSummary = find(ws, "C", "Showroom Total");
    expect(numeric(ws.getCell(`R${showroomSummary}`))).toBeCloseTo(371855 / 15700000 * 20);
    expect(numeric(ow.getCell("M6"))).toBeCloseTo(.7583365);
    expect(numeric(ow.getCell("N6"))).toBeCloseTo(.5145);

    // Recalculate the exported formulas independently, then edit targets to
    // ensure the percentages remain linked instead of using stale constants.
    for (const sheet of [ws, ow]) {
      const cells = Array.from({ length: sheet.rowCount }, (_, r) => Array.from({ length: sheet.columnCount }, (_, c) => {
        const cell = sheet.getCell(r + 1, c + 1);
        if (cell.isMerged && cell.master.address !== cell.address) return null;
        return cell.formula ? `=${cell.formula}` : typeof cell.value === "number" || typeof cell.value === "string" ? cell.value : null;
      }));
      const hf = HyperFormula.buildFromArray(cells, { licenseKey: "gpl-v3" });
      const read = (address: string) => hf.getCellValue(hf.simpleCellAddressFromString(address, 0)!);
      const change = (address: string, value: number) => hf.setCellContents(hf.simpleCellAddressFromString(address, 0)!, [[value]]);
      if (sheet === ws) {
        expect(read(`Q${ishadi}`)).toBeCloseTo(.41579228);
        expect(read(`R${naduni}`)).toBeCloseTo(.5044583333333333);
        change(`E${ishadi}`, 5000000); expect(read(`Q${ishadi}`)).toBeCloseTo(.20789614);
        change(`H${semini}`, 3000000); expect(read(`R${semini}`)).toBeCloseTo(190250 / 10000000 * 20);
        change(`E${ishadi}`, 0); expect(read(`Q${ishadi}`)).toBe("");
      } else {
        expect(read("N6")).toBeCloseTo(.5145);
        change("D6", 20000000); expect(read("N6")).toBeCloseTo(.25725);
        expect(read("M7")).toBe(""); expect(read("N7")).toBe("");
      }
      hf.destroy();
    }
  });
});
