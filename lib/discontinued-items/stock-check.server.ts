import "server-only";

import { Prisma } from "@prisma/client";

import { mailCompanyId } from "@/lib/discontinued-items/active-again.server";
import { ALREADY_DRAFTED_BY } from "@/lib/discontinued-items/already-drafted";
import { EXCLUDED_SKU_CLOSED_BY } from "@/lib/discontinued-items/excluded-close";
import {
  colomboDateOf,
  colomboMidnight,
  HOLD_BACKFILL_SETTING_KEY,
  HOLD_DAYS,
  HOLD_EVENTS,
  holdDecisionOf,
  NEEDS_STOCKOUT,
  parseHoldBackfill,
  settleWithStockout,
  stockoutDateFrom,
  type HoldBackfillState,
  type HoldDecision,
  type LedgerMove,
} from "@/lib/discontinued-items/hold";
import {
  ERP_EVENTS,
  ERP_EVENT_TYPES,
  ERP_LABELS,
  erpChangesOf,
  isErpName,
  type ErpEvent,
} from "@/lib/discontinued-items/history";
import { notifyStockCheckDryRun, notifyStockCheckFailed } from "@/lib/discontinued-items/notifications";
import { presenceOf, type DiscontinueErp } from "@/lib/discontinued-items/purchasing-approval";
import { clearTestDataIfLive } from "@/lib/discontinued-items/purchasing-approval.server";
import {
  CLOSED_ENABLED_AGAIN,
  CLOSED_ENABLED_AGAIN_STOCK,
  closedReasonFor,
  colomboDate,
  firstEnabledAgainDate,
  firstIncomingEntry,
  isAwaitingCheck,
  isInStockWindow,
  newlyEnabledErps,
  reallyDisabledErps,
  reportSignature,
  ropAfterFor,
  STOCK_CHECK_REPORT_KEY,
  stockCheckStatusOf,
  type ErpChangeRow,
  type HoldReportRow,
  type IncomingStockEntry,
  type StockCheckAction,
  type StockCheckReport,
  type StockCheckReportRow,
} from "@/lib/discontinued-items/stock-check";
import { getAllOsfErpInstances, OsfErpError, type OsfErpCredentials } from "@/lib/osf/erp-stock";
import { prisma } from "@/lib/prisma";
import { resolveErpSlots } from "@/lib/product-items/erp-priority-sync";
import {
  commonSkuOf,
  isExcludedSku,
  isZeroStock,
  skuKey,
  stockHealthStatusOf,
  type ExcludedSkus,
  type StockHealthItem,
} from "@/lib/stock-health/calc";
import { loadRopBySku } from "@/lib/stock-health/rop-status";
import { fetchErpItems, mergeErpItems, readExcludedSkus } from "@/lib/stock-health/weekly-summary";
import { vaultErpGetJson } from "@/lib/vault-osf/erp-client";

// ── One-time check state and the last report ─────────────────────────────────────────────────

export async function getStockCheckReport(): Promise<StockCheckReport | null> {
  const row = await prisma.discontinuedItemSetting.findUnique({ where: { key: STOCK_CHECK_REPORT_KEY } });
  return (row?.value as StockCheckReport | undefined) ?? null;
}

async function saveReport(report: StockCheckReport) {
  const value = report as unknown as Prisma.InputJsonValue;
  await prisma.discontinuedItemSetting.upsert({
    where: { key: STOCK_CHECK_REPORT_KEY },
    create: { key: STOCK_CHECK_REPORT_KEY, value, updatedBy: "Nightly stock check" },
    update: { value, updatedBy: "Nightly stock check" },
  });
}

async function getHoldBackfill(): Promise<HoldBackfillState> {
  const row = await prisma.discontinuedItemSetting.findUnique({ where: { key: HOLD_BACKFILL_SETTING_KEY } });
  return parseHoldBackfill(row?.value);
}

// ── ERP reads (read only: GET requests only) ─────────────────────────────────────────────────

const SLE_ITEM_BATCH = 50;
const SLE_PAGE = 500;
const SLE_MAX_PAGES = 40;
const BIN_BATCH = 100;

type RawEntry = {
  item_code?: string;
  warehouse?: string;
  posting_date?: string;
  posting_time?: string;
  actual_qty?: number | string;
  voucher_type?: string;
  voucher_no?: string;
  creation?: string;
  is_cancelled?: number | string;
};

/** "YYYY-MM-DD" + "H:MM:SS[.ffffff]" (ERP wall clock) → Date, for ordering only. */
function erpDateTime(date: string, time: string | undefined): Date {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time?.trim() ?? "");
  const hhmmss = m ? `${m[1].padStart(2, "0")}:${m[2]}:${m[3] ?? "00"}` : "00:00:00";
  const parsed = new Date(`${date}T${hhmmss}Z`);
  return Number.isNaN(parsed.getTime()) ? new Date(`${date}T00:00:00Z`) : parsed;
}

/**
 * Stock Ledger Entries (not cancelled, every warehouse) for the SKUs: incoming only from
 * `fromDate`, or the whole history in both directions (for the stock-out date).
 */
async function fetchLedger(
  cfg: OsfErpCredentials,
  erp: DiscontinueErp,
  skus: string[],
  options: { fromDate?: string; incomingOnly?: boolean },
): Promise<IncomingStockEntry[]> {
  const entries: IncomingStockEntry[] = [];
  const fields = JSON.stringify([
    "item_code",
    "warehouse",
    "posting_date",
    "posting_time",
    "actual_qty",
    "voucher_type",
    "voucher_no",
    "creation",
    "is_cancelled",
  ]);
  for (let i = 0; i < skus.length; i += SLE_ITEM_BATCH) {
    const filters: unknown[] = [["item_code", "in", skus.slice(i, i + SLE_ITEM_BATCH)]];
    if (options.fromDate) filters.push(["posting_date", ">=", options.fromDate]);
    if (options.incomingOnly) filters.push(["actual_qty", ">", 0]);
    for (let page = 0; ; page += 1) {
      if (page >= SLE_MAX_PAGES) {
        throw new OsfErpError(`Stock Ledger read exceeded ${SLE_MAX_PAGES * SLE_PAGE} rows for one batch`);
      }
      const json = await vaultErpGetJson<{ data?: RawEntry[] }>(
        cfg,
        `/api/resource/Stock Ledger Entry?filters=${encodeURIComponent(JSON.stringify(filters))}` +
          `&fields=${encodeURIComponent(fields)}` +
          `&order_by=${encodeURIComponent("posting_date asc, posting_time asc, creation asc")}` +
          `&limit_start=${page * SLE_PAGE}&limit_page_length=${SLE_PAGE}`,
      );
      const rows = json.data ?? [];
      for (const raw of rows) {
        const cancelled = String(raw.is_cancelled ?? "").trim().toLowerCase();
        if (cancelled === "1" || cancelled === "yes") continue;
        const sku = raw.item_code?.trim();
        const postingDate = raw.posting_date?.trim();
        const qty = Number(raw.actual_qty);
        if (!sku || !postingDate || !Number.isFinite(qty) || qty === 0) continue;
        if (options.incomingOnly && qty < 0) continue;
        const postingAt = erpDateTime(postingDate, raw.posting_time);
        const [cDate, cTime] = (raw.creation ?? "").trim().split(" ");
        entries.push({
          sku,
          erp,
          postingDate,
          postingAt,
          creationAt: cDate ? erpDateTime(cDate, cTime) : postingAt,
          qty,
          voucherType: raw.voucher_type?.trim() ?? "",
          voucherNo: raw.voucher_no?.trim() ?? "",
          warehouse: raw.warehouse?.trim() ?? "",
        });
      }
      if (rows.length < SLE_PAGE) break;
    }
  }
  return entries;
}

/** Incoming (positive) Stock Ledger Entries on or after `fromDate`. */
export function fetchIncomingEntries(cfg: OsfErpCredentials, erp: DiscontinueErp, skus: string[], fromDate: string) {
  return fetchLedger(cfg, erp, skus, { fromDate, incomingOnly: true });
}

/**
 * Current stock per SKU on one ERP: every warehouse's Bin actual_qty, added up (plain GET; the
 * Stock Balance report is not used because generating it creates a Prepared Report in the ERP).
 */
async function fetchStockBySku(cfg: OsfErpCredentials, skus: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const fields = JSON.stringify(["item_code", "actual_qty"]);
  for (let i = 0; i < skus.length; i += BIN_BATCH) {
    const filters = JSON.stringify([["item_code", "in", skus.slice(i, i + BIN_BATCH)]]);
    for (let page = 0; ; page += 1) {
      const json = await vaultErpGetJson<{ data?: Array<{ item_code?: string; actual_qty?: number | string | null }> }>(
        cfg,
        `/api/resource/Bin?filters=${encodeURIComponent(filters)}&fields=${encodeURIComponent(fields)}` +
          `&limit_start=${page * SLE_PAGE}&limit_page_length=${SLE_PAGE}`,
      );
      const rows = json.data ?? [];
      for (const row of rows) {
        const sku = row.item_code?.trim();
        const qty = Number(row.actual_qty);
        if (!sku || !Number.isFinite(qty)) continue;
        map.set(skuKey(sku), (map.get(skuKey(sku)) ?? 0) + qty);
      }
      if (rows.length < SLE_PAGE) break;
      if (page >= SLE_MAX_PAGES) throw new OsfErpError("Bin read exceeded the page limit");
    }
  }
  return map;
}

function erpFailure(name: string) {
  return (error: unknown): never => {
    throw new OsfErpError(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  };
}

type ErpReads = {
  /** skuKey → Disabled ticked, per ERP (missing = not in that ERP). */
  disabled: Record<DiscontinueErp, Map<string, boolean>>;
  /** ERP 1 + ERP 2 Items merged by SKU (Purchasing Approval's merge). */
  itemBySku: Map<string, StockHealthItem>;
  /** Total stock (both ERPs, every warehouse) for the SKUs that matter tonight. */
  stockBySku: Map<string, number>;
  ropBySku: Map<string, number>;
  excluded: ExcludedSkus;
  cfg: Record<DiscontinueErp, OsfErpCredentials>;
};

/** Every ERP read except the Stock Ledger; throws (nothing is changed) if any ERP cannot be read. */
async function readErps(companyId: string, lineSkus: string[]): Promise<ErpReads> {
  const instances = await getAllOsfErpInstances(companyId);
  const slots = resolveErpSlots(instances);
  const erp1 = instances.find((i) => i.id === slots.erp1?.id);
  const erp2 = instances.find((i) => i.id === slots.erp2?.id);
  if (!erp1) throw new OsfErpError("ERP 1 is not configured");
  if (!erp2) throw new OsfErpError("ERP 2 is not configured");

  const [erp1Items, erp2Items, ropBySku, excluded] = await Promise.all([
    fetchErpItems(erp1.cfg).catch(erpFailure("ERP 1 Item list")),
    fetchErpItems(erp2.cfg).catch(erpFailure("ERP 2 Item list")),
    loadRopBySku(companyId),
    readExcludedSkus(companyId),
  ]);
  const items = mergeErpItems(erp1Items, erp2Items);
  const itemBySku = new Map(items.map((item) => [skuKey(item.sku), item]));

  // Stock for every Discontinue SKU (Phase C candidates) and every saved line.
  const stockSkus = new Map<string, string>();
  for (const item of items) {
    if (stockHealthStatusOf(item.priority) === "Discontinue") stockSkus.set(skuKey(item.sku), item.sku);
  }
  for (const sku of lineSkus) if (!stockSkus.has(skuKey(sku))) stockSkus.set(skuKey(sku), sku);
  const [erp1Stock, erp2Stock] = await Promise.all([
    fetchStockBySku(erp1.cfg, [...stockSkus.values()]).catch(erpFailure("ERP 1 stock (Bin)")),
    fetchStockBySku(erp2.cfg, [...stockSkus.values()]).catch(erpFailure("ERP 2 stock (Bin)")),
  ]);
  const stockBySku = new Map(erp1Stock);
  for (const [key, qty] of erp2Stock) stockBySku.set(key, (stockBySku.get(key) ?? 0) + qty);

  const toMap = (list: { sku: string; disabled: boolean }[]) =>
    new Map(list.map((item) => [skuKey(item.sku), item.disabled]));
  return {
    disabled: { erp1: toMap(erp1Items), erp2: toMap(erp2Items) },
    itemBySku,
    stockBySku,
    ropBySku,
    excluded,
    cfg: { erp1: erp1.cfg, erp2: erp2.cfg },
  };
}

/** On the Excluded SKUs list (or already closed by that rule): skipped by every step. */
function isExcludedLine(sku: string, reads: ErpReads, draftClickedBy?: string | null): boolean {
  if (draftClickedBy === EXCLUDED_SKU_CLOSED_BY) return true;
  const item = reads.itemBySku.get(skuKey(sku)) ?? {
    sku,
    brand: null,
    priority: null,
    siteStatus: null,
    itemName: null,
  };
  return isExcludedSku(commonSkuOf(item), reads.excluded);
}

/** Purchasing Approval's rule: Discontinue, total stock 0, in an ERP, not excluded. */
function isCandidate(item: StockHealthItem | undefined, reads: ErpReads): boolean {
  if (!item) return false;
  if (stockHealthStatusOf(item.priority) !== "Discontinue") return false;
  if (!isZeroStock(reads.stockBySku.get(skuKey(item.sku)) ?? 0)) return false;
  if (isExcludedSku(commonSkuOf(item), reads.excluded)) return false;
  return presenceOf(Boolean(item.inErp1), Boolean(item.inErp2)) !== null;
}

// ── The check ────────────────────────────────────────────────────────────────────────────────

const LINE_SELECT = {
  id: true,
  sku: true,
  cycleNumber: true,
  productTitle: true,
  presentIn: true,
  stage: true,
  verification: true,
  draftClickedDate: true,
  draftClickedBy: true,
  erp1DisabledDate: true,
  erp1DryRun: true,
  erp2DisabledDate: true,
  erp2DryRun: true,
  erp1EnabledAgainDate: true,
  erp2EnabledAgainDate: true,
  closedReason: true,
  stockArrivedDate: true,
  ropBefore: true,
  onHold: true,
  holdUntil: true,
  stockoutDate: true,
} satisfies Prisma.DiscontinuedItemSelect;

type Line = Prisma.DiscontinuedItemGetPayload<{ select: typeof LINE_SELECT }>;

const num = (value: { toString(): string } | null) => (value != null ? Number(value) : null);

/**
 * Closes open latest-cycle lines that were found enabled again and are not waiting for a Shopify
 * check (Awaiting Check closes once the 5:30 PM check settles it: Draft → Completed, Active →
 * Mismatch; both close). Only closedReason is set; idempotent.
 */
export async function closeEnabledAgainLines(): Promise<number> {
  const base: Prisma.DiscontinuedItemWhereInput = {
    isLatestCycle: true,
    closedReason: null,
    OR: [{ erp1EnabledAgainDate: { not: null } }, { erp2EnabledAgainDate: { not: null } }],
    NOT: { stage: "SHOPIFY_DRAFT", draftClickedDate: { not: null } },
  };
  const [withStock, withoutStock] = await prisma.$transaction([
    prisma.discontinuedItem.updateMany({
      where: { ...base, stockArrivedDate: { not: null } },
      data: { closedReason: CLOSED_ENABLED_AGAIN_STOCK },
    }),
    prisma.discontinuedItem.updateMany({
      where: { ...base, stockArrivedDate: null },
      data: { closedReason: CLOSED_ENABLED_AGAIN },
    }),
  ]);
  return withStock.count + withoutStock.count;
}

export type StockCheckRunResult = StockCheckReport & { notified: boolean };

type StockPlan = {
  line: Line;
  enabled: DiscontinueErp[];
  /** Enabled-again dates as they will be after this run. */
  erp1Enabled: Date | null;
  erp2Enabled: Date | null;
  /** Closed now, or closed by this run's stock check (Awaiting Check waits for its Shopify check). */
  closedAfter: boolean;
};

type HoldPlan = {
  sku: string;
  line: Line | null;
  item: StockHealthItem | undefined;
  decision: HoldDecision;
  stockoutDate: string | null;
  holdUntil: string | null;
  onHold: boolean | null;
};

/**
 * Nightly (1:00 AM Sri Lanka). Read only on ERP 1 / ERP 2 (Item list, Bin stock, Stock Ledger) and
 * the OSF ROP. Two steps, every ERP read done before anything is written:
 *
 * Phase B (stock check), for each SKU's latest cycle really disabled in ≥1 ERP: enabled-again
 * dates, closing, and for 30 days the first incoming stock since the disabled date.
 * Phase C (4-day wait), after it: stock-out dates and holds — new lines / new cycles start on
 * hold until stock-out + 4 days; holds end (stock still 0) or are cancelled (stock back); the
 * one-time check of the lines from before Phase C. Excluded SKUs are skipped by both.
 *
 * Always applies the changes; each write is guarded by the value it replaces, so running it again
 * changes nothing. `dryRun` (a preview): nothing is changed; the report is saved and managers are
 * alerted when the planned changes differ from the last report. If any ERP cannot be read,
 * nothing is changed and managers are notified; it runs again the next night.
 */
export async function runStockCheck(
  options: {
    now?: Date;
    dryRun?: boolean;
    companyId?: string;
    notify?: boolean;
    /** False: a pure preview — no report saved, no test-data cleanup, no notification. */
    persist?: boolean;
  } = {},
): Promise<StockCheckRunResult> {
  const now = options.now ?? new Date();
  const today = colomboDate(now);
  const persist = options.persist ?? true;
  const notify = persist && (options.notify ?? true);
  if (persist) await clearTestDataIfLive();
  // Always applies (no switch): only a preview (`dryRun` / `persist: false`) changes nothing.
  const apply = persist && !options.dryRun;
  const backfill = await getHoldBackfill();

  const latest = await prisma.discontinuedItem.findMany({
    where: { isLatestCycle: true },
    select: LINE_SELECT,
    orderBy: { sku: "asc" },
  });

  // Latest hold event, only needed for lines taken off hold (a cancelled hold restarts on stock-out).
  const offHoldIds = latest.filter((line) => line.onHold === false).map((line) => line.id);
  const lastHoldEvent = new Map<string, string>();
  if (offHoldIds.length > 0) {
    const events = await prisma.discontinuedItemHoldEvent.findMany({
      // The same table also holds ERP events (Phase F): only hold events here.
      where: { itemId: { in: offHoldIds }, event: { in: Object.values(HOLD_EVENTS) } },
      orderBy: [{ at: "asc" }, { createdAt: "asc" }],
      select: { itemId: true, event: true },
    });
    for (const e of events) lastHoldEvent.set(e.itemId, e.event);
  }

  // Last ERP event per line and ERP (Phase F: each ERP disable / enable-again is its own event).
  const lastErpEvents = await loadLastErpEvents(latest.map((line) => line.id));

  let reads: ErpReads;
  try {
    const companyId = options.companyId ?? (await mailCompanyId());
    if (!companyId) throw new OsfErpError("No company with ERP instances found");
    reads = await readErps(
      companyId,
      latest.map((line) => line.sku),
    );
  } catch (error) {
    return fail({ ranAt: now.toISOString(), dryRun: !apply, checked: 0, closed: 0 }, error, notify, persist);
  }

  // ── Phase B plan ──
  const stockLines = latest.filter(
    (line) => reallyDisabledErps(line).length > 0 && !isExcludedLine(line.sku, reads, line.draftClickedBy),
  );
  const base = { ranAt: now.toISOString(), dryRun: !apply, checked: stockLines.length, closed: 0 };

  const stockPlans: StockPlan[] = stockLines.map((line) => {
    const key = skuKey(line.sku);
    const enabled = newlyEnabledErps(line, {
      erp1: reads.disabled.erp1.get(key),
      erp2: reads.disabled.erp2.get(key),
    });
    const erp1Enabled = line.erp1EnabledAgainDate ?? (enabled.includes("erp1") ? now : null);
    const erp2Enabled = line.erp2EnabledAgainDate ?? (enabled.includes("erp2") ? now : null);
    const closedAfter = Boolean(line.closedReason) || (Boolean(erp1Enabled || erp2Enabled) && !isAwaitingCheck(line));
    return { line, enabled, erp1Enabled, erp2Enabled, closedAfter };
  });
  const closedAfterById = new Map(stockPlans.map((p) => [p.line.id, p.closedAfter]));

  // ── Phase C plan (before the Stock Ledger reads, so both are read in one go) ──
  const latestBySku = new Map(latest.map((line) => [skuKey(line.sku), line]));
  const holdSkus = new Map<string, string>();
  for (const item of reads.itemBySku.values()) holdSkus.set(skuKey(item.sku), item.sku);
  for (const line of latest) if (!holdSkus.has(skuKey(line.sku))) holdSkus.set(skuKey(line.sku), line.sku);

  const pendingHolds: Omit<HoldPlan, "stockoutDate" | "holdUntil" | "onHold">[] = [];
  for (const [key, sku] of holdSkus) {
    const line = latestBySku.get(key) ?? null;
    if (isExcludedLine(line?.sku ?? sku, reads, line?.draftClickedBy)) continue;
    const item = reads.itemBySku.get(key);
    const decision = holdDecisionOf({
      sku: line?.sku ?? sku,
      candidate: isCandidate(item, reads),
      stock: reads.stockBySku.get(key) ?? 0,
      today,
      backfill,
      line: line
        ? {
            onHold: line.onHold,
            holdUntil: line.holdUntil,
            hasClicks: Boolean(line.erp1DisabledDate || line.erp2DisabledDate),
            closed: Boolean(line.closedReason) || (closedAfterById.get(line.id) ?? false),
            lastHoldEvent: lastHoldEvent.get(line.id) ?? null,
          }
        : null,
    });
    if (decision) pendingHolds.push({ sku: line?.sku ?? sku, line, item, decision });
  }

  // ── Stock Ledger reads (Phase B incoming stock + Phase C stock-out dates) ──
  const lookups = stockPlans.filter((p) =>
    isInStockWindow(
      { erp1EnabledAgainDate: p.erp1Enabled, erp2EnabledAgainDate: p.erp2Enabled, stockArrivedDate: p.line.stockArrivedDate },
      now,
    ),
  );
  // Stock cannot arrive while disabled, so the search starts at the (earliest real) disabled date.
  const fromOf = (p: StockPlan) => {
    const dates = reallyDisabledErps(p.line).map((erp) => (erp === "erp1" ? p.line.erp1DisabledDate! : p.line.erp2DisabledDate!));
    return colomboDate(new Date(Math.min(...dates.map((d) => d.getTime()))));
  };
  const stockoutSkus = pendingHolds.filter((h) => NEEDS_STOCKOUT.has(h.decision)).map((h) => h.sku);

  const firstEntryBySku = new Map<string, IncomingStockEntry>();
  const stockoutBySku = new Map<string, string | null>();
  try {
    if (lookups.length > 0) {
      const skus = lookups.map((p) => p.line.sku);
      const minFrom = lookups.map(fromOf).sort()[0];
      const [e1, e2] = await Promise.all([
        fetchIncomingEntries(reads.cfg.erp1, "erp1", skus, minFrom).catch(erpFailure("ERP 1 Stock Ledger")),
        fetchIncomingEntries(reads.cfg.erp2, "erp2", skus, minFrom).catch(erpFailure("ERP 2 Stock Ledger")),
      ]);
      const bySku = groupBySku([...e1, ...e2]);
      for (const p of lookups) {
        const first = firstIncomingEntry(bySku.get(skuKey(p.line.sku)) ?? [], fromOf(p));
        if (first) firstEntryBySku.set(skuKey(p.line.sku), first);
      }
    }
    if (stockoutSkus.length > 0) {
      const [l1, l2] = await Promise.all([
        fetchLedger(reads.cfg.erp1, "erp1", stockoutSkus, {}).catch(erpFailure("ERP 1 Stock Ledger")),
        fetchLedger(reads.cfg.erp2, "erp2", stockoutSkus, {}).catch(erpFailure("ERP 2 Stock Ledger")),
      ]);
      const bySku = groupBySku([...l1, ...l2]);
      for (const sku of stockoutSkus) {
        const moves: LedgerMove[] = bySku.get(skuKey(sku)) ?? [];
        stockoutBySku.set(skuKey(sku), stockoutDateFrom(moves, reads.stockBySku.get(skuKey(sku)) ?? 0));
      }
    }
  } catch (error) {
    return fail(base, error, notify, persist);
  }

  // ── Phase B report rows ──
  const rows: StockCheckReportRow[] = [];
  const labels = { alreadyDraftedBy: ALREADY_DRAFTED_BY, excludedBy: EXCLUDED_SKU_CLOSED_BY };
  for (const p of stockPlans) {
    const key = skuKey(p.line.sku);
    const entry = firstEntryBySku.get(key) ?? null;
    let action: StockCheckAction | null = null;
    if (p.enabled.length > 0) {
      if (p.line.closedReason) action = entry ? "recordStockAndUpgrade" : "recordEnabledAgain";
      else action = isAwaitingCheck(p.line) ? "waitForCheck" : "close";
    } else if (entry) {
      action = p.line.closedReason === CLOSED_ENABLED_AGAIN ? "recordStockAndUpgrade" : "recordStock";
    }
    if (!action) continue;
    rows.push({
      sku: p.line.sku,
      productTitle: p.line.productTitle,
      cycleNumber: p.line.cycleNumber,
      status: stockCheckStatusOf(p.line, labels),
      action,
      enabledAgainIn: p.enabled,
      currentStock: reads.stockBySku.get(key) ?? 0,
      ropBefore: num(p.line.ropBefore),
      ropNow: reads.ropBySku.get(key) ?? null,
      stockArrivedDate: entry?.postingDate ?? null,
      stockArrivedQty: entry?.qty ?? null,
      stockVoucher: entry ? `${entry.erp === "erp1" ? "ERP 1" : "ERP 2"} ${entry.voucherType} ${entry.voucherNo}`.trim() : null,
    });
  }

  // ── Phase C: settle decisions with the stock-out dates ──
  let closedNoNewStockout = 0;
  const holdPlans: HoldPlan[] = [];
  for (const h of pendingHolds) {
    const key = skuKey(h.sku);
    if (!NEEDS_STOCKOUT.has(h.decision)) {
      holdPlans.push({ ...h, stockoutDate: null, holdUntil: null, onHold: h.decision === "endHold" || h.decision === "cancelHold" ? false : null });
      continue;
    }
    const ledgerDate = stockoutBySku.get(key) ?? null;
    if (h.decision === "newCycle" && h.line) {
      // "Stock 0 again": a new cycle needs a stock-out after the item was enabled again.
      const plan = stockPlans.find((p) => p.line.id === h.line!.id);
      const enabledAt = firstEnabledAgainDate({
        erp1EnabledAgainDate: plan?.erp1Enabled ?? h.line.erp1EnabledAgainDate,
        erp2EnabledAgainDate: plan?.erp2Enabled ?? h.line.erp2EnabledAgainDate,
      });
      if (!ledgerDate || (enabledAt && ledgerDate < colomboDate(enabledAt))) {
        closedNoNewStockout += 1;
        continue;
      }
    }
    holdPlans.push({ ...h, ...settleWithStockout(h.decision, ledgerDate, today) });
  }

  const holdRows: HoldReportRow[] = holdPlans.map((h) => ({
    sku: h.sku,
    productTitle: h.line?.productTitle ?? h.item?.itemName ?? null,
    cycleNumber: h.decision === "newCycle" ? (h.line?.cycleNumber ?? 0) + 1 : (h.line?.cycleNumber ?? 1),
    decision: h.decision,
    stockoutDate:
      h.stockoutDate ?? (h.line?.stockoutDate ? colomboDateOf(h.line.stockoutDate) : null),
    holdUntil: h.holdUntil ?? (h.line?.holdUntil ? colomboDateOf(h.line.holdUntil) : null),
    currentStock: reads.stockBySku.get(skuKey(h.sku)) ?? 0,
    note:
      h.decision === "newCycle" || h.decision === "newLine" || h.decision === "startHold" || h.decision === "restartHold"
        ? h.onHold
          ? null
          : "Stock-out 4 days ago or more: listed as Waiting straight away"
        : null,
  }));

  // ── Phase F: ERP changes (also ones made directly in the ERP), each recorded as its own event ──
  const erpChanges: ErpChangeRow[] = [];
  for (const line of latest) {
    if (isExcludedLine(line.sku, reads, line.draftClickedBy)) continue;
    const key = skuKey(line.sku);
    const changes = erpChangesOf(line, lastErpEvents.get(line.id) ?? {}, {
      erp1: reads.disabled.erp1.get(key),
      erp2: reads.disabled.erp2.get(key),
    });
    for (const c of changes) {
      erpChanges.push({ sku: line.sku, productTitle: line.productTitle, cycleNumber: line.cycleNumber, ...c });
    }
  }

  // ── Apply ──
  let closed = 0;
  if (apply) {
    for (const p of stockPlans) await applyStockPlan(p, firstEntryBySku.get(skuKey(p.line.sku)) ?? null, reads, now);
    closed = await closeEnabledAgainLines();
    for (const h of holdPlans) await applyHoldPlan(h, reads, now);
    const lineBySkuCycle = new Map(latest.map((line) => [`${line.sku}#${line.cycleNumber}`, line]));
    for (const c of erpChanges) {
      const line = lineBySkuCycle.get(`${c.sku}#${c.cycleNumber}`);
      if (line) await recordErpChange(line.id, c, now);
    }
    if (!backfill.doneAt) {
      const value: Prisma.InputJsonValue = {
        doneAt: now.toISOString(),
        needsReview: holdPlans.filter((h) => h.decision === "backfillReview").map((h) => h.sku),
      };
      await prisma.discontinuedItemSetting.upsert({
        where: { key: HOLD_BACKFILL_SETTING_KEY },
        create: { key: HOLD_BACKFILL_SETTING_KEY, value, updatedBy: "Nightly stock check" },
        update: {},
      });
    }
  }

  const report: StockCheckReport = {
    ...base,
    ok: true,
    error: null,
    failedAt: null,
    rows,
    closed,
    holdRows,
    holdDays: HOLD_DAYS,
    closedNoNewStockout,
    erpChanges,
  };
  const previous = persist ? await getStockCheckReport() : null;
  if (persist) await saveReport(report);

  // Dry run: alert managers when there is something to approve and it changed since last time.
  let notified = false;
  const planned = rows.length + holdRows.length;
  if (notify && !apply && planned > 0) {
    const changed =
      !previous || !previous.ok || reportSignature(previous.rows, previous.holdRows) !== reportSignature(rows, holdRows);
    if (changed) {
      await notifyStockCheckDryRun(planned);
      notified = true;
    }
  }
  return { ...report, notified };
}

/** Last ERP event per line and ERP (oldest first, so the last one read wins). */
async function loadLastErpEvents(itemIds: string[]): Promise<Map<string, Partial<Record<DiscontinueErp, ErpEvent>>>> {
  const last = new Map<string, Partial<Record<DiscontinueErp, ErpEvent>>>();
  if (itemIds.length === 0) return last;
  const events = await prisma.discontinuedItemHoldEvent.findMany({
    where: { itemId: { in: itemIds }, event: { in: ERP_EVENT_TYPES } },
    orderBy: [{ at: "asc" }, { createdAt: "asc" }],
    select: { itemId: true, event: true, newValue: true },
  });
  for (const e of events) {
    if (!isErpName(e.newValue)) continue;
    const byErp = last.get(e.itemId) ?? {};
    byErp[e.newValue] = e.event as ErpEvent;
    last.set(e.itemId, byErp);
  }
  return last;
}

/**
 * Saves one ERP change as an event. Re-reads the line's last event for that ERP inside the
 * transaction, so a second run (or two runs at once) never saves the same change twice.
 */
async function recordErpChange(itemId: string, change: ErpChangeRow, now: Date) {
  await prisma.$transaction(async (tx) => {
    const last = await tx.discontinuedItemHoldEvent.findFirst({
      where: { itemId, event: { in: ERP_EVENT_TYPES }, newValue: change.erp },
      orderBy: [{ at: "desc" }, { createdAt: "desc" }],
      select: { event: true },
    });
    if (last?.event === change.event) return;
    await tx.discontinuedItemHoldEvent.create({
      data: {
        itemId,
        at: now,
        event: change.event,
        newValue: change.erp,
        note:
          change.event === ERP_EVENTS.enabled
            ? `Disabled unticked in ${ERP_LABELS[change.erp]}: seen by the nightly check`
            : `Disabled ticked in ${ERP_LABELS[change.erp]}: seen by the nightly check`,
      },
    });
  });
}

function groupBySku(entries: IncomingStockEntry[]): Map<string, IncomingStockEntry[]> {
  const bySku = new Map<string, IncomingStockEntry[]>();
  for (const entry of entries) {
    const key = skuKey(entry.sku);
    const list = bySku.get(key);
    if (list) list.push(entry);
    else bySku.set(key, [entry]);
  }
  return bySku;
}

/** Phase B writes for one line: only the Phase A fields, each while still empty. */
async function applyStockPlan(p: StockPlan, entry: IncomingStockEntry | null, reads: ErpReads, now: Date) {
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  if (p.enabled.includes("erp1")) {
    writes.push(
      prisma.discontinuedItem.updateMany({
        where: { id: p.line.id, erp1EnabledAgainDate: null },
        data: { erp1EnabledAgainDate: now },
      }),
    );
  }
  if (p.enabled.includes("erp2")) {
    writes.push(
      prisma.discontinuedItem.updateMany({
        where: { id: p.line.id, erp2EnabledAgainDate: null },
        data: { erp2EnabledAgainDate: now },
      }),
    );
  }
  if (entry) {
    const ropAfter = ropAfterFor(num(p.line.ropBefore), reads.ropBySku.get(skuKey(p.line.sku)) ?? null);
    writes.push(
      prisma.discontinuedItem.updateMany({
        where: { id: p.line.id, stockArrivedDate: null },
        data: {
          // The ERP posting date (Sri Lanka), stored as midnight there.
          stockArrivedDate: colomboMidnight(entry.postingDate),
          stockArrivedQty: entry.qty,
          ...(ropAfter != null ? { ropAfter } : {}),
        },
      }),
      prisma.discontinuedItem.updateMany({
        where: { id: p.line.id, closedReason: CLOSED_ENABLED_AGAIN },
        data: { closedReason: closedReasonFor(true) },
      }),
    );
  }
  if (writes.length > 0) await prisma.$transaction(writes);
}

const dateText = (value: Date | null | undefined) => (value ? colomboDateOf(value) : null);

/**
 * Phase C writes for one SKU. Every update is conditional on the value it replaces (so a re-run or
 * a concurrent click changes nothing) and adds a hold-history row in the same transaction.
 */
async function applyHoldPlan(h: HoldPlan, reads: ErpReads, now: Date) {
  const stockout = h.stockoutDate ? colomboMidnight(h.stockoutDate) : null;
  const holdUntil = h.holdUntil ? colomboMidnight(h.holdUntil) : null;
  const holdValue = `stock-out ${h.stockoutDate ?? "-"}, hold until ${h.holdUntil ?? "-"}`;
  const startEvent = h.onHold
    ? { event: HOLD_EVENTS.started, newValue: holdValue, note: null }
    : { event: HOLD_EVENTS.ended, newValue: holdValue, note: "Stock-out 4 days ago or more: listed as Waiting straight away" };
  const noClicks = { erp1DisabledDate: null, erp2DisabledDate: null };

  try {
    await prisma.$transaction(async (tx) => {
      const event = async (itemId: string, data: { event: string; oldValue?: string | null; newValue?: string | null; note?: string | null }) =>
        tx.discontinuedItemHoldEvent.create({ data: { itemId, at: now, ...data } });

      if (h.decision === "newLine" || h.decision === "newCycle") {
        const item = h.item;
        if (!item) return;
        let cycleNumber = 1;
        if (h.decision === "newCycle") {
          if (!h.line) return;
          // The previous line keeps everything; only its "latest" flag moves to the new line.
          const moved = await tx.discontinuedItem.updateMany({
            where: { id: h.line.id, isLatestCycle: true, closedReason: { not: null } },
            data: { isLatestCycle: false },
          });
          if (moved.count === 0) return;
          cycleNumber = h.line.cycleNumber + 1;
        }
        const created = await tx.discontinuedItem.create({
          data: {
            sku: h.line?.sku ?? item.sku,
            cycleNumber,
            isLatestCycle: true,
            productTitle: item.itemName,
            priorityStatus: item.priority,
            presentIn: presenceOf(Boolean(item.inErp1), Boolean(item.inErp2)),
            stockoutDate: stockout,
            holdUntil,
            onHold: h.onHold,
          },
        });
        await event(created.id, startEvent);
        return;
      }

      const line = h.line;
      if (!line) return;
      if (h.decision === "backfillReview") return; // fields stay empty; listed in the report

      if (h.decision === "backfillHold" || h.decision === "backfillStay") {
        const res = await tx.discontinuedItem.updateMany({
          where: { id: line.id, isLatestCycle: true, closedReason: null, onHold: null, ...noClicks },
          data: { stockoutDate: stockout, holdUntil, onHold: h.onHold },
        });
        if (res.count > 0 && h.decision === "backfillHold") await event(line.id, { ...startEvent, note: "One-time check of the existing Waiting lines" });
        return;
      }

      if (h.decision === "startHold" || h.decision === "restartHold") {
        // The line was never clicked: its dates are overwritten, the old ones kept in the history.
        const res = await tx.discontinuedItem.updateMany({
          where: { id: line.id, isLatestCycle: true, closedReason: null, onHold: line.onHold, ...noClicks },
          data: { stockoutDate: stockout, holdUntil, onHold: h.onHold },
        });
        if (res.count > 0) {
          await event(line.id, {
            event: h.decision === "restartHold" ? HOLD_EVENTS.restarted : startEvent.event,
            oldValue: `stock-out ${dateText(line.stockoutDate) ?? "-"}, hold until ${dateText(line.holdUntil) ?? "-"}`,
            newValue: holdValue,
            note: h.onHold ? null : startEvent.note,
          });
        }
        return;
      }

      if (h.decision === "endHold" || h.decision === "cancelHold") {
        const res = await tx.discontinuedItem.updateMany({
          where: { id: line.id, onHold: true, ...noClicks },
          data: { onHold: false },
        });
        if (res.count > 0) {
          const stock = reads.stockBySku.get(skuKey(line.sku)) ?? 0;
          await event(
            line.id,
            h.decision === "endHold"
              ? { event: HOLD_EVENTS.ended, oldValue: "on hold", newValue: "Waiting", note: `Hold until ${dateText(line.holdUntil)} reached; stock 0` }
              : { event: HOLD_EVENTS.cancelled, oldValue: "on hold", newValue: "not on hold", note: `Stock returned: ${stock} on ${colomboDate(now)}` },
          );
        }
      }
    });
  } catch (error) {
    // A line created in the meantime (unique SKU + cycle): nothing to do, it is settled next run.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    throw error;
  }
}

async function fail(
  base: Pick<StockCheckReport, "ranAt" | "dryRun" | "checked" | "closed">,
  error: unknown,
  notify: boolean,
  persist: boolean,
): Promise<StockCheckRunResult> {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[Discontinued Items] stock check: ERP could not be read; nothing changed.", message);
  if (!persist) return { ...base, ok: false, error: message, failedAt: base.ranAt, rows: [], closed: 0, notified: false };
  // The last good list stays downloadable; the failure is shown on top of it.
  const previous = await getStockCheckReport();
  const report: StockCheckReport = previous
    ? { ...previous, ok: false, error: message, failedAt: base.ranAt }
    : { ...base, ok: false, error: message, failedAt: base.ranAt, rows: [], closed: 0 };
  await saveReport(report);
  if (notify) await notifyStockCheckFailed(message);
  return { ...report, notified: notify };
}
