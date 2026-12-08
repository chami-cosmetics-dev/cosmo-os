import { NextRequest, NextResponse } from "next/server";

import { runSalesBudgetNightlyCron } from "@/lib/sales-budget/nightly-sales";

export const dynamic = "force-dynamic";
/** One slow step per call: a company's nightly run, or one saved budget's sales history. */
export const maxDuration = 800;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Sales Budget nightly data. Runs at 01:30, 01:50 and 02:10 Colombo (20:00 / 20:20 / 20:40
 * UTC): the first call builds today's sales figures + sales history, later calls continue with
 * companies / saved budgets still waiting, and do nothing once all are done. `?force=1` re-runs
 * today's nightly build (e.g. right after a release, or after a correction to a past month).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const force = request.nextUrl.searchParams.get("force") === "1";
  const result = await runSalesBudgetNightlyCron({ force });
  if (result.failed.length > 0) {
    console.error("Sales budget nightly failed", result.failed);
  }
  return NextResponse.json(result);
}
