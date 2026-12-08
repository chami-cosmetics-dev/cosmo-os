import "server-only";

import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/prisma";
import { addMonths, colomboMonth } from "@/lib/sales-budget/budget-month";
import {
  buildAndStoreHistoryFile,
  getStoredHistoryFile,
  removeUnusedHistoryFiles,
} from "@/lib/sales-budget/history-files";
import { loadSalesHistoryBase } from "@/lib/sales-budget/page-data";
import {
  buildSalesData,
  clearSalesBudgetSalesCache,
  insertSalesBuckets,
} from "@/lib/sales-budget/sales-data";

/**
 * Nightly Sales Budget data (cron /api/cron/sales-budget-nightly):
 * 1. once a day per company: the completed months' sales figures (SalesBudgetSalesBucket) and
 *    the sales history CSV for the same range, both from one run, going live together;
 * 2. then, one at a time: a stored sales history for each saved budget that has none (built
 *    from current data with the budget's own range, then frozen).
 * Only reads orders / products and ERP Item tax status: no ERP stock report, nothing in ERP.
 */

const COLOMBO_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Colombo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Colombo calendar day, YYYY-MM-DD. */
export function colomboDay(date: Date): string {
  return COLOMBO_DAY.format(date);
}

/** True when the company's live run is from today (Colombo) and covers this month. */
export function nightlyRunIsCurrent(
  sync: { runId: string | null; endMonth: string | null; lastSyncedAt: Date | null } | null,
  now: Date = new Date(),
): boolean {
  return Boolean(
    sync?.runId &&
      sync.lastSyncedAt &&
      sync.endMonth === colomboMonth(now) &&
      colomboDay(sync.lastSyncedAt) === colomboDay(now),
  );
}

export type NightlyRunResult = {
  runId: string;
  endMonth: string;
  buckets: number;
  historyFileId: string;
  historyRows: number;
};

/**
 * One nightly run for a company. The new figures and CSV are written first; only when both
 * are complete does the run go live (one transaction that also drops the previous run's rows).
 * On failure nothing changes for the screen and the error is recorded.
 */
export async function runNightlySalesBudget(
  companyId: string,
  now: Date = new Date(),
): Promise<NightlyRunResult> {
  const endMonth = colomboMonth(now);
  const runId = randomUUID();
  let historyFileId: string | null = null;
  try {
    const buckets = await insertSalesBuckets(companyId, runId, endMonth);
    // Merchant lists for the CSV's channels (the figures above are not needed for it).
    const sales = await buildSalesData(companyId, { buckets: "none", now });
    historyFileId = await buildAndStoreHistoryFile(
      await loadSalesHistoryBase(companyId, sales),
      endMonth,
    );
    const file = await getStoredHistoryFile(companyId, historyFileId);

    await prisma.$transaction(async (tx) => {
      const syncedAt = new Date();
      await tx.salesBudgetSalesSync.upsert({
        where: { companyId },
        create: { companyId, runId, endMonth, lastSyncedAt: syncedAt, historyFileId },
        update: {
          runId,
          endMonth,
          lastSyncedAt: syncedAt,
          historyFileId,
          lastError: null,
          lastErrorAt: null,
        },
      });
      await tx.salesBudgetSalesBucket.deleteMany({
        where: { companyId, runId: { not: runId } },
      });
    });
    clearSalesBudgetSalesCache(companyId);
    await removeUnusedHistoryFiles(companyId, [historyFileId]);
    return { runId, endMonth, buckets, historyFileId, historyRows: file?.rowCount ?? 0 };
  } catch (error) {
    await prisma.salesBudgetSalesBucket.deleteMany({ where: { companyId, runId } }).catch(() => undefined);
    if (historyFileId) {
      await prisma.salesBudgetHistoryFile
        .delete({ where: { id: historyFileId } })
        .catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    await prisma.salesBudgetSalesSync
      .upsert({
        where: { companyId },
        create: { companyId, lastError: message.slice(0, 2000), lastErrorAt: new Date() },
        update: { lastError: message.slice(0, 2000), lastErrorAt: new Date() },
      })
      .catch(() => undefined);
    throw error;
  }
}

export type SavedHistoryFillResult = {
  /** Saved months linked to a stored file in this call. */
  filled: Array<{ targetMonth: string; historyFileId: string; built: boolean }>;
  /** Saved months still without one (left for the next call). */
  remaining: number;
};

/**
 * Saved budgets without a stored sales history get one. A budget's range is every month
 * before the month it was saved in (target month − 1), as its Highest Sale Qty used:
 * - range = the live nightly run's → link that run's file (no build);
 * - otherwise build one from current data (slow): at most `maxBuilds` per call.
 * A file is only linked while the budget still has none, so a later save's link is kept.
 */
export async function fillMissingSavedHistory(
  companyId: string,
  options: { maxBuilds?: number; now?: Date } = {},
): Promise<SavedHistoryFillResult> {
  const maxBuilds = options.maxBuilds ?? 1;
  const missing = await prisma.salesBudgetSnapshot.findMany({
    where: { companyId, historyFileId: null },
    orderBy: { targetMonth: "desc" },
    select: { targetMonth: true },
  });
  const sync = await prisma.salesBudgetSalesSync.findUnique({
    where: { companyId },
    select: { endMonth: true, historyFileId: true },
  });
  const nightlyFile = await getStoredHistoryFile(companyId, sync?.historyFileId);

  const filled: SavedHistoryFillResult["filled"] = [];
  let builds = 0;
  let sales: Awaited<ReturnType<typeof buildSalesData>> | null = null;
  for (const { targetMonth } of missing) {
    const endMonth = addMonths(targetMonth, -1);
    let fileId: string | null = null;
    let built = false;
    if (nightlyFile && nightlyFile.endMonth === endMonth) {
      fileId = nightlyFile.id;
    } else {
      if (builds >= maxBuilds) continue;
      builds += 1;
      sales ??= await buildSalesData(companyId, { buckets: "none", now: options.now });
      fileId = await buildAndStoreHistoryFile(
        await loadSalesHistoryBase(companyId, sales),
        endMonth,
      );
      built = true;
    }
    const { count } = await prisma.salesBudgetSnapshot.updateMany({
      where: { companyId, targetMonth, historyFileId: null },
      data: { historyFileId: fileId },
    });
    if (count > 0) filled.push({ targetMonth, historyFileId: fileId, built });
  }
  await removeUnusedHistoryFiles(companyId);
  return { filled, remaining: missing.length - filled.length };
}

export type NightlyCronResult = {
  companies: number;
  ran: Array<{ companyId: string } & NightlyRunResult>;
  filled: Array<{ companyId: string } & SavedHistoryFillResult>;
  skipped: string[];
  failed: Array<{ companyId: string; step: "nightly" | "saved-history"; error: string }>;
};

/**
 * One cron call: for each company with ERP, today's nightly run when it hasn't happened yet
 * (`force` re-runs it), else at most one saved-history build. At most one slow step per call,
 * so a call stays inside the time limit; the cron's later calls continue.
 */
export async function runSalesBudgetNightlyCron(
  options: { force?: boolean; now?: Date } = {},
): Promise<NightlyCronResult> {
  const now = options.now ?? new Date();
  const companies = await prisma.company.findMany({
    where: { erpnextInstances: { some: {} } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const result: NightlyCronResult = {
    companies: companies.length,
    ran: [],
    filled: [],
    skipped: [],
    failed: [],
  };
  let slowStepDone = false;
  for (const { id: companyId } of companies) {
    const sync = await prisma.salesBudgetSalesSync.findUnique({
      where: { companyId },
      select: { runId: true, endMonth: true, lastSyncedAt: true },
    });
    if (options.force || !nightlyRunIsCurrent(sync, now)) {
      if (slowStepDone) {
        result.skipped.push(companyId);
        continue;
      }
      slowStepDone = true;
      try {
        result.ran.push({ companyId, ...(await runNightlySalesBudget(companyId, now)) });
      } catch (error) {
        result.failed.push({
          companyId,
          step: "nightly",
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
    }
    try {
      // Linking to the nightly file is quick; a build is the slow step (none if one already ran).
      const fill = await fillMissingSavedHistory(companyId, {
        maxBuilds: slowStepDone ? 0 : 1,
        now,
      });
      if (fill.filled.some((f) => f.built)) slowStepDone = true;
      if (fill.filled.length > 0 || fill.remaining > 0) result.filled.push({ companyId, ...fill });
    } catch (error) {
      slowStepDone = true;
      result.failed.push({
        companyId,
        step: "saved-history",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}
