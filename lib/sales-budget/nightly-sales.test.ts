import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  syncFindUnique: vi.fn(),
  snapshotFindMany: vi.fn(),
  snapshotUpdateMany: vi.fn(),
  fileFindFirst: vi.fn(),
  fileDeleteMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: db.queryRaw,
    salesBudgetSalesSync: { findUnique: db.syncFindUnique },
    salesBudgetSnapshot: { findMany: db.snapshotFindMany, updateMany: db.snapshotUpdateMany },
    salesBudgetHistoryFile: { findFirst: db.fileFindFirst, deleteMany: db.fileDeleteMany },
    user: { findMany: vi.fn(async () => []) },
    employeeProfile: { findMany: vi.fn(async () => []) },
    merchantMonthlyTarget: { findMany: vi.fn(async () => []) },
  },
}));

const build = vi.hoisted(() => ({ buildAndStore: vi.fn() }));
vi.mock("@/lib/sales-budget/history-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sales-budget/history-files")>()),
  buildAndStoreHistoryFile: build.buildAndStore,
}));
vi.mock("@/lib/sales-budget/page-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sales-budget/page-data")>()),
  loadSalesHistoryBase: vi.fn(async (companyId: string, sales: unknown) => ({
    companyId,
    catalog: [],
    sales,
  })),
}));

import { countCsvDataRows } from "@/lib/reports/dump-download";
import { fillMissingSavedHistory, nightlyRunIsCurrent } from "@/lib/sales-budget/nightly-sales";
import { buildSalesData } from "@/lib/sales-budget/sales-data";
import {
  SALES_HISTORY_HEADERS,
  salesHistoryCsv,
  salesHistoryCsvParts,
  type SalesHistoryRow,
} from "@/lib/sales-budget/sales-history";

/** SQL text of a Prisma.sql template passed to $queryRaw. */
const sqlOf = (call: unknown[]) => (call[0] as { sql: string }).sql;

// 2026-12-08 10:00 Colombo.
const NOW = new Date("2026-12-08T04:30:00.000Z");

function historyRow(i: number, title = `Item ${i}`): SalesHistoryRow {
  const row = Object.fromEntries(SALES_HISTORY_HEADERS.map((h) => [h, ""])) as SalesHistoryRow;
  return { ...row, "Invoice No": `INV-${i}`, SKU: `SKU${i}`, "Product Title": title, Qty: i };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("salesHistoryCsvParts", () => {
  const rows = [
    historyRow(1),
    historyRow(2, 'Cream, "Big" 50ml'),
    historyRow(3, "Two\nlines"),
    historyRow(4),
    historyRow(5),
  ];

  it("joins back to exactly the single-file CSV", () => {
    const parts = salesHistoryCsvParts(rows, 2);
    expect(parts.map((p) => p.rowCount)).toEqual([2, 2, 1]);
    expect(parts.map((p) => p.text).join("")).toBe(salesHistoryCsv(rows));
  });

  it("puts the BOM + header only in the first part", () => {
    const parts = salesHistoryCsvParts(rows, 2);
    expect(parts[0].text.startsWith("﻿Invoice No,")).toBe(true);
    for (const part of parts.slice(1)) {
      expect(part.text.includes("Invoice No,")).toBe(false);
      expect(part.text.startsWith("﻿")).toBe(false);
    }
  });

  it("row counts match what the dump download button counts per page", () => {
    const parts = salesHistoryCsvParts(rows, 2);
    parts.forEach((part, index) => {
      expect(countCsvDataRows(part.text, index === 0)).toBe(part.rowCount);
    });
  });

  it("keeps a header-only part when there are no rows", () => {
    const parts = salesHistoryCsvParts([], 2);
    expect(parts).toHaveLength(1);
    expect(parts[0].rowCount).toBe(0);
    expect(parts[0].text).toBe(salesHistoryCsv([]));
  });
});

describe("nightlyRunIsCurrent", () => {
  const sync = { runId: "r1", endMonth: "2026-12", lastSyncedAt: new Date("2026-12-07T20:05:00Z") };

  it("is current for today's Colombo run of this month", () => {
    // 2026-12-07 20:05 UTC = 2026-12-08 01:35 Colombo.
    expect(nightlyRunIsCurrent(sync, NOW)).toBe(true);
  });

  it("is not current for yesterday's run, another month, or no run", () => {
    expect(
      nightlyRunIsCurrent({ ...sync, lastSyncedAt: new Date("2026-12-06T20:05:00Z") }, NOW),
    ).toBe(false);
    expect(nightlyRunIsCurrent({ ...sync, endMonth: "2026-11" }, NOW)).toBe(false);
    expect(nightlyRunIsCurrent({ ...sync, runId: null }, NOW)).toBe(false);
    expect(nightlyRunIsCurrent(null, NOW)).toBe(false);
  });
});

describe("buildSalesData: nightly figures vs live", () => {
  const bucketRows = [
    { sku: " acn01 ", month: "2026-10", pos: true, warehouse: "Shop A", merchant_id: null, mer_code: null, qty: 4 },
    { sku: "ACN01", month: "2026-11", pos: false, warehouse: null, merchant_id: "u1", mer_code: null, qty: BigInt(2) },
    { sku: "ACN02", month: "2026-11", pos: false, warehouse: null, merchant_id: null, mer_code: "MER7", qty: 3 },
  ];

  it("reads the stored run when it covers this month, with the same buckets as live", async () => {
    const syncedAt = new Date("2026-12-07T20:05:00Z");
    db.syncFindUnique.mockResolvedValue({ runId: "run-1", endMonth: "2026-12", lastSyncedAt: syncedAt });
    db.queryRaw.mockResolvedValue(bucketRows);
    const stored = await buildSalesData("c1", { now: NOW });
    expect(db.queryRaw).toHaveBeenCalledTimes(1);
    expect(sqlOf(db.queryRaw.mock.calls[0])).toContain('"SalesBudgetSalesBucket"');
    expect(stored.salesAsOf).toEqual(syncedAt);

    vi.clearAllMocks();
    db.syncFindUnique.mockResolvedValue(null);
    db.queryRaw.mockResolvedValue(bucketRows);
    const live = await buildSalesData("c1", { now: NOW });
    expect(sqlOf(db.queryRaw.mock.calls[0])).toContain('"OrderLineItem"');
    expect(live.salesAsOf).toBeNull();

    expect([...stored.bySku.entries()]).toEqual([...live.bySku.entries()]);
    expect(stored.bySku.get("ACN01")).toEqual([
      { month: "2026-10", pos: true, warehouse: "Shop A", merchantId: null, qty: 4 },
      { month: "2026-11", pos: false, warehouse: null, merchantId: "u1", qty: 2 },
    ]);
  });

  it("calculates live when the stored run is from an earlier month", async () => {
    db.syncFindUnique.mockResolvedValue({
      runId: "run-1",
      endMonth: "2026-11",
      lastSyncedAt: new Date("2026-11-30T20:05:00Z"),
    });
    db.queryRaw.mockResolvedValue(bucketRows);
    const data = await buildSalesData("c1", { now: NOW });
    expect(sqlOf(db.queryRaw.mock.calls[0])).toContain('"OrderLineItem"');
    expect(data.salesAsOf).toBeNull();
  });

  it("re-reads when a new run goes live mid-read", async () => {
    const at = new Date("2026-12-07T20:05:00Z");
    db.syncFindUnique
      .mockResolvedValueOnce({ runId: "old", endMonth: "2026-12", lastSyncedAt: at })
      .mockResolvedValueOnce({ runId: "new", endMonth: "2026-12", lastSyncedAt: at })
      .mockResolvedValue({ runId: "new", endMonth: "2026-12", lastSyncedAt: at });
    db.queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce(bucketRows);
    const data = await buildSalesData("c1", { now: NOW });
    expect(db.queryRaw).toHaveBeenCalledTimes(2);
    expect(data.bySku.get("ACN02")?.[0].qty).toBe(3);
  });

  it("skips the figures when only the merchant lists are needed", async () => {
    const data = await buildSalesData("c1", { buckets: "none", now: NOW });
    expect(db.queryRaw).not.toHaveBeenCalled();
    expect(data.bySku.size).toBe(0);
  });
});

describe("fillMissingSavedHistory", () => {
  beforeEach(() => {
    db.syncFindUnique.mockResolvedValue({ endMonth: "2026-12", historyFileId: "nightly" });
    db.fileFindFirst.mockResolvedValue({
      id: "nightly",
      endMonth: "2026-12",
      rowCount: 10,
      partCount: 1,
      createdAt: NOW,
    });
    db.snapshotUpdateMany.mockResolvedValue({ count: 1 });
    db.fileDeleteMany.mockResolvedValue({ count: 0 });
    build.buildAndStore.mockImplementation(async (_base: unknown, endMonth: string) => `built-${endMonth}`);
  });

  it("links the nightly file when the budget's range matches, and builds others one at a time", async () => {
    // Jan 2027 saved in Dec 2026 (range = nightly's); Dec + Nov 2026 need their own.
    db.snapshotFindMany.mockResolvedValue([
      { targetMonth: "2027-01" },
      { targetMonth: "2026-12" },
      { targetMonth: "2026-11" },
    ]);
    const result = await fillMissingSavedHistory("c1", { maxBuilds: 1, now: NOW });
    expect(result.filled).toEqual([
      { targetMonth: "2027-01", historyFileId: "nightly", built: false },
      { targetMonth: "2026-12", historyFileId: "built-2026-11", built: true },
    ]);
    expect(result.remaining).toBe(1);
    expect(build.buildAndStore).toHaveBeenCalledTimes(1);
  });

  it("only links budgets that still have none (a save in between keeps its own)", async () => {
    db.snapshotFindMany.mockResolvedValue([{ targetMonth: "2027-01" }]);
    db.snapshotUpdateMany.mockResolvedValue({ count: 0 });
    const result = await fillMissingSavedHistory("c1", { now: NOW });
    expect(db.snapshotUpdateMany).toHaveBeenCalledWith({
      where: { companyId: "c1", targetMonth: "2027-01", historyFileId: null },
      data: { historyFileId: "nightly" },
    });
    expect(result.filled).toEqual([]);
  });

  it("builds nothing when no builds are allowed", async () => {
    db.snapshotFindMany.mockResolvedValue([{ targetMonth: "2026-11" }]);
    const result = await fillMissingSavedHistory("c1", { maxBuilds: 0, now: NOW });
    expect(build.buildAndStore).not.toHaveBeenCalled();
    expect(result).toEqual({ filled: [], remaining: 1 });
  });
});
