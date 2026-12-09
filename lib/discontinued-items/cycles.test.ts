import { describe, expect, it } from "vitest";

import { timesDisabledBySku, timesDisabledOf } from "@/lib/discontinued-items/cycles";

describe("timesDisabledBySku", () => {
  const d = new Date("2026-12-01T00:00:00Z");

  it("counts the cycles of a SKU in which at least one ERP was disabled", () => {
    const counts = timesDisabledBySku([
      { sku: "ABC_1", erp1DisabledDate: d, erp2DisabledDate: null }, // cycle 1: ERP 1
      { sku: "ABC_1", erp1DisabledDate: d, erp2DisabledDate: d }, // cycle 2: both = still 1
      { sku: "ABC_1", erp1DisabledDate: null, erp2DisabledDate: null }, // cycle 3: not yet
      { sku: "XYZ_2", erp1DisabledDate: null, erp2DisabledDate: null },
    ]);
    expect(timesDisabledOf(counts, "ABC_1")).toBe(2);
    expect(timesDisabledOf(counts, "XYZ_2")).toBe(0);
    expect(timesDisabledOf(counts, "NOPE")).toBe(0);
  });

  it("matches SKUs case- and space-insensitively", () => {
    const counts = timesDisabledBySku([{ sku: " abc_1 ", erp1DisabledDate: null, erp2DisabledDate: d }]);
    expect(timesDisabledOf(counts, "ABC_1")).toBe(1);
  });
});
