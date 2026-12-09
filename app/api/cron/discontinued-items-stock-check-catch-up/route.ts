import { NextRequest, NextResponse } from "next/server";

import { getStockCheckReport, runStockCheck } from "@/lib/discontinued-items/stock-check.server";
import { isCatchUpDue } from "@/lib/discontinued-items/stock-check";

export const dynamic = "force-dynamic";
/** When due, the full check: both ERP Item lists, the stock balance and the Stock Ledger. */
export const maxDuration = 300;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Every 10 minutes (vercel.json). Normally one database read and nothing else. Runs the nightly ERP
 * stock check straight away when it has never run (the first run after the deploy) or its last run
 * was not applied yet, so the changes take effect without waiting for 1:00 AM. Same job, same
 * safety: read only on the ERPs, running it twice gives the same result.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const due = isCatchUpDue(await getStockCheckReport());
    if (!due) return NextResponse.json({ ran: false });
    const { rows, holdRows, erpChanges, ...result } = await runStockCheck();
    return NextResponse.json(
      { ran: true, reason: due, ...result, rows: rows.length, holdRows: holdRows?.length ?? 0, erpChanges: erpChanges?.length ?? 0 },
      { status: result.ok ? 200 : 502 },
    );
  } catch (error) {
    console.error("[cron] discontinued-items-stock-check-catch-up failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 500 });
  }
}
