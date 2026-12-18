import { expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { addCustomerReportCharts } from "./customer-report-charts";

it("writes editable, cell-linked charts with correct series and worksheet relationships", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Error Numbers");
  workbook.addWorksheet("Outlet Customers");
  workbook.addWorksheet("Online Customers");
  const summary = { columns: ["A & B", "C"], rows: [
    { label: "Existing Customers", counts: [12, 4], total: 16 },
    { label: "New Customers", counts: [7, 3], total: 10 },
    { label: "Foreign Customers", counts: [2, 0], total: 2 },
  ] };
  const result = await addCustomerReportCharts(new Uint8Array(await workbook.xlsx.writeBuffer()), [
    { sheet: 2, name: "Outlet Customers", summary, online: false },
    { sheet: 3, name: "Online Customers", summary, online: true },
  ], "2026-12-01", "2026-12-15");
  const zip = await JSZip.loadAsync(result);
  expect(Object.keys(zip.files).filter(path => /xl\/media\/.+/.test(path))).toEqual([]);
  const shop = await zip.file("xl/charts/chart1.xml")!.async("string");
  const online = await zip.file("xl/charts/chart2.xml")!.async("string");
  for (const chartXml of [shop, online]) {
    expect(chartXml.match(/<c:delete val="0"\/>/g)).toHaveLength(2);
    expect(chartXml).toContain('<c:tickLblPos val="low"/>');
    expect(chartXml).toContain('<c:tickLblSkip val="1"/>');
    expect(chartXml).toContain('$B$4:$C$4');
  }
  expect(shop.match(/<c:ser>/g)).toHaveLength(3);
  expect(online.match(/<c:ser>/g)).toHaveLength(2);
  expect(shop).toContain("&apos;Outlet Customers&apos;!$B$5:$C$5");
  expect(shop).toContain("&apos;Outlet Customers&apos;!$B$7:$C$7");
  expect(shop).toContain("A &amp; B");
  expect(shop).toContain('<c:v>12</c:v>');
  for (const color of ["387D22", "ED7D31", "087FA5"]) expect(shop).toContain(color);
  for (const id of [1, 2]) {
    expect(await zip.file(`xl/worksheets/sheet${id + 1}.xml`)!.async("string")).toContain('r:id="rIdCustomerChart"');
    expect(await zip.file(`xl/worksheets/_rels/sheet${id + 1}.xml.rels`)!.async("string")).toContain(`../drawings/drawing${id}.xml`);
    expect(await zip.file(`xl/drawings/_rels/drawing${id}.xml.rels`)!.async("string")).toContain(`../charts/chart${id}.xml`);
  }
});

it("does not create a broken chart when no merchants are selected", async () => {
  const workbook = new ExcelJS.Workbook(); workbook.addWorksheet("Online Customers");
  const result = await addCustomerReportCharts(new Uint8Array(await workbook.xlsx.writeBuffer()), [
    { sheet: 1, name: "Online Customers", summary: { columns: [], rows: [] }, online: true },
  ], "2026-12-01", "2026-12-15");
  const zip = await JSZip.loadAsync(result);
  expect(zip.file("xl/charts/chart1.xml")).toBeNull();
});
