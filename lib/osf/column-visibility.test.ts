import { describe, expect, it } from "vitest";

import {
  allCatalogKeySet,
  buildOsfAccessCatalog,
  expandLegacyColumnGroups,
  normalizeOsfColumnKeys,
  resolveEffectiveOsfColumnKeysFromMarks,
  stockAccessKey,
} from "@/lib/osf/column-access-catalog";
import type { OsfResolvedColumn } from "@/lib/osf/column-config";
import { hasFullOsfColumnAccess } from "@/lib/osf/column-visibility";

function ctx(perms: string[]) {
  return {
    user: { id: "u1", companyId: "c1", email: "a@b.com", name: "Test" },
    permissionKeys: perms,
    roleNames: [] as string[],
    sessionUser: {},
  } as Parameters<typeof hasFullOsfColumnAccess>[0];
}

const sampleColumns: OsfResolvedColumn[] = [
  {
    id: "1",
    key: "lmj",
    label: "LMJ",
    companyLocationId: null,
    companyLocationName: null,
    erpnextInstanceId: null,
    directWarehouses: [],
    includeInStock: true,
    includeInRop: true,
    allocationPriority: 2,
    sortOrder: 1,
    active: true,
    warehouses: ["LMJ"],
  },
];

describe("hasFullOsfColumnAccess", () => {
  it("true for manage or permission", () => {
    expect(hasFullOsfColumnAccess(ctx(["purchasing.osf.manage"]))).toBe(true);
    expect(hasFullOsfColumnAccess(ctx(["purchasing.osf.permission"]))).toBe(true);
  });

  it("false for read-only", () => {
    expect(hasFullOsfColumnAccess(ctx(["purchasing.osf.read"]))).toBe(false);
  });
});

describe("buildOsfAccessCatalog", () => {
  it("includes stock/rop/order keys and static headers", () => {
    const catalog = buildOsfAccessCatalog(sampleColumns);
    const ids = new Set(catalog.map((c) => c.id));
    expect(ids.has(stockAccessKey("lmj"))).toBe(true);
    expect(ids.has("rop:lmj")).toBe(true);
    expect(ids.has("order:lmj")).toBe(true);
    expect(ids.has("Cosmetics MRP")).toBe(true);
    expect(ids.has("Sales Units")).toBe(true);
    expect(ids.has("Purchases")).toBe(true);
    expect(ids.has("Best Purchase Value")).toBe(true);
    expect(ids.has("Best Supplier")).toBe(true);
    expect(ids.has("Supplier 1")).toBe(true);
    expect(ids.has("Supplier 1 Price")).toBe(true);
    expect(ids.has("Supplier 2")).toBe(true);
    expect(ids.has("Supplier 2 Price")).toBe(true);
    expect(ids.has("Max sale")).toBe(true);
    expect(ids.has("AVE")).toBe(true);
    expect(ids.has("% of ROP")).toBe(true);
    expect(ids.has("Stock Ratio")).toBe(true);
  });

  it("vat catalog omits other-location keys but keeps static columns", () => {
    const mixed: OsfResolvedColumn[] = [
      ...sampleColumns,
      {
        id: "ck",
        key: "cosmetics_lk",
        label: "Cosmetics.lk",
        companyLocationId: "loc_ck",
        companyLocationName: "Cosmetics.lk",
        erpnextInstanceId: null,
        directWarehouses: [],
        includeInStock: true,
        includeInRop: true,
        allocationPriority: 2,
        sortOrder: 0,
        active: true,
        warehouses: ["Stores - Cosmetics.lk"],
      },
      {
        id: "gcc",
        key: "cosmo_shop_gcc",
        label: "GCC Shop",
        companyLocationId: null,
        companyLocationName: null,
        erpnextInstanceId: null,
        directWarehouses: ["GCC Shop Warehouse - Cosmo"],
        includeInStock: true,
        includeInRop: true,
        allocationPriority: 2,
        sortOrder: 2,
        active: true,
        warehouses: ["GCC Shop Warehouse - Cosmo"],
      },
    ];
    const vatCatalog = buildOsfAccessCatalog(mixed, "vat");
    const ids = new Set(vatCatalog.map((c) => c.id));
    expect(ids.has(stockAccessKey("lmj"))).toBe(false);
    expect(ids.has("rop:lmj")).toBe(false);
    expect(ids.has(stockAccessKey("cosmetics_lk"))).toBe(true);
    expect(ids.has(stockAccessKey("cosmo_shop_gcc"))).toBe(true);
    expect(ids.has("Cosmetics MRP")).toBe(true);
  });
});

describe("resolveEffectiveOsfColumnKeysFromMarks", () => {
  const catalogIds = allCatalogKeySet(buildOsfAccessCatalog(sampleColumns));

  it("full access returns all", () => {
    expect(resolveEffectiveOsfColumnKeysFromMarks([], true, catalogIds)).toBe("all");
  });

  it("unmarked restricted user gets empty set", () => {
    const keys = resolveEffectiveOsfColumnKeysFromMarks([], false, catalogIds);
    expect(keys).toEqual(new Set());
  });

  it("marked keys are kept; unknown ignored", () => {
    const keys = resolveEffectiveOsfColumnKeysFromMarks(
      ["Cosmetics MRP", "bogus", "rop:lmj"],
      false,
      catalogIds,
    ) as Set<string>;
    expect(keys.has("Cosmetics MRP")).toBe(true);
    expect(keys.has("rop:lmj")).toBe(true);
    expect(keys.has("bogus")).toBe(false);
  });

  it("Main marks do not appear in empty vat catalog intersection", () => {
    const vatIds = allCatalogKeySet(buildOsfAccessCatalog(sampleColumns, "vat"));
    const mainMarks = ["Cosmetics MRP", stockAccessKey("lmj")];
    const keys = resolveEffectiveOsfColumnKeysFromMarks(mainMarks, false, vatIds) as Set<string>;
    expect(keys.has("Cosmetics MRP")).toBe(true);
    expect(keys.has(stockAccessKey("lmj"))).toBe(false);
  });
});

describe("expandLegacyColumnGroups / normalize", () => {
  it("maps legacy groups to static keys", () => {
    expect(expandLegacyColumnGroups(["margins", "pricing"])).toEqual([
      "Cosmetics Margin %",
      "OGF Margin %",
      "Cosmetics MRP",
      "Discounted Price",
      "OGF Price",
    ]);
  });

  it("normalizeOsfColumnKeys dedupes against catalog", () => {
    const ids = allCatalogKeySet(buildOsfAccessCatalog(sampleColumns));
    expect(normalizeOsfColumnKeys(["Cosmetics MRP", "Cosmetics MRP", "nope"], ids)).toEqual([
      "Cosmetics MRP",
    ]);
  });
});
