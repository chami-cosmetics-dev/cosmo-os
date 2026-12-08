import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { hasPermission, requireUserContext } from "@/lib/rbac";
import { addMonths, budgetBundleNames } from "@/lib/sales-budget/budget-month";
import { zipFiles } from "@/lib/sales-budget/export-workbook";
import {
  buildAndStoreHistoryFile,
  getStoredHistoryFile,
  readHistoryFileCsv,
} from "@/lib/sales-budget/history-files";
import { loadSalesHistoryBase } from "@/lib/sales-budget/page-data";
import { buildSavedBudgetWorkbook } from "@/lib/sales-budget/saved-budget";
import { getSalesBudgetSalesData } from "@/lib/sales-budget/sales-data";

export const dynamic = "force-dynamic";
/** Only a budget saved before its sales history was stored builds it here (slow). */
export const maxDuration = 800;

const NOT_FOUND = "The saved file could not be found";
/** Streamed in pieces so a large zip isn't one oversized response body. */
const STREAM_CHUNK = 256 * 1024;

/**
 * The saved month's files (Open or Locked): Sales_Budget_<Mon>_<Year>_<Last Updated>.zip with
 * the budget Excel (built from the saved snapshot, never from live data) and the sales history
 * CSV frozen with it at its last save (months before the save month). A budget whose sales
 * history isn't stored yet (the nightly job fills those) gets it built now from the orders and
 * stored, so later downloads are instant and unchanged.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ month: string }> },
) {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context, "purchasing.sales_budget.read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  const companyId = auth.user.companyId;
  if (!companyId) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 },
    );
  }

  const { month } = await params;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ error: "Invalid month" }, { status: 400 });
  }

  try {
    const sales = await getSalesBudgetSalesData(companyId);
    const saved = await buildSavedBudgetWorkbook(companyId, month, sales);
    if (!saved) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });

    const record = await prisma.salesBudgetSnapshot.findUnique({
      where: { companyId_targetMonth: { companyId, targetMonth: month } },
      select: { historyFileId: true },
    });
    let stored = await getStoredHistoryFile(companyId, record?.historyFileId);
    if (!stored) {
      // Not stored yet: build it once now (saves happen in the month before the budget month,
      // so that month is the first excluded) and freeze it with the budget.
      const fileId = await buildAndStoreHistoryFile(
        await loadSalesHistoryBase(companyId, sales),
        addMonths(month, -1),
      );
      await prisma.salesBudgetSnapshot.updateMany({
        where: { companyId, targetMonth: month, historyFileId: record?.historyFileId ?? null },
        data: { historyFileId: fileId },
      });
      const linked = await prisma.salesBudgetSnapshot.findUnique({
        where: { companyId_targetMonth: { companyId, targetMonth: month } },
        select: { historyFileId: true },
      });
      stored = await getStoredHistoryFile(companyId, linked?.historyFileId);
    }
    const csv = stored ? await readHistoryFileCsv(stored) : null;
    if (!csv) throw new Error("Stored sales history is incomplete");

    const names = budgetBundleNames(month, saved.lastUpdatedAt.toISOString());
    const zip = zipFiles([
      { name: names.xlsx, content: saved.buffer },
      { name: names.csv, content: csv },
    ]);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= zip.length) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(zip.subarray(offset, offset + STREAM_CHUNK)));
        offset += STREAM_CHUNK;
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${names.zip}"`,
        "Content-Length": String(zip.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Saved sales budget download failed", error);
    return NextResponse.json(
      { error: "The saved file could not be read. Try again later." },
      { status: 500 },
    );
  }
}
