/**
 * Shop Stock Status → Locations: the checks for adding / editing a location, the exclusion
 * rules and the "not on any card" warning. Client-safe: the form and the API use the same code.
 */

import {
  SHOP_STOCK_COMBINED_ONLINE_KEY,
  type ShopStockLocation,
  type ShopStockLocationType,
  type ShopStockWarehouseRole,
} from "@/lib/shop-stock-status/config";

export const SHOP_STOCK_LOCATIONS_NOTE =
  "Changes update the dashboard, the tables and the weekly mail straight away.";

export const SHOP_STOCK_LOCATION_TYPE_LABELS: Record<ShopStockLocationType, string> = {
  shop: "Shop",
  online: "Online",
};

/** Screen names of the stored roles (`own` / `online_only` stay as they are in the database). */
export const SHOP_STOCK_WAREHOUSE_ROLE_LABELS: Record<ShopStockWarehouseRole, string> = {
  own: "This card",
  online_only: "Online column",
};

export const SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS: Record<ShopStockWarehouseRole, string> = {
  own: "This card: the warehouse's stock counts on this location's card",
  online_only: "Online column: the warehouse's stock counts only in the combined Online column of the SHOPS table",
};

const ROLE = SHOP_STOCK_WAREHOUSE_ROLE_LABELS;

const NAME_MAX = 60;

/** A location as the Locations screen lists it (switched-off ones too). */
export type ShopStockLocationRecord = ShopStockLocation & {
  id: string;
  active: boolean;
  sortOrder: number;
};

/** What the add / edit form sends. The ERP instance is filled in by the server. */
export type ShopStockLocationInput = {
  name: string;
  type: ShopStockLocationType;
  warehouses: Array<{ warehouse: string; role: ShopStockWarehouseRole }>;
  ropColumnKeys: string[];
};

const norm = (value: string) => value.trim().toLowerCase();

/** The request body as a location input (trimmed, de-duplicated), or an error. */
export function readLocationInput(raw: unknown): { input: ShopStockLocationInput } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Invalid location" };
  const r = raw as Record<string, unknown>;
  const type = r.type === "shop" || r.type === "online" ? r.type : null;
  if (!type) return { error: "Type must be Shop or Online." };
  if (!Array.isArray(r.warehouses) || !Array.isArray(r.ropColumnKeys)) return { error: "Invalid location" };

  const warehouses: ShopStockLocationInput["warehouses"] = [];
  const seen = new Set<string>();
  for (const w of r.warehouses) {
    const row = (w ?? {}) as Record<string, unknown>;
    const warehouse = typeof row.warehouse === "string" ? row.warehouse.trim() : "";
    const role = row.role === "online_only" ? "online_only" : row.role === "own" ? "own" : null;
    if (!warehouse || !role) return { error: "Each warehouse needs a name and a role." };
    if (seen.has(norm(warehouse))) return { error: `"${warehouse}" is listed twice.` };
    seen.add(norm(warehouse));
    warehouses.push({ warehouse, role });
  }
  const ropColumnKeys = [
    ...new Set(r.ropColumnKeys.filter((k): k is string => typeof k === "string").map((k) => k.trim()).filter(Boolean)),
  ];
  return {
    input: { name: typeof r.name === "string" ? r.name.trim() : "", type, warehouses, ropColumnKeys },
  };
}

/**
 * Every problem with saving `input` (empty = fine). `others` = every other location of the
 * company, switched off ones too (so switching one back on can never clash).
 * `unknownRopColumnKeys` = ROP columns added here that are not active OSF ROP columns.
 */
export function validateLocationInput(
  input: ShopStockLocationInput,
  others: ShopStockLocationRecord[],
  unknownRopColumnKeys: string[] = [],
): string[] {
  const errors: string[] = [];
  if (!input.name) errors.push("Name is required.");
  else if (input.name.length > NAME_MAX) errors.push(`Name must be at most ${NAME_MAX} characters.`);
  else {
    const clash = others.find((o) => norm(o.name) === norm(input.name));
    if (clash) errors.push(`Another location is already called "${clash.name}".`);
  }

  if (!input.warehouses.some((w) => w.role === "own")) {
    errors.push(`Add at least one warehouse set to "${ROLE.own}".`);
  }
  if (input.type === "online" && input.warehouses.some((w) => w.role === "online_only")) {
    errors.push(`"${ROLE.online_only}" warehouses belong to Shop locations. Set them to "${ROLE.own}" or remove them.`);
  }

  // Own: one location only. Online-only may also sit elsewhere (the combined Online column
  // counts each warehouse once).
  for (const w of input.warehouses.filter((x) => x.role === "own")) {
    const owner = others.find((o) =>
      o.warehouses.some((ow) => ow.role === "own" && norm(ow.warehouse) === norm(w.warehouse)),
    );
    if (owner) errors.push(`"${w.warehouse}" is already set to "${ROLE.own}" on ${owner.name}.`);
  }

  for (const key of input.ropColumnKeys) {
    const user = others.find((o) => o.ropColumnKeys.some((k) => norm(k) === norm(key)));
    if (user) errors.push(`ROP column "${key}" is already used by ${user.name}.`);
  }
  for (const key of unknownRopColumnKeys) {
    errors.push(`ROP column "${key}" is not an active OSF ROP column (Settings → OSF columns).`);
  }
  return errors;
}

/** A stable key for a new location from its name (unique, never the combined Online key). */
export function locationKeyFromName(name: string, takenKeys: Iterable<string>): string {
  const taken = new Set([...takenKeys, SHOP_STOCK_COMBINED_ONLINE_KEY].map(norm));
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "location";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return key;
}

/** Exact warehouse name, or a prefix rule ending in "*" ("Stores - *"). Case-insensitive. */
export function matchesExclusion(warehouse: string, patterns: string[]): boolean {
  const w = norm(warehouse);
  return patterns.some((p) => {
    const pattern = norm(p);
    return pattern.endsWith("*") ? w.startsWith(pattern.slice(0, -1)) : w === pattern;
  });
}

/** A valid exclusion pattern (trimmed), or null. */
export function readExclusionPattern(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const pattern = raw.trim();
  if (!pattern || pattern.length > 120 || pattern === "*") return null;
  if (pattern.indexOf("*") !== -1 && pattern.indexOf("*") !== pattern.length - 1) return null;
  return pattern;
}

export type ShopStockUnmappedWarehouse = { warehouse: string; stock: number };
export type ShopStockUnmappedRopColumn = { key: string; label: string | null; rop: number };
export type ShopStockMissingWarehouse = { warehouse: string; location: string };

/** The "not on any card" warning (only for people who can edit locations). */
export type ShopStockUnmapped = {
  /** ERP warehouses holding stock that are on no location and not excluded. */
  warehouses: ShopStockUnmappedWarehouse[];
  /** OSF ROP columns with ROP that are on no location. */
  ropColumns: ShopStockUnmappedRopColumn[];
  /** Warehouses on a switched-on location that ERP no longer returns (e.g. renamed). */
  missing: ShopStockMissingWarehouse[];
  /** False when the ERP warehouse list could not be read (then `missing` is not checked). */
  erpWarehousesChecked: boolean;
};

export function unmappedCount(u: ShopStockUnmapped | null | undefined): number {
  return u ? u.warehouses.length + u.ropColumns.length + u.missing.length : 0;
}

/**
 * The three checks, from data already loaded. A warehouse / ROP column on any location counts as
 * mapped, switched-off ones too (they were switched off on purpose).
 */
export function findShopStockUnmapped(input: {
  /** Display name → total stock over every SKU there. */
  stockByWarehouse: Map<string, number>;
  /** OSF column key → total ROP over every SKU. */
  ropByColumn: Map<string, number>;
  /** OSF column key → label, for the warning text. */
  ropColumnLabels: Map<string, string>;
  locations: ShopStockLocationRecord[];
  exclusions: string[];
  /** Every ERP warehouse name, or null when ERP could not be read. */
  erpWarehouses: string[] | null;
}): ShopStockUnmapped {
  const mappedWarehouses = new Set(input.locations.flatMap((l) => l.warehouses.map((w) => norm(w.warehouse))));
  const mappedRop = new Set(input.locations.flatMap((l) => l.ropColumnKeys.map(norm)));

  const warehouses = [...input.stockByWarehouse]
    .filter(([name, stock]) => stock > 0 && !mappedWarehouses.has(norm(name)) && !matchesExclusion(name, input.exclusions))
    .map(([warehouse, stock]) => ({ warehouse, stock }))
    .sort((a, b) => b.stock - a.stock || a.warehouse.localeCompare(b.warehouse));

  const ropColumns = [...input.ropByColumn]
    .filter(([key, rop]) => rop > 0 && !mappedRop.has(norm(key)))
    .map(([key, rop]) => ({ key, label: input.ropColumnLabels.get(key) ?? null, rop }))
    .sort((a, b) => b.rop - a.rop || a.key.localeCompare(b.key));

  const erp = input.erpWarehouses ? new Set(input.erpWarehouses.map(norm)) : null;
  const missing = erp
    ? input.locations
        .filter((l) => l.active)
        .flatMap((l) =>
          l.warehouses.filter((w) => !erp.has(norm(w.warehouse))).map((w) => ({ warehouse: w.warehouse, location: l.name })),
        )
    : [];

  return { warehouses, ropColumns, missing, erpWarehousesChecked: erp !== null };
}

/** What "Add to a location" puts in the form. */
export type ShopStockUnmappedItem =
  | { kind: "warehouse"; warehouse: string }
  | { kind: "rop"; key: string };

/** The edit form's values for a location (an empty new location when none). */
export function locationInputOf(existing?: ShopStockLocationRecord): ShopStockLocationInput {
  return existing
    ? {
        name: existing.name,
        type: existing.type,
        warehouses: existing.warehouses.map((w) => ({ warehouse: w.warehouse, role: w.role })),
        ropColumnKeys: [...existing.ropColumnKeys],
      }
    : { name: "", type: "shop", warehouses: [], ropColumnKeys: [] };
}

/** The form's starting values: a new location, or `existing` with the item added. */
export function locationInputWithItem(
  item: ShopStockUnmappedItem,
  existing?: ShopStockLocationRecord,
): ShopStockLocationInput {
  const base = locationInputOf(existing);
  if (item.kind === "warehouse") {
    if (!base.warehouses.some((w) => norm(w.warehouse) === norm(item.warehouse))) {
      base.warehouses.push({ warehouse: item.warehouse, role: "own" });
    }
  } else if (!base.ropColumnKeys.some((k) => norm(k) === norm(item.key))) {
    base.ropColumnKeys.push(item.key);
  }
  return base;
}

/** One line per item for the banner, e.g. "Shop Warehouse - XYZ (1,240 in stock)". */
export function describeUnmapped(u: ShopStockUnmapped): string[] {
  const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return [
    ...u.warehouses.map((w) => `${w.warehouse} (${n(w.stock)} in stock)`),
    ...u.ropColumns.map((c) => `ROP column ${c.key}${c.label ? ` – ${c.label}` : ""} (${n(c.rop)} ROP)`),
    ...u.missing.map((m) => `${m.warehouse} on ${m.location} (no longer in ERP)`),
  ];
}
