import { describe, expect, it } from "vitest";

import { buildShopStockTabColumns } from "@/lib/shop-stock-status/config";
import { SEEDED_SHOP_STOCK_LOCATIONS } from "@/lib/shop-stock-status/locations.fixture";
import {
  describeUnmapped,
  findShopStockUnmapped,
  locationInputOf,
  locationInputWithItem,
  locationKeyFromName,
  matchesExclusion,
  readExclusionPattern,
  readLocationInput,
  SHOP_STOCK_WAREHOUSE_ROLE_LABELS,
  SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS,
  validateLocationInput,
  type ShopStockLocationInput,
  type ShopStockLocationRecord,
} from "@/lib/shop-stock-status/location-rules";

const SEEDED: ShopStockLocationRecord[] = SEEDED_SHOP_STOCK_LOCATIONS.map((l, i) => ({
  ...l,
  id: `id_${l.key}`,
  active: true,
  sortOrder: i + 1,
}));
const byKey = (key: string) => SEEDED.find((l) => l.key === key)!;
const input = (patch: Partial<ShopStockLocationInput>): ShopStockLocationInput => ({
  name: "New shop",
  type: "shop",
  warehouses: [{ warehouse: "Shop Warehouse - NEW", role: "own" }],
  ropColumnKeys: ["new_shop"],
  ...patch,
});

describe("seeded locations", () => {
  it("no warehouse is on two locations, so nothing is counted twice today", () => {
    const all = SEEDED.flatMap((l) => l.warehouses.map((w) => w.warehouse.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
  });
  it("every seeded location passes the rules against the others", () => {
    for (const l of SEEDED) {
      expect(validateLocationInput(locationInputOf(l), SEEDED.filter((o) => o.id !== l.id)), l.name).toEqual([]);
    }
  });
});

describe("validateLocationInput", () => {
  it("accepts a new shop", () => {
    expect(validateLocationInput(input({}), SEEDED)).toEqual([]);
  });

  it("name is required and unique (any case)", () => {
    expect(validateLocationInput(input({ name: "" }), SEEDED)).toContain("Name is required.");
    expect(validateLocationInput(input({ name: "ogf" }), SEEDED)).toContain('Another location is already called "OGF".');
  });

  it("a warehouse can be Own on one location only, naming the other location", () => {
    expect(
      validateLocationInput(input({ warehouses: [{ warehouse: "shop warehouse - lwk", role: "own" }] }), SEEDED),
    ).toContain('"shop warehouse - lwk" is already set to "This card" on OGF.');
  });

  it("an online-only warehouse may also sit on another location", () => {
    const errors = validateLocationInput(
      input({
        warehouses: [
          { warehouse: "Shop Warehouse - NEW", role: "own" },
          { warehouse: "Main Warehouse - Chami", role: "online_only" }, // Own on the Chami card
        ],
      }),
      SEEDED,
    );
    expect(errors).toEqual([]);
  });

  it("a ROP column can be used by one location only", () => {
    expect(validateLocationInput(input({ ropColumnKeys: ["LWK"] }), SEEDED)).toContain(
      'ROP column "LWK" is already used by OGF.',
    );
  });

  it("needs an Own warehouse; Online locations have no Online-only warehouses", () => {
    expect(validateLocationInput(input({ warehouses: [] }), SEEDED)).toContain('Add at least one warehouse set to "This card".');
    expect(
      validateLocationInput(
        input({
          type: "online",
          warehouses: [
            { warehouse: "Main Warehouse - NEW", role: "own" },
            { warehouse: "Main Warehouse - X", role: "online_only" },
          ],
        }),
        SEEDED,
      ),
    ).toContain('"Online column" warehouses belong to Shop locations. Set them to "This card" or remove them.');
  });

  it("ROP columns that are not active OSF ROP columns are named", () => {
    expect(validateLocationInput(input({}), SEEDED, ["new_shop"])).toContain(
      'ROP column "new_shop" is not an active OSF ROP column (Settings → OSF columns).',
    );
  });

  it("editing a location does not clash with itself", () => {
    const ogf = byKey("ogf");
    expect(validateLocationInput(locationInputOf(ogf), SEEDED.filter((l) => l.id !== ogf.id))).toEqual([]);
  });
});

describe("role names on screen", () => {
  it("'This card' / 'Online column' label the stored own / online_only, which do not change", () => {
    expect(SHOP_STOCK_WAREHOUSE_ROLE_LABELS).toEqual({ own: "This card", online_only: "Online column" });
    expect(SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS).toEqual({
      own: "This card: the warehouse's stock counts on this location's card",
      online_only: "Online column: the warehouse's stock counts only in the combined Online column of the SHOPS table",
    });
    // The form still sends / reads the stored values.
    expect(
      readLocationInput({ name: "A", type: "shop", warehouses: [{ warehouse: "W", role: "online_only" }, { warehouse: "X", role: "own" }], ropColumnKeys: [] }),
    ).toEqual({
      input: { name: "A", type: "shop", warehouses: [{ warehouse: "W", role: "online_only" }, { warehouse: "X", role: "own" }], ropColumnKeys: [] },
    });
  });
});

describe("readLocationInput", () => {
  it("trims, de-duplicates ROP columns and rejects a warehouse listed twice", () => {
    expect(
      readLocationInput({ name: " A ", type: "shop", warehouses: [{ warehouse: " W ", role: "own" }], ropColumnKeys: ["r", "r", " "] }),
    ).toEqual({ input: { name: "A", type: "shop", warehouses: [{ warehouse: "W", role: "own" }], ropColumnKeys: ["r"] } });
    expect(
      readLocationInput({ name: "A", type: "shop", warehouses: [{ warehouse: "W", role: "own" }, { warehouse: "w", role: "own" }], ropColumnKeys: [] }),
    ).toEqual({ error: '"w" is listed twice.' });
    expect(readLocationInput({ name: "A", type: "x", warehouses: [], ropColumnKeys: [] })).toEqual({
      error: "Type must be Shop or Online.",
    });
  });
});

describe("keys and exclusions", () => {
  it("new keys are unique and never the combined Online column's key", () => {
    expect(locationKeyFromName("Kandy City", ["ogf"])).toBe("kandy_city");
    expect(locationKeyFromName("OGF", ["ogf"])).toBe("ogf_2");
    expect(locationKeyFromName("Online", [])).toBe("online_2");
  });
  it("exact names and prefix rules, any case", () => {
    expect(matchesExclusion("Stores - LWK", ["Stores - *"])).toBe(true);
    expect(matchesExclusion("goods in transit - cosmo", ["Goods In Transit - *"])).toBe(true);
    expect(matchesExclusion("Shop Warehouse - LWK", ["Stores - *", "Shop Warehouse - X"])).toBe(false);
    expect(matchesExclusion("Shop Warehouse - X", ["shop warehouse - x"])).toBe(true);
    expect(readExclusionPattern(" Stores - * ")).toBe("Stores - *");
    expect(readExclusionPattern("*")).toBeNull();
    expect(readExclusionPattern("St*res")).toBeNull();
  });
});

describe("combined Online column counts a warehouse once", () => {
  it("a shop's online-only warehouse that is also an online company's own warehouse", () => {
    const withOverlap = SEEDED_SHOP_STOCK_LOCATIONS.map((l) =>
      l.key === "galle"
        ? { ...l, warehouses: [...l.warehouses, { erpnextInstanceId: null, warehouse: "Main Warehouse - Chami", role: "online_only" as const }] }
        : l,
    );
    const combined = buildShopStockTabColumns(withOverlap).shops.at(-1)!;
    expect(combined.warehouses.filter((w) => w === "Main Warehouse - Chami")).toHaveLength(1);
    expect(combined.warehouses).toHaveLength(13);
  });
});

describe("findShopStockUnmapped (the warning)", () => {
  const base = {
    stockByWarehouse: new Map([
      ["OGF Shop Warehouse - Cosmo", 500],
      ["Shop Warehouse - XYZ", 1240],
      ["Stores - LWK", 900],
      ["Shop Warehouse - EMPTY", 0],
    ]),
    ropByColumn: new Map([
      ["lwk", 100],
      ["xyz_shop", 310],
      ["zero_col", 0],
    ]),
    ropColumnLabels: new Map([["xyz_shop", "XYZ Shop"]]),
    locations: SEEDED,
    exclusions: ["Stores - *"],
    erpWarehouses: [
      ...SEEDED.flatMap((l) => l.warehouses.map((w) => w.warehouse)).filter((w) => w !== "Main Warehouse - DTD"),
      "Shop Warehouse - XYZ",
    ],
  };

  it("finds the three cases and leaves out mapped, excluded, empty and zero-ROP ones", () => {
    const u = findShopStockUnmapped(base);
    expect(u.warehouses).toEqual([{ warehouse: "Shop Warehouse - XYZ", stock: 1240 }]);
    expect(u.ropColumns).toEqual([{ key: "xyz_shop", label: "XYZ Shop", rop: 310 }]);
    expect(u.missing).toEqual([{ warehouse: "Main Warehouse - DTD", location: "Negombo" }]);
    expect(describeUnmapped(u)).toEqual([
      "Shop Warehouse - XYZ (1,240 in stock)",
      "ROP column xyz_shop – XYZ Shop (310 ROP)",
      "Main Warehouse - DTD on Negombo (no longer in ERP)",
    ]);
  });

  it("switched-off locations still count as mapped, and are not checked against ERP", () => {
    const off = SEEDED.map((l) => (l.key === "negombo" ? { ...l, active: false } : l));
    const u = findShopStockUnmapped({ ...base, locations: off });
    expect(u.missing).toEqual([]);
    expect(u.warehouses.map((w) => w.warehouse)).not.toContain("Main Warehouse - DTD");
  });

  it("removing a warehouse from a location makes it appear; no ERP list = no 'missing' check", () => {
    const withoutOgfShop = SEEDED.map((l) =>
      l.key === "ogf" ? { ...l, warehouses: l.warehouses.filter((w) => w.warehouse !== "OGF Shop Warehouse - Cosmo") } : l,
    );
    const u = findShopStockUnmapped({ ...base, locations: withoutOgfShop, erpWarehouses: null });
    expect(u.warehouses.map((w) => w.warehouse)).toEqual(["Shop Warehouse - XYZ", "OGF Shop Warehouse - Cosmo"]);
    expect(u.erpWarehousesChecked).toBe(false);
    expect(u.missing).toEqual([]);
  });
});

describe("Add to a location (form pre-fill)", () => {
  it("new location with the warehouse (Own) or the ROP column", () => {
    expect(locationInputWithItem({ kind: "warehouse", warehouse: "Shop Warehouse - XYZ" })).toEqual({
      name: "",
      type: "shop",
      warehouses: [{ warehouse: "Shop Warehouse - XYZ", role: "own" }],
      ropColumnKeys: [],
    });
    expect(locationInputWithItem({ kind: "rop", key: "xyz_shop" }).ropColumnKeys).toEqual(["xyz_shop"]);
  });
  it("an existing location keeps everything and gains the item", () => {
    const ogf = byKey("ogf");
    const filled = locationInputWithItem({ kind: "warehouse", warehouse: "Shop Warehouse - XYZ" }, ogf);
    expect(filled.name).toBe("OGF");
    expect(filled.warehouses.map((w) => w.warehouse)).toEqual([
      "OGF Shop Warehouse - Cosmo",
      "Shop Warehouse - LWK",
      "Main Warehouse - LWK",
      "Shop Warehouse - XYZ",
    ]);
    expect(filled.ropColumnKeys).toEqual(["cosmo_shop_ogf", "lwk"]);
  });
});
