import { describe, expect, it } from "vitest";
import { read, utils } from "xlsx";
import { write } from "xlsx-js-style";
import { calculate, defaults, type InputRow } from "./calculate";
import { calculatedRops, reviewRows } from "./snapshot";
import { buildRopWorkbook } from "./workbook";

const months = ["2026-09", "2026-10", "2026-11"];
const input = (
  sku: string,
  sales: number[],
  edit: Partial<InputRow> = {},
): InputRow => ({
  sku,
  name: sku,
  brand: "",
  base: sku,
  warehouse: "Shop",
  warehouseId: "shop",
  type: "Shop",
  priority: "Top",
  allowed: "Yes",
  sales,
  movement: true,
  current: 3,
  ...edit,
});

describe("ROP results export", () => {
  it("includes unmatched OSF SKUs in the main sheet with blank warehouse values", () => {
    const rows = calculate([input("Matched", [1, 2, 3])], defaults);
    const book = buildRopWorkbook(reviewRows(rows, months), rows, months, {}, [
      { sku: "Catalog_1", name: "Catalog item", brand: "Brand", base: "Catalog" },
    ]);
    const review = utils.sheet_to_json<unknown[]>(book.Sheets["ROP review"], { header: 1, defval: null });
    expect(review[3].slice(0, 4)).toEqual(["Catalog_1", "Catalog item", "Brand", "Catalog"]);
    expect(review[3][4]).toMatch(/No active ERP item/);
    expect(review[3].slice(5).every((v) => v === null)).toBe(true);
    expect(utils.sheet_to_json(book.Sheets["Calculated ROPs"], {header: 1}).flat()).not.toContain("Catalog_1");
  });
  it("writes one row per SKU with separate columns for warehouses from each ERP", () => {
    const rows = calculate(
      [
        input("A-zero", [0, 0, 0]),
        input("B-positive", [2, 3, 5], { allowed: "" }),
        input("B-positive", [0, 0, 0], { instance: "ERP2", warehouseId: "shop2" }),
        input("C-missing", [2, 3, 5], { priority: "" }),
        input("D-excluded", [2, 3, 5]),
        input("E-pending", [2, 3, 5]),
      ],
      defaults,
    );
    const ready = calculatedRops(
      rows.filter((r) => r.sku !== "D-excluded"),
      (r) => r.sku === "E-pending",
    );
    expect(ready.map((r) => [r.sku, r.final])).toEqual([
      ["B-positive", 12],
      ["A-zero", 0],
      ["B-positive", 0],
    ]);
    const all = reviewRows(rows, months).map((row, i) => ({
      ...row,
      "ERP instance": rows[i].instance ?? "ERP1",
      Status: row.SKU === "E-pending" ? "Pending" : "Reviewed",
    }));
    const book = buildRopWorkbook(all, ready, months, {
      Name: "Batch 1",
    });
    const saved = read(write(book, { type: "buffer", bookType: "xlsx" }), {
      type: "buffer",
      cellStyles: true,
    });
    const review = utils.sheet_to_json<unknown[]>(saved.Sheets["ROP review"], { header: 1, defval: null });
    expect(review.slice(2).map((r) => r[0]).sort()).toEqual([
      "A-zero", "B-positive", "C-missing", "D-excluded", "E-pending",
    ]);
    expect(review[0].slice(4, 8)).toEqual(["ERP1 · Shop", null, "ERP2 · Shop", null]);
    expect(review[1].slice(4, 6)).toEqual(["Max Sale ROP (before rounding)", "Generated ROP"]);
    expect(review.find((r) => r[0] === "B-positive")?.slice(4, 8)).toEqual([10, 12, 0, 0]);
    const status = review[0].indexOf("Status");
    expect(review.find((r) => r[0] === "E-pending")?.slice(status, status + 2)).toEqual(["Pending", null]);
    const readySheet = saved.Sheets["Calculated ROPs"];
    const readyRows = utils.sheet_to_json<unknown[]>(readySheet, { header: 1, defval: null });
    for (const [sheet, firstRopColumn] of [[saved.Sheets["ROP review"], 4], [readySheet, 2]] as const) {
      const fill = (r: number, c: number) => sheet[utils.encode_cell({ r, c })]?.s?.fgColor?.rgb;
      expect(fill(0, 0)).toBe("D6DCE4");
      expect(fill(1, 0)).toBe("5B6B7A");
      expect(fill(0, firstRopColumn)).toBe("C6E0B4");
      expect(fill(1, firstRopColumn)).toBe("C65911");
      expect(fill(1, firstRopColumn + 1)).toBe("548235");
      const month = (sheet === readySheet ? readyRows : review)[0].indexOf("2026-11");
      expect(fill(0, month)).toBe("FFE699");
      expect(fill(1, month)).toBe("BF8F00");
    }
    expect(saved.Sheets.Batch.A1.s.fgColor.rgb).toBe("5B6B7A");
    for (const sheet of [review, readyRows]) {
      const cells = sheet.flat();
      expect(cells).not.toContain("Warehouse ID");
      expect(cells).not.toContain("shop");
      expect(cells).not.toContain("shop2");
    }
    expect(readyRows.slice(2).map((r) => r.slice(0, 6))).toEqual([
      ["B-positive", "B-positive", 10, 12, 0, 0],
      ["A-zero", "A-zero", 0, 0, null, null],
    ]);
    expect(readyRows[2].slice(readyRows[0].indexOf("2026-11"))).toEqual([5, 0]);
    expect(readySheet["!autofilter"]?.ref).toMatch(/^A2:/);
    expect(utils.sheet_to_json(saved.Sheets.Batch)).toEqual([
      { Name: "Batch 1" },
    ]);
  });
});
