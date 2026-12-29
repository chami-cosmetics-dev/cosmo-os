import * as XLSX from "xlsx-js-style";
import { OSF_WORKBOOK_BAND_COLORS, type OsfWorkbookBandKey } from "../osf/workbook-band-styles";
import type { Result } from "./calculate";
import { catalogOnlyReason, type CatalogItem } from "./assemble";

type ExportRow = Record<string, unknown>;
const maxSaleRop = "Max Sale ROP (before rounding)";

function fieldBand(field: string): OsfWorkbookBandKey {
  if (/^(Effective )?\d{4}-\d{2}$/.test(field) || field === "Shop sale movement") return "sales";
  if (field === maxSaleRop || field === "Manual adjustment") return "calc";
  if (field.endsWith("ROP")) return "rop";
  return "identity";
}

function styleHeader(cell: XLSX.CellObject, band: OsfWorkbookBandKey, section = false) {
  const colors = OSF_WORKBOOK_BAND_COLORS[band];
  cell.s = {
    fill: { patternType: "solid", fgColor: { rgb: section ? colors.section : colors.header } },
    font: { bold: true, sz: 10, color: { rgb: section ? "000000" : colors.font } },
    alignment: { vertical: "center", wrapText: true },
  };
}

function warehouseSheet(
  rows: ExportRow[],
  warehouses: Map<string, string>,
  identity: string[],
  rounded: string,
  details: string[],
  catalogOnly: CatalogItem[] = [],
) {
  const items = new Map<string, Map<string, ExportRow>>();
  for (const row of rows) {
    const sku = String(row.SKU);
    const item = items.get(sku) ?? new Map<string, ExportRow>();
    item.set(String(row["Warehouse ID"]), row);
    items.set(sku, item);
  }

  const headings = [...identity];
  const bands: string[] = ["Item"];
  const merges: XLSX.Range[] = [];
  const columns: { id: string; field: string }[] = [];
  function band(label: string, start: number, width: number) {
    if (!width) return;
    bands[start] = label;
    if (width > 1)
      merges.push({ s: { r: 0, c: start }, e: { r: 0, c: start + width - 1 } });
  }
  band("Item", 0, identity.length);
  for (const [id, label] of warehouses) {
    band(label, headings.length, 2);
    for (const field of [maxSaleRop, rounded]) {
      headings.push(field);
      columns.push({ id, field });
    }
  }
  for (const field of details) {
    band(field, headings.length, warehouses.size);
    for (const [id, label] of warehouses) {
      headings.push(label);
      columns.push({ id, field });
    }
  }
  const sheet = XLSX.utils.aoa_to_sheet([bands, headings]);
  for (let c = 0; c < headings.length; c++) {
    const field = columns[c - identity.length]?.field ?? headings[c];
    const band = fieldBand(field);
    const section = sheet[XLSX.utils.encode_cell({ r: 0, c })];
    if (section) styleHeader(section, field === maxSaleRop ? "rop" : band, true);
    styleHeader(sheet[XLSX.utils.encode_cell({ r: 1, c })], band);
  }
  sheet["!rows"] = [{ hpt: 28 }, { hpt: 32 }];
  let index = 2;
  for (const item of items.values()) {
    const row: unknown[] = identity.map((field) =>
      [...new Set(Array.from(item.values(), (entry) => entry[field]).filter(Boolean))].join(" / "),
    );
    for (const { id, field } of columns) {
      const value = item.get(id)?.[field];
      row.push(value === "" ? null : value);
    }
    XLSX.utils.sheet_add_aoa(sheet, [row], { origin: { r: index++, c: 0 } });
  }
  for (const item of catalogOnly) {
    XLSX.utils.sheet_add_aoa(sheet, [[item.sku, item.name, item.brand, item.base, catalogOnlyReason]],
      { origin: { r: index++, c: 0 } });
  }
  sheet["!merges"] = merges;
  sheet["!cols"] = headings.map((h) => ({
    wch: h === "Product" ? 44 : Math.max(14, Math.min(64, h.length + 3)),
  }));
  sheet["!autofilter"] = {
    ref: XLSX.utils.encode_range({ s: { r: 1, c: 0 }, e: { r: index - 1, c: headings.length - 1 } }),
  };
  return sheet;
}

export function buildRopWorkbook(
  allRows: Record<string, unknown>[],
  calculated: Result[],
  months: string[],
  batch: Record<string, unknown>,
  catalogOnly: CatalogItem[] = [],
) {
  const book = XLSX.utils.book_new();
  const warehouses = new Map<string, string>();
  for (const row of allRows) {
    const id = String(row["Warehouse ID"]);
    if (!warehouses.has(id))
      warehouses.set(id, [row["ERP instance"], row.Warehouse].filter(Boolean).join(" · "));
  }
  const identity = ["SKU", "Product", "Brand", "Base SKU"];
  if (catalogOnly.length) identity.push("Catalog note");
  const shared = new Set([...identity, "Warehouse", "Warehouse ID", "ERP instance", maxSaleRop, "Generated ROP"]);
  const details = Object.keys(allRows[0] ?? {}).filter((key) => !shared.has(key));
  const all = warehouseSheet(allRows, warehouses, identity, "Generated ROP", details, catalogOnly);
  XLSX.utils.book_append_sheet(book, all, "ROP review");
  const ready = warehouseSheet(calculated.map((r) => ({
    SKU: r.sku,
    Product: r.name,
    "Warehouse ID": r.warehouseId,
    ...Object.fromEntries(months.map((month, i) => [month, r.effective[i]])),
    "Current ERP ROP": r.current,
    [maxSaleRop]: r.unrounded,
    "Calculated ROP": r.generated,
    "Proposed ROP": r.final,
  })), warehouses, ["SKU", "Product"], "Calculated ROP", ["Proposed ROP", "Current ERP ROP", ...months]);
  XLSX.utils.book_append_sheet(book, ready, "Calculated ROPs");
  const batchSheet = XLSX.utils.json_to_sheet([batch]);
  Object.keys(batch).forEach((_, c) => {
    styleHeader(batchSheet[XLSX.utils.encode_cell({ r: 0, c })], "identity");
  });
  XLSX.utils.book_append_sheet(book, batchSheet, "Batch");
  return book;
}

export function saveRopWorkbook(...args: Parameters<typeof buildRopWorkbook>) {
  const months = args[2];
  XLSX.writeFile(
    buildRopWorkbook(...args),
    `ROP ${months[0]} to ${months[2]}.xlsx`,
    { compression: true },
  );
}
