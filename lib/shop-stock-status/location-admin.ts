import "server-only";

import { Prisma } from "@prisma/client";

import type { AuditLogAction } from "@/lib/audit-log";
import { resolveOsfColumns } from "@/lib/osf/column-config";
import { prisma } from "@/lib/prisma";
import type { ShopStockWarehouseRole } from "@/lib/shop-stock-status/config";
import { listErpWarehouses, type ErpWarehouseOption } from "@/lib/shop-stock-status/erp-warehouses";
import {
  findShopStockUnmapped,
  locationKeyFromName,
  SHOP_STOCK_WAREHOUSE_ROLE_LABELS,
  validateLocationInput,
  type ShopStockLocationInput,
  type ShopStockLocationRecord,
  type ShopStockUnmapped,
} from "@/lib/shop-stock-status/location-rules";
import type { LiveStockHealthData } from "@/lib/stock-health/weekly-summary";

/**
 * Shop Stock Status → Locations: list and change the locations (cards) and the excluded
 * warehouses. Every change runs in one transaction with its history entry (AuditLog), under a
 * per-company lock so two editors can't both take the same warehouse or ROP column.
 */

export const SHOP_STOCK_LOCATIONS_AUDIT_MODULE = "shop-stock-locations";

export class ShopStockLocationError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: string[] = [message],
  ) {
    super(message);
  }
}

export type ShopStockLocationActor = { userId: string | null };

type Tx = Prisma.TransactionClient;

const recordSelect = {
  id: true,
  key: true,
  name: true,
  type: true,
  active: true,
  sortOrder: true,
  ropColumnKeys: true,
  warehouses: {
    orderBy: [{ sortOrder: "asc" }, { warehouse: "asc" }],
    select: { erpnextInstanceId: true, warehouse: true, role: true },
  },
} satisfies Prisma.ShopStockLocationSelect;

/** Every location of the company, switched-off ones too, in display order. */
export async function listShopStockLocationRecords(
  companyId: string,
  db: Tx | typeof prisma = prisma,
): Promise<ShopStockLocationRecord[]> {
  return db.shopStockLocation.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: recordSelect,
  });
}

export type ShopStockRopColumnOption = { key: string; label: string };

/** The OSF columns whose ROP Shop Stock Status uses (active, "Include in ROP"). */
export async function listShopStockRopColumnOptions(companyId: string): Promise<ShopStockRopColumnOption[]> {
  return (await resolveOsfColumns(companyId))
    .filter((c) => c.active && c.includeInRop)
    .map((c) => ({ key: c.key, label: c.label }));
}

export async function listShopStockExclusions(companyId: string, db: Tx | typeof prisma = prisma): Promise<string[]> {
  const rows = await db.shopStockExcludedWarehouse.findMany({
    where: { companyId },
    orderBy: { pattern: "asc" },
    select: { pattern: true },
  });
  return rows.map((r) => r.pattern);
}

/**
 * The "not on any card" warning, from the stock and ROP already loaded for the screen (plus the
 * cached ERP warehouse list). Never changes any figure.
 */
export async function loadShopStockUnmapped(
  companyId: string,
  live: Pick<LiveStockHealthData, "stockByWarehouse" | "warehouseNames">,
  ropBySkuColumn: Map<string, Map<string, number>>,
  options: { refresh?: boolean; erpWarehouses?: ErpWarehouseOption[] | null } = {},
): Promise<ShopStockUnmapped> {
  const [locations, exclusions, ropOptions, erp] = await Promise.all([
    listShopStockLocationRecords(companyId),
    listShopStockExclusions(companyId),
    listShopStockRopColumnOptions(companyId),
    options.erpWarehouses !== undefined
      ? Promise.resolve(options.erpWarehouses)
      : listErpWarehouses(companyId, { refresh: options.refresh }),
  ]);
  const stockByWarehouse = new Map<string, number>();
  for (const byWarehouse of live.stockByWarehouse.values()) {
    for (const [key, qty] of byWarehouse) {
      const name = live.warehouseNames?.get(key) ?? key;
      stockByWarehouse.set(name, (stockByWarehouse.get(name) ?? 0) + qty);
    }
  }
  const ropByColumn = new Map<string, number>();
  for (const byColumn of ropBySkuColumn.values()) {
    for (const [key, rop] of byColumn) ropByColumn.set(key, (ropByColumn.get(key) ?? 0) + rop);
  }
  return findShopStockUnmapped({
    stockByWarehouse,
    ropByColumn,
    ropColumnLabels: new Map(ropOptions.map((o) => [o.key, o.label])),
    locations,
    exclusions,
    erpWarehouses: erp ? erp.map((w) => w.warehouse) : null,
  });
}

export type ShopStockLocationHistoryEntry = {
  id: string;
  at: string;
  by: string | null;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
};

/** The latest changes (adds, edits, on / off, reorders, exclusions), newest first. */
export async function listShopStockLocationHistory(
  companyId: string,
  take = 20,
): Promise<ShopStockLocationHistoryEntry[]> {
  const rows = await prisma.auditLog.findMany({
    where: { companyId, module: SHOP_STOCK_LOCATIONS_AUDIT_MODULE },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      createdAt: true,
      action: true,
      summary: true,
      beforeData: true,
      afterData: true,
      metadata: true,
      actorUser: { select: { knownName: true, name: true, email: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    by: r.actorUser
      ? (r.actorUser.knownName ?? r.actorUser.name ?? r.actorUser.email ?? null)
      : // A deleted account: the name saved on its entries (null = done by the system).
        ((r.metadata as { actorName?: string } | null)?.actorName ?? null),
    action: r.action,
    summary: r.summary,
    before: r.beforeData,
    after: r.afterData,
  }));
}

/** What the history keeps of a location. */
function snapshotOf(l: ShopStockLocationRecord) {
  return {
    name: l.name,
    type: l.type,
    active: l.active,
    sortOrder: l.sortOrder,
    warehouses: l.warehouses.map((w) => ({ warehouse: w.warehouse, role: w.role, erpnextInstanceId: w.erpnextInstanceId })),
    ropColumnKeys: l.ropColumnKeys,
  };
}

async function audit(
  tx: Tx,
  companyId: string,
  actor: ShopStockLocationActor,
  entry: {
    action: AuditLogAction;
    entityType: string;
    entityId: string | null;
    summary: string;
    before?: unknown;
    after?: unknown;
  },
) {
  const json = (v: unknown) => (v === undefined || v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
  await tx.auditLog.create({
    data: {
      companyId,
      actorUserId: actor.userId,
      module: SHOP_STOCK_LOCATIONS_AUDIT_MODULE,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      beforeData: json(entry.before),
      afterData: json(entry.after),
    },
  });
}

async function lock(tx: Tx, companyId: string) {
  const key = `shop-stock-locations:${companyId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

const norm = (v: string) => v.trim().toLowerCase();

/** A readable list of what changed between two snapshots. */
function changeSummary(before: ReturnType<typeof snapshotOf>, after: ReturnType<typeof snapshotOf>): string {
  const parts: string[] = [];
  if (before.name !== after.name) parts.push(`name "${before.name}" → "${after.name}"`);
  if (before.type !== after.type) parts.push(`type ${before.type} → ${after.type}`);
  const wh = (s: typeof before) => new Map(s.warehouses.map((w) => [norm(w.warehouse), w]));
  const b = wh(before);
  const a = wh(after);
  for (const [k, w] of a) {
    const old = b.get(k);
    const role = SHOP_STOCK_WAREHOUSE_ROLE_LABELS;
    if (!old) parts.push(`+ warehouse ${w.warehouse} (${role[w.role]})`);
    else if (old.role !== w.role) parts.push(`warehouse ${w.warehouse} ${role[old.role]} → ${role[w.role]}`);
  }
  for (const [k, w] of b) if (!a.has(k)) parts.push(`− warehouse ${w.warehouse}`);
  const rb = new Set(before.ropColumnKeys.map(norm));
  const ra = new Set(after.ropColumnKeys.map(norm));
  for (const k of after.ropColumnKeys) if (!rb.has(norm(k))) parts.push(`+ ROP column ${k}`);
  for (const k of before.ropColumnKeys) if (!ra.has(norm(k))) parts.push(`− ROP column ${k}`);
  return parts.length > 0 ? parts.join("; ") : "no changes";
}

/**
 * Each warehouse's ERP instance: from the ERP warehouse list, else the one it already had on this
 * location (e.g. a renamed warehouse), else none.
 */
function withErpInstances(
  warehouses: ShopStockLocationInput["warehouses"],
  erp: ErpWarehouseOption[] | null,
  previous: ShopStockLocationRecord | null,
): Array<{ warehouse: string; role: ShopStockWarehouseRole; erpnextInstanceId: string | null }> {
  const fromErp = new Map((erp ?? []).map((w) => [norm(w.warehouse), w.erpnextInstanceId]));
  const before = new Map((previous?.warehouses ?? []).map((w) => [norm(w.warehouse), w.erpnextInstanceId]));
  return warehouses.map((w) => ({
    warehouse: w.warehouse,
    role: w.role,
    erpnextInstanceId: fromErp.get(norm(w.warehouse)) ?? before.get(norm(w.warehouse)) ?? null,
  }));
}

/** Checks `input` against the other locations and the OSF ROP columns; throws the problems. */
async function assertValid(
  tx: Tx,
  companyId: string,
  input: ShopStockLocationInput,
  previous: ShopStockLocationRecord | null,
  all: ShopStockLocationRecord[],
) {
  const others = all.filter((l) => l.id !== previous?.id);
  // Only ROP columns added here must be live OSF ROP columns (one already on the location stays).
  const kept = new Set((previous?.ropColumnKeys ?? []).map(norm));
  const added = input.ropColumnKeys.filter((k) => !kept.has(norm(k)));
  let unknown: string[] = [];
  if (added.length > 0) {
    const options = await tx.osfColumnConfig.findMany({
      where: { companyId, active: true, includeInRop: true },
      select: { key: true },
    });
    const known = new Set(options.map((o) => norm(o.key)));
    unknown = added.filter((k) => !known.has(norm(k)));
  }
  const errors = validateLocationInput(input, others, unknown);
  if (errors.length > 0) throw new ShopStockLocationError(errors[0], 400, errors);
}

/** Adds a location (switched on, at the end of its type's cards). */
export async function createShopStockLocation(
  companyId: string,
  actor: ShopStockLocationActor,
  input: ShopStockLocationInput,
  options: { erpWarehouses?: ErpWarehouseOption[] | null } = {},
): Promise<ShopStockLocationRecord> {
  const erp = options.erpWarehouses !== undefined ? options.erpWarehouses : await listErpWarehouses(companyId);
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const all = await listShopStockLocationRecords(companyId, tx);
    await assertValid(tx, companyId, input, null, all);
    const created = await tx.shopStockLocation.create({
      data: {
        companyId,
        key: locationKeyFromName(input.name, all.map((l) => l.key)),
        name: input.name,
        type: input.type,
        sortOrder: Math.max(0, ...all.map((l) => l.sortOrder)) + 1,
        active: true,
        ropColumnKeys: input.ropColumnKeys,
        warehouses: {
          create: withErpInstances(input.warehouses, erp, null).map((w, i) => ({ ...w, sortOrder: i + 1 })),
        },
      },
      select: recordSelect,
    });
    await audit(tx, companyId, actor, {
      action: "shop_stock_location_created",
      entityType: "ShopStockLocation",
      entityId: created.id,
      summary: `Added ${created.type === "shop" ? "Shop" : "Online"} location ${created.name}`,
      after: snapshotOf(created),
    });
    return created;
  });
}

/** Saves the form for an existing location (name, type, warehouses, ROP columns). */
export async function updateShopStockLocation(
  companyId: string,
  actor: ShopStockLocationActor,
  id: string,
  input: ShopStockLocationInput,
  options: { erpWarehouses?: ErpWarehouseOption[] | null } = {},
): Promise<ShopStockLocationRecord> {
  const erp = options.erpWarehouses !== undefined ? options.erpWarehouses : await listErpWarehouses(companyId);
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const all = await listShopStockLocationRecords(companyId, tx);
    const previous = all.find((l) => l.id === id);
    if (!previous) throw new ShopStockLocationError("Location not found", 404);
    await assertValid(tx, companyId, input, previous, all);

    await tx.shopStockLocationWarehouse.deleteMany({ where: { locationId: id } });
    const updated = await tx.shopStockLocation.update({
      where: { id },
      data: {
        name: input.name,
        type: input.type,
        ropColumnKeys: input.ropColumnKeys,
        warehouses: {
          create: withErpInstances(input.warehouses, erp, previous).map((w, i) => ({ ...w, sortOrder: i + 1 })),
        },
      },
      select: recordSelect,
    });
    const before = snapshotOf(previous);
    const after = snapshotOf(updated);
    await audit(tx, companyId, actor, {
      action: "shop_stock_location_updated",
      entityType: "ShopStockLocation",
      entityId: id,
      summary: `Edited ${updated.name}: ${changeSummary(before, after)}`,
      before,
      after,
    });
    return updated;
  });
}

/** Switches a location on or off (nothing is deleted). */
export async function setShopStockLocationActive(
  companyId: string,
  actor: ShopStockLocationActor,
  id: string,
  active: boolean,
): Promise<ShopStockLocationRecord> {
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const previous = (await listShopStockLocationRecords(companyId, tx)).find((l) => l.id === id);
    if (!previous) throw new ShopStockLocationError("Location not found", 404);
    if (previous.active === active) return previous;
    const updated = await tx.shopStockLocation.update({ where: { id }, data: { active }, select: recordSelect });
    await audit(tx, companyId, actor, {
      action: active ? "shop_stock_location_activated" : "shop_stock_location_deactivated",
      entityType: "ShopStockLocation",
      entityId: id,
      summary: `Switched ${updated.name} ${active ? "on" : "off"}`,
      before: { active: previous.active },
      after: { active },
    });
    return updated;
  });
}

/** New display order: `ids` = every location of the company, in the order wanted. */
export async function reorderShopStockLocations(
  companyId: string,
  actor: ShopStockLocationActor,
  ids: string[],
): Promise<ShopStockLocationRecord[]> {
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const all = await listShopStockLocationRecords(companyId, tx);
    const known = new Set(all.map((l) => l.id));
    if (ids.length !== all.length || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new ShopStockLocationError("The list changed meanwhile — reload and try again.", 409);
    }
    const byId = new Map(all.map((l) => [l.id, l]));
    const before = all.map((l) => l.name);
    const after = ids.map((id) => byId.get(id)!.name);
    if (before.join("\n") === after.join("\n")) return all;
    for (const [i, id] of ids.entries()) {
      if (byId.get(id)!.sortOrder !== i + 1) {
        await tx.shopStockLocation.update({ where: { id }, data: { sortOrder: i + 1 } });
      }
    }
    await audit(tx, companyId, actor, {
      action: "shop_stock_locations_reordered",
      entityType: "ShopStockLocation",
      entityId: null,
      summary: `Reordered locations: ${after.join(", ")}`,
      before,
      after,
    });
    return listShopStockLocationRecords(companyId, tx);
  });
}

/** Adds an excluded warehouse rule (exact name or "Prefix - *"). */
export async function addShopStockExclusion(
  companyId: string,
  actor: ShopStockLocationActor,
  pattern: string,
): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const existing = await listShopStockExclusions(companyId, tx);
    if (existing.some((p) => norm(p) === norm(pattern))) {
      throw new ShopStockLocationError(`"${pattern}" is already excluded.`, 409);
    }
    await tx.shopStockExcludedWarehouse.create({ data: { companyId, pattern, createdById: actor.userId } });
    await audit(tx, companyId, actor, {
      action: "shop_stock_exclusion_added",
      entityType: "ShopStockExcludedWarehouse",
      entityId: pattern,
      summary: `Excluded warehouse ${pattern} from the "not on any card" warning`,
      after: { pattern },
    });
    return listShopStockExclusions(companyId, tx);
  });
}

export async function removeShopStockExclusion(
  companyId: string,
  actor: ShopStockLocationActor,
  pattern: string,
): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    await lock(tx, companyId);
    const removed = await tx.shopStockExcludedWarehouse.deleteMany({ where: { companyId, pattern } });
    if (removed.count === 0) throw new ShopStockLocationError(`"${pattern}" is not excluded.`, 404);
    await audit(tx, companyId, actor, {
      action: "shop_stock_exclusion_removed",
      entityType: "ShopStockExcludedWarehouse",
      entityId: pattern,
      summary: `Removed excluded warehouse ${pattern}`,
      before: { pattern },
    });
    return listShopStockExclusions(companyId, tx);
  });
}
