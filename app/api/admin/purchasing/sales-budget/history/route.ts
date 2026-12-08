import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { hasPermission, requireUserContext } from "@/lib/rbac";
import {
  DUMP_HAS_MORE_HEADER,
  DUMP_NEXT_CURSOR_HEADER,
  DUMP_PAGE_CONTACTS_HEADER,
  DUMP_TOTAL_HEADER,
  dumpExposeHeaders,
} from "@/lib/reports/dump-download";
import { budgetFileName, budgetTargetMonth, colomboMonth } from "@/lib/sales-budget/budget-month";
import { getStoredHistoryFile, readHistoryFilePart } from "@/lib/sales-budget/history-files";

export const dynamic = "force-dynamic";

const NOT_READY =
  "The sales history is prepared overnight (around 1:30 am) and isn't ready yet. Please try again later.";

/**
 * The live screen's sales history: every sales line behind today's Highest Sale Qty (completed
 * months, up to the end of last month), from tonight's nightly run. Served one stored part per
 * request, with the dump reports' paging headers (DumpDownloadButton joins the parts):
 * `?after=<part>` for the next part, `header=0` on continuation pages.
 */
export async function GET(request: NextRequest) {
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

  const now = new Date();
  // Continuation pages name the file they started with ("<fileId>:<part>"), so a nightly run
  // finishing mid-download never mixes two files.
  const after = request.nextUrl.searchParams.get("after")?.trim() ?? "";
  let fileId: string | null | undefined;
  let part = 0;
  if (after) {
    const match = /^([A-Za-z0-9_-]+):(\d+)$/.exec(after);
    if (!match) return NextResponse.json({ error: "Invalid page" }, { status: 400 });
    fileId = match[1];
    part = Number(match[2]);
  } else {
    const sync = await prisma.salesBudgetSalesSync.findUnique({
      where: { companyId },
      select: { endMonth: true, historyFileId: true },
    });
    fileId = sync?.endMonth === colomboMonth(now) ? sync.historyFileId : null;
  }
  const file = await getStoredHistoryFile(companyId, fileId);
  if (!file) {
    return NextResponse.json(
      { error: after ? "The sales history was replaced while downloading. Please try again." : NOT_READY },
      { status: 409 },
    );
  }
  if (part >= file.partCount) {
    return NextResponse.json({ error: "Invalid page" }, { status: 400 });
  }
  const page = await readHistoryFilePart(file.id, part);
  if (!page) {
    return NextResponse.json(
      { error: "The sales history was replaced while downloading. Please try again." },
      { status: 409 },
    );
  }

  const hasMore = part + 1 < file.partCount;
  const fileName = budgetFileName(budgetTargetMonth(now), file.createdAt.toISOString(), {
    prefix: "Sales_History",
    ext: "csv",
  });
  return new NextResponse(page.text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      [DUMP_TOTAL_HEADER]: String(file.rowCount),
      [DUMP_HAS_MORE_HEADER]: hasMore ? "1" : "0",
      [DUMP_NEXT_CURSOR_HEADER]: hasMore ? `${file.id}:${part + 1}` : "",
      [DUMP_PAGE_CONTACTS_HEADER]: String(page.rowCount),
      "Access-Control-Expose-Headers": dumpExposeHeaders(),
    },
  });
}
