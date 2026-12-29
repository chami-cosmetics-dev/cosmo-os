import { describe, expect, it } from "vitest";
import { calculate, defaults, onlineAllocationFor, rowKey, type InputRow } from "./calculate";
import { reviewRows } from "./snapshot";
const row = (
  sales: (number | null)[],
  edit: Partial<InputRow> = {},
): InputRow => ({
  sku: "SKU",
  name: "",
  base: "",
  brand: "",
  warehouse: "A",
  warehouseId: "A",
  type: "Shop",
  priority: "Top",
  allowed: "Yes",
  movement: null,
  current: 21,
  sales,
  ...edit,
});
describe("ROP preview", () => {
  it("explains the SKU-wide excess on each warehouse row and in the export", () => {
    const rows = calculate([row([9, 0, 0]), row([0, 9, 0], { warehouseId: "B" })], defaults);
    for (const result of rows) {
      expect(result.final).toBe(18);
      expect(result.reviewReasons[0]).toContain("proposed ROP totals 36 across warehouses");
      expect(result.reviewReasons[0]).toContain("9 × 2 gives 18");
      expect(result.reviewReasons[0]).toContain("18 units (100%)");
      expect(result.reviewReasons[0]).toContain("at least 6 units and more than 25%");
    }
    expect(reviewRows(rows, ["Sep", "Oct", "Nov"])[0]["Review reasons"]).toBe(rows[0].reviewReasons[0]);
  });

  it("exports the reason when a manual adjustment alone needs confirmation", () => {
    const input = row([5, 0, 0]);
    const key = rowKey(input);
    const results = calculate([input], defaults, { [key]: 9 });
    expect(results[0].issues).toEqual([]);
    expect(reviewRows(results, ["Sep", "Oct", "Nov"], { [key]: true })[0]["Review reasons"])
      .toContain("Generated ROP: 12. Proposed ROP: 9.");
  });
  it("uses peak net sales, including genuine zero, while blocking missing months", () => {
    expect(calculate([row([12, 17, 14])], defaults)[0].generated).toBe(36);
    expect(calculate([row([0, 0, 0])], defaults)[0].generated).toBe(0);
    expect(calculate([row([0, null, 0])], defaults)[0].generated).toBeNull();
  });
  it("rounds 4 up to 6 and preserves exact multiples", () => {
    expect(calculate([row([2, 0, 0])], defaults)[0]).toMatchObject({ unrounded: 4, generated: 6 });
    expect(calculate([row([3, 0, 0])], defaults)[0].generated).toBe(6);
    expect(calculate([row([2, 0, 0])], { ...defaults, multiple: 5 })[0].generated).toBe(5);
  });
  it("allocates online ROP only across sites where the SKU exists", () => {
    const online = { type: "Online" as const };
    const inputs = [
      row([3, 0, 0], {
        ...online,
        instanceId: "erp1",
        warehouseId: "A",
        sku: "ERP1-only",
      }),
      row([0, 9, 0], {
        ...online,
        instanceId: "erp2",
        warehouseId: "B",
        sku: "ERP2-only",
      }),
      row([3, 0, 0], {
        ...online,
        instanceId: "erp1",
        warehouseId: "A",
        sku: "Shared",
      }),
      row([0, 3, 0], {
        ...online,
        instanceId: "erp2",
        warehouseId: "B",
        sku: "Shared",
      }),
    ];
    const result = calculate(inputs, defaults, {}, {}, onlineAllocationFor(inputs, { A: 50, B: 50 }));
    expect(result.map((r) => [r.sku, r.warehouseId, r.generated])).toEqual([
      ["ERP1-only", "A", 6],
      ["ERP2-only", "B", 18],
      ["Shared", "A", 3],
      ["Shared", "B", 3],
    ]);
  });
  it("splits the pooled online peak by the configured shares before rounding up", () => {
    const a = row([3, 0, 0], { type: "Online", warehouseId: "A" });
    const b = row([0, 0, 5], { type: "Online", warehouseId: "B" });
    const result = calculate([a, b], defaults, { [rowKey(b)]: 12 }, {}, onlineAllocationFor([a,b], { A: 10, B: 90 }));
    expect(result.map((r) => [r.unrounded, r.generated, r.final])).toEqual([
      [1, 3, 3],
      [9, 9, 12],
    ]);
  });
  it("combines monthly demand before allocating whole blocks", () => {
    const rows = [
      [25, 10, 15],
      [10, 30, 20],
      [5, 8, 12],
    ].map((v, i) => row(v, { type: "Online", warehouseId: String(i) }));
    const legacyRows = rows.map((r, i) => ({
      ...r,
      group: ["Pevi", "KAD", ""][i],
    }));
    const allocation = onlineAllocationFor(rows, { "0": 30, "1": 10, "2": 60 });
    expect(calculate(legacyRows, defaults, {}, {}, allocation).map((r) => r.generated)).toEqual([
      30, 12, 60,
    ]);
    rows[2].sales[1] = null;
    expect(calculate(rows, defaults).every((r) => r.generated === null)).toBe(
      true,
    );
  });
  it.each([
    [0, 0, 0, 0, 0],
    [1, 3, 0, 3, 0],
    [12, 9.3, 14.7, 12, 15],
    [15, 9, 21, 9, 21],
  ])("reserves three units for Cosmetics on small positive pools (peak %i)", (peak, rawA, rawB, roundedA, roundedB) => {
    const rows = [
      row([0, 0, 0], { type: "Online", warehouse: "Main Warehouse - Cosmo" }),
      row([peak, 0, 0], { type: "Online", warehouseId: "B" }),
    ];
    const result = calculate(rows, defaults, {}, {}, onlineAllocationFor(rows, { A: 30, B: 70 }));
    expect(result.map((r) => [r.unrounded, r.generated])).toEqual([[rawA, roundedA], [rawB, roundedB]]);
  });
  it("holds online proposals for invalid percentages or a SKU with no eligible share", () => {
    const a = row([4, 0, 0], { type: "Online", instanceId: "erp1" });
    const b = row([0, 0, 0], { type: "Online", warehouseId: "B", instanceId: "erp2", sku: "Other" });
    for (const percentages of [{ A: 30, B: 10 }, { A: -5, B: 105 }, { A: 0, B: 100 }]) {
      const result = calculate([a,b], defaults, {}, {}, onlineAllocationFor([a,b], percentages));
      expect(result.find((r) => r.sku === a.sku)).toMatchObject({ generated: null, issues: [expect.stringContaining("allocation")] });
    }
  });
  it("flags shop movement independently of net units and never silently clears Newly Added ROPs", () => {
    const r = calculate(
      [row([12, 0, 0], { priority: "Newly Added", movement: true })],
      defaults,
    )[0];
    expect(r.generated).toBeNull();
    expect(r.issues).toEqual(
      expect.arrayContaining([
        "Shop sales conflict",
        "Newly Added sales threshold",
        "Review existing shop ROP",
      ]),
    );
    expect(
      calculate(
        [row([0, 0, 0], { priority: "Discontinue", current: null })],
        defaults,
      )[0].generated,
    ).toBeNull();
  });
  it.each(["Yes", "No", ""] as const)("calculates shop sales independently of availability %j", (allowed) => {
    const input = row([3, 3, 10], { allowed, movement: true });
    const [result] = calculate([input], defaults, { [rowKey(input)]: 18 });
    expect(result).toMatchObject({ unrounded: 20, generated: 21, final: 18, issues: [] });
  });
  it("flags related variants and transfers demand only on explicit selection", () => {
    const data = [
      row([68, 18, 7], { sku: "OGX01_1", base: "OGX01" }),
      row([0, 72, 54], { sku: "OGX01_2", base: "OGX01" }),
    ];
    expect(calculate(data, defaults)[0].issues).toEqual(
      expect.arrayContaining([
        "Possible replacement: OGX01_2",
        "Excessive base SKU ROP",
      ]),
    );
    const result = calculate(data, defaults, {}, { OGX01_1: "OGX01_2" });
    expect(result.find((r) => r.sku === "OGX01_2")).toMatchObject({
      generated: 180,
      effective: [68, 90, 61],
      sales: [0, 72, 54],
    });
    expect(result.find((r) => r.sku === "OGX01_1")?.generated).toBe(0);
    expect(data[0].priority).toBe("Top");
  });
  it("exports the original and effective sales, including genuine zero and unknown units", () => {
    const result = calculate([row([0, null, 3])], defaults);
    expect(reviewRows(result, ["Sept", "Oct", "Nov"])[0]).toMatchObject({
      Sept: 0,
      Oct: null,
      "Effective Oct": null,
      "Current ERP ROP": 21,
    });
  });
  it("blocks all allocations when an online warehouse lacks a valid ERP item", () => {
    const online = { type: "Online" as const };
    const result = calculate(
      [
        row([2, 2, 4], online),
        row([4, 4, 2], {
          ...online,
          warehouseId: "B",
          sourceIssue: "Missing ERP item",
        }),
      ],
      defaults,
    );
    expect(result.every((r) => r.final === null)).toBe(true);
  });
  it("keeps newly added and discontinued settings in the batch", () => {
    expect(
      calculate([row([2, 3, 5], { priority: "Newly Added" })], {
        ...defaults,
        includeNew: true,
      })[0].generated,
    ).toBe(12);
    expect(
      calculate([row([2, 3, 5], { priority: "Discontinue" })], {
        ...defaults,
        resetDiscontinued: false,
      })[0].generated,
    ).toBeNull();
  });
});
