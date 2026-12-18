/**
 * Customer Map snapshot sync. Reads orders and Adapt invoices that are new or changed since
 * the last run and keeps one CustomerMapSale row per counted sale, so the map never has to
 * re-read all history. The first run (and a weekly full run) goes through everything.
 */

import type { Prisma } from "@prisma/client";

import { loadCustomerResolver, loadCustomerResolverFor, BATCH } from "@/lib/customer-map/load";
import type { CustomerMapSale } from "@/lib/customer-map/calc";
import {
  ADAPT_SELECT,
  adaptSaleTotalWhere,
  ORDER_SELECT,
  saleFromAdapt,
  saleFromOrder,
  type OrderRow,
} from "@/lib/customer-map/sale-rows";
import { prisma } from "@/lib/prisma";

const INSERT_CHUNK = 2000;
/** Changed rows are re-read from a little before where the last run stopped. */
const REWIND_MS = 2 * 60_000;
const LOCK_EXTRA_MS = 2 * 60_000;

export type CustomerMapSyncResult = {
  status: "ok" | "partial" | "busy";
  full: boolean;
  orders: number;
  returns: number;
  adapt: number;
};

type Cursor = { at: Date | null; id: string | null };

const after = (cursor: Cursor) =>
  cursor.at
    ? {
        OR: [
          { updatedAt: { gt: cursor.at } },
          { updatedAt: cursor.at, id: { gt: cursor.id ?? "" } },
        ],
      }
    : {};

function toRow(
  companyId: string,
  source: "order" | "adapt",
  sourceId: string,
  saleDate: Date,
  sale: CustomerMapSale,
  now: Date
): Prisma.CustomerMapSaleCreateManyInput {
  return {
    companyId,
    source,
    sourceId,
    customerKey: sale.customerKey,
    channel: sale.channel,
    district: sale.district,
    city: sale.city ?? null,
    shopKey: sale.shop ?? null,
    unmatchedLabel: sale.district ? null : (sale.unmatchedLabel ?? null),
    saleDate,
    syncedAt: now,
  };
}

/** Replace the stored rows for these sources with the new ones (a sale that no longer counts is just removed). */
async function replaceRows(
  companyId: string,
  source: "order" | "adapt",
  sourceIds: string[],
  rows: Prisma.CustomerMapSaleCreateManyInput[]
) {
  if (sourceIds.length === 0) return;
  const inserts: Prisma.PrismaPromise<unknown>[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    inserts.push(prisma.customerMapSale.createMany({ data: rows.slice(i, i + INSERT_CHUNK) }));
  }
  await prisma.$transaction([
    prisma.customerMapSale.deleteMany({ where: { companyId, source, sourceId: { in: sourceIds } } }),
    ...inserts,
  ]);
}

type Resolver = Awaited<ReturnType<typeof loadCustomerResolver>>;

type Need = { phones: Array<string | null>; emails: Array<string | null>; contactIds: string[] };
type ResolverFor = (need: Need) => Promise<Resolver>;

const needOfOrders = (orders: OrderRow[]): Need => ({
  phones: orders.map((o) => o.customerPhone),
  emails: orders.map((o) => o.customerEmail),
  contactIds: [],
});

async function storeOrders(companyId: string, orders: OrderRow[], resolverFor: ResolverFor) {
  const resolver = await resolverFor(needOfOrders(orders));
  const now = new Date();
  const rows: Prisma.CustomerMapSaleCreateManyInput[] = [];
  for (const order of orders) {
    const sale = saleFromOrder(order, resolver);
    if (sale) rows.push(toRow(companyId, "order", order.id, order.createdAt, sale, now));
  }
  await replaceRows(companyId, "order", orders.map((o) => o.id), rows);
}

export async function syncCustomerMap(
  companyId: string,
  options: { full?: boolean; budgetMs?: number } = {}
): Promise<CustomerMapSyncResult> {
  const startedAt = new Date();
  const deadline = startedAt.getTime() + (options.budgetMs ?? 10_000);
  const result: CustomerMapSyncResult = { status: "ok", full: false, orders: 0, returns: 0, adapt: 0 };

  await prisma.customerMapSyncState.upsert({ where: { companyId }, create: { companyId }, update: {} });
  const locked = await prisma.customerMapSyncState.updateMany({
    where: { companyId, OR: [{ lockedUntil: null }, { lockedUntil: { lt: startedAt } }] },
    data: { lockedUntil: new Date(deadline + LOCK_EXTRA_MS) },
  });
  if (locked.count === 0) return { ...result, status: "busy" };

  try {
    let state = await prisma.customerMapSyncState.findUniqueOrThrow({ where: { companyId } });

    // A full pass starts from the beginning of time; the first ever run is always one.
    const startFull = (options.full || !state.lastFullBuildAt) && !state.fullBuildStartedAt;
    if (startFull) {
      state = await prisma.customerMapSyncState.update({
        where: { companyId },
        data: {
          fullBuildStartedAt: startedAt,
          ordersUpdatedAt: null,
          ordersAfterId: null,
          returnsUpdatedAt: null,
          returnsAfterId: null,
          adaptUpdatedAt: null,
          adaptAfterId: null,
        },
      });
    }
    const full = Boolean(state.fullBuildStartedAt);
    result.full = full;

    // An ordinary run re-reads from a little before where the last one stopped.
    const start = (at: Date | null, id: string | null): Cursor =>
      full || !at ? { at, id } : { at: new Date(at.getTime() - REWIND_MS), id: null };
    let orders = start(state.ordersUpdatedAt, state.ordersAfterId);
    let returns = start(state.returnsUpdatedAt, state.returnsAfterId);
    let adapt = start(state.adaptUpdatedAt, state.adaptAfterId);

    if (!full) {
      const [anyOrder, anyReturn, anyAdapt] = await Promise.all([
        prisma.order.findFirst({ where: { companyId, ...after(orders) }, select: { id: true } }),
        prisma.orderReturn.findFirst({
          where: { order: { companyId }, ...after(returns) },
          select: { id: true },
        }),
        prisma.adaptPurchaseHistory.findFirst({
          where: { companyId, ...adaptSaleTotalWhere(), ...after(adapt) },
          select: { id: true },
        }),
      ]);
      if (!anyOrder && !anyReturn && !anyAdapt) {
        await prisma.customerMapSyncState.update({ where: { companyId }, data: { lastSyncAt: startedAt } });
        return result;
      }
    }

    // A full pass reads every contact once; an ordinary catch-up reads only the few it needs.
    let everyContact: Resolver | null = null;
    const resolverFor: ResolverFor = async (need) =>
      full
        ? (everyContact ??= await loadCustomerResolver(companyId))
        : loadCustomerResolverFor(companyId, need);
    const out = () => Date.now() > deadline;
    let finished = true;

    // 1. Orders that are new or changed (cancelling an order changes it).
    for (;;) {
      if (out()) {
        finished = false;
        break;
      }
      const rows = await prisma.order.findMany({
        where: { companyId, ...after(orders) },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: BATCH,
        select: ORDER_SELECT,
      });
      if (rows.length === 0) break;
      await storeOrders(companyId, rows, resolverFor);
      const last = rows[rows.length - 1];
      orders = { at: last.updatedAt, id: last.id };
      result.orders += rows.length;
      await prisma.customerMapSyncState.update({
        where: { companyId },
        data: { ordersUpdatedAt: orders.at, ordersAfterId: orders.id },
      });
      if (rows.length < BATCH) break;
    }

    // 2. Orders whose return was added or changed (the order row itself may not have changed).
    while (finished) {
      if (out()) {
        finished = false;
        break;
      }
      const changed = await prisma.orderReturn.findMany({
        where: { order: { companyId }, ...after(returns) },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: BATCH,
        select: { id: true, updatedAt: true, orderId: true },
      });
      if (changed.length === 0) break;
      const orderRows = await prisma.order.findMany({
        where: { companyId, id: { in: [...new Set(changed.map((r) => r.orderId))] } },
        select: ORDER_SELECT,
      });
      await storeOrders(companyId, orderRows, resolverFor);
      const last = changed[changed.length - 1];
      returns = { at: last.updatedAt, id: last.id };
      result.returns += changed.length;
      await prisma.customerMapSyncState.update({
        where: { companyId },
        data: { returnsUpdatedAt: returns.at, returnsAfterId: returns.id },
      });
      if (changed.length < BATCH) break;
    }

    // 3. Older sales imported from Adapt.
    while (finished) {
      if (out()) {
        finished = false;
        break;
      }
      const rows = await prisma.adaptPurchaseHistory.findMany({
        where: { companyId, ...adaptSaleTotalWhere(), ...after(adapt) },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: BATCH,
        select: ADAPT_SELECT,
      });
      if (rows.length === 0) break;
      const resolver = await resolverFor({
        phones: [],
        emails: [],
        contactIds: rows.map((r) => r.contactId),
      });
      const now = new Date();
      await replaceRows(
        companyId,
        "adapt",
        rows.map((r) => r.id),
        rows.flatMap((row) => {
          const sale = saleFromAdapt(row, resolver);
          return sale ? [toRow(companyId, "adapt", row.id, row.invoiceDate, sale, now)] : [];
        })
      );
      const last = rows[rows.length - 1];
      adapt = { at: last.updatedAt, id: last.id };
      result.adapt += rows.length;
      await prisma.customerMapSyncState.update({
        where: { companyId },
        data: { adaptUpdatedAt: adapt.at, adaptAfterId: adapt.id },
      });
      if (rows.length < BATCH) break;
    }

    if (!finished) return { ...result, status: "partial" };

    const doneAt = new Date();
    if (full && state.fullBuildStartedAt) {
      // Anything the full pass did not touch no longer exists (or no longer counts).
      await prisma.customerMapSale.deleteMany({
        where: { companyId, syncedAt: { lt: state.fullBuildStartedAt } },
      });
      await prisma.customerMapSyncState.update({
        where: { companyId },
        data: { fullBuildStartedAt: null, lastFullBuildAt: doneAt, lastSyncAt: doneAt },
      });
    } else {
      await prisma.customerMapSyncState.update({ where: { companyId }, data: { lastSyncAt: doneAt } });
    }
    return result;
  } finally {
    await prisma.customerMapSyncState.update({ where: { companyId }, data: { lockedUntil: null } });
  }
}
