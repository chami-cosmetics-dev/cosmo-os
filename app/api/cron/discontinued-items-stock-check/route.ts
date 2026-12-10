import { NextRequest, NextResponse } from "next/server";

import { runStockCheck } from "@/lib/discontinued-items/stock-check.server";

export const dynamic = "force-dynamic";
/** Reads both ERP Item lists, the stock balance and the Stock Ledger. */
export const maxDuration = 300;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Nightly ERP stock check, 1:00 AM Asia/Colombo (vercel.json "30 19 * * *", UTC — change the time
 * there). Read only on ERP 1 / ERP 2; it applies the changes (there is no report-only switch).
 * An ERP that cannot be read changes nothing (managers are notified; it runs again next night).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { rows, ...result } = await runStockCheck();
    return NextResponse.json({ ...result, rows: rows.length }, { status: result.ok ? 200 : 502 });
  } catch (error) {
    console.error("[cron] discontinued-items-stock-check failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 500 });
  }
}
