import "server-only";

import { gunzipSync, gzipSync } from "node:zlib";

import { prisma } from "@/lib/prisma";
import type { SalesHistoryBase } from "@/lib/sales-budget/page-data";
import { buildSalesHistoryRows, salesHistoryCsvParts } from "@/lib/sales-budget/sales-history";

/**
 * Stored Sales Budget sales history CSVs (SalesBudgetHistoryFile): built once (nightly, or for
 * a saved budget that has none), kept as gzip parts, then only read. A saved budget points at
 * the file frozen with it, so its download never changes.
 */

/** Data rows per stored part (also one page of the paged download). */
export const SALES_HISTORY_PART_ROWS = 20_000;

/**
 * Builds the sales history for months before `endMonth` and stores it. Returns the file id.
 * The file is marked complete only after every part is written; a failed build is removed.
 */
export async function buildAndStoreHistoryFile(
  base: SalesHistoryBase,
  endMonth: string,
): Promise<string> {
  const rows = await buildSalesHistoryRows(base, endMonth);
  const parts = salesHistoryCsvParts(rows, SALES_HISTORY_PART_ROWS);
  const file = await prisma.salesBudgetHistoryFile.create({
    data: { companyId: base.companyId, endMonth },
    select: { id: true },
  });
  try {
    for (const [part, { text, rowCount }] of parts.entries()) {
      await prisma.salesBudgetHistoryFilePart.create({
        data: {
          fileId: file.id,
          part,
          rowCount,
          data: new Uint8Array(gzipSync(Buffer.from(text, "utf8"))),
        },
      });
    }
    await prisma.salesBudgetHistoryFile.update({
      where: { id: file.id },
      data: { rowCount: rows.length, partCount: parts.length, complete: true },
    });
    return file.id;
  } catch (error) {
    await prisma.salesBudgetHistoryFile.delete({ where: { id: file.id } }).catch(() => undefined);
    throw error;
  }
}

export type StoredHistoryFile = {
  id: string;
  endMonth: string;
  rowCount: number;
  partCount: number;
  createdAt: Date;
};

/** A complete stored file of the company, or null. */
export async function getStoredHistoryFile(
  companyId: string,
  fileId: string | null | undefined,
): Promise<StoredHistoryFile | null> {
  if (!fileId) return null;
  return prisma.salesBudgetHistoryFile.findFirst({
    where: { id: fileId, companyId, complete: true },
    select: { id: true, endMonth: true, rowCount: true, partCount: true, createdAt: true },
  });
}

/** One part's CSV text (part 0 includes the BOM + header row). */
export async function readHistoryFilePart(
  fileId: string,
  part: number,
): Promise<{ text: string; rowCount: number } | null> {
  const row = await prisma.salesBudgetHistoryFilePart.findUnique({
    where: { fileId_part: { fileId, part } },
    select: { data: true, rowCount: true },
  });
  if (!row) return null;
  return { text: gunzipSync(Buffer.from(row.data)).toString("utf8"), rowCount: row.rowCount };
}

/** The whole stored CSV (every part, in order). Null when a part is missing. */
export async function readHistoryFileCsv(file: StoredHistoryFile): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  for (let part = 0; part < file.partCount; part += 1) {
    const row = await prisma.salesBudgetHistoryFilePart.findUnique({
      where: { fileId_part: { fileId: file.id, part } },
      select: { data: true },
    });
    if (!row) return null;
    chunks.push(gunzipSync(Buffer.from(row.data)));
  }
  return Buffer.concat(chunks);
}

/**
 * Removes the company's stored files nothing uses: not a saved budget's, not the live nightly
 * run's, not `keep`. Only files over an hour old go, so a build in progress, or a file a save
 * is linking right now, is never removed. Returns how many were removed.
 */
export async function removeUnusedHistoryFiles(
  companyId: string,
  keep: string[] = [],
): Promise<number> {
  const sync = await prisma.salesBudgetSalesSync.findUnique({
    where: { companyId },
    select: { historyFileId: true },
  });
  const keepIds = [...keep, ...(sync?.historyFileId ? [sync.historyFileId] : [])];
  const { count } = await prisma.salesBudgetHistoryFile.deleteMany({
    where: {
      companyId,
      id: { notIn: keepIds },
      snapshots: { none: {} },
      createdAt: { lt: new Date(Date.now() - 60 * 60 * 1000) },
    },
  });
  return count;
}
