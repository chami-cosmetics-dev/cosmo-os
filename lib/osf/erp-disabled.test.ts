import { describe, expect, it } from "vitest";

import {
  filterCatalogExcludingErpDisabled,
  isErpDisabledForOsf,
  lookupErpDisabled,
} from "@/lib/osf/erp-disabled";

describe("isErpDisabledForOsf", () => {
  it("hides when every ERP that has the Item is disabled", () => {
    expect(
      isErpDisabledForOsf({ erp1Disabled: true, erp2Disabled: true }),
    ).toBe(true);
    expect(
      isErpDisabledForOsf({ erp1Disabled: true, erp2Disabled: null }),
    ).toBe(true);
    expect(
      isErpDisabledForOsf({ erp1Disabled: null, erp2Disabled: true }),
    ).toBe(true);
  });

  it("keeps when any ERP still has the Item enabled", () => {
    expect(
      isErpDisabledForOsf({ erp1Disabled: true, erp2Disabled: false }),
    ).toBe(false);
    expect(
      isErpDisabledForOsf({ erp1Disabled: false, erp2Disabled: true }),
    ).toBe(false);
    expect(
      isErpDisabledForOsf({ erp1Disabled: false, erp2Disabled: null }),
    ).toBe(false);
  });

  it("keeps Shopify-only SKUs with no ERP Item hit", () => {
    expect(
      isErpDisabledForOsf({ erp1Disabled: null, erp2Disabled: null }),
    ).toBe(false);
  });
});

describe("filterCatalogExcludingErpDisabled", () => {
  it("drops fully disabled SKUs and keeps live / unknown ones", () => {
    const erp1 = new Map<string, boolean>([
      ["OFF1", true],
      ["SPLIT", true],
      ["LIVE", false],
    ]);
    const erp2 = new Map<string, boolean>([
      ["OFF1", true],
      ["SPLIT", false],
    ]);
    const rows = [
      { sku: "OFF1" },
      { sku: "SPLIT" },
      { sku: "LIVE" },
      { sku: "SHOPIFY-ONLY" },
    ];
    expect(filterCatalogExcludingErpDisabled(rows, erp1, erp2).map((r) => r.sku)).toEqual([
      "SPLIT",
      "LIVE",
      "SHOPIFY-ONLY",
    ]);
  });
});

describe("lookupErpDisabled", () => {
  it("normalizes SKU case and returns null when missing", () => {
    const bySku = new Map<string, boolean>([["ABC01_1", true]]);
    expect(lookupErpDisabled(bySku, "abc01_1")).toBe(true);
    expect(lookupErpDisabled(bySku, "MISSING")).toBeNull();
  });
});
