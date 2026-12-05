import { NextRequest, NextResponse } from "next/server";

import {
  autoSaveMissingSalesBudgets,
  isLastDayOfColomboMonth,
} from "@/lib/sales-budget/auto-save";

export const dynamic = "force-dynamic";
/** The first save of a month builds the full budget (every merchant / shop), per company. */
export const maxDuration = 800;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Runs daily at 22:30 and 23:00 Colombo (17:00 / 17:30 UTC); acts only on the last day of the
 * month (the second run catches a failed first one). `?force=1` skips the last-day check for
 * testing; it still only saves next month's budget when nobody has saved it.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const force = request.nextUrl.searchParams.get("force") === "1";
  if (!force && !isLastDayOfColomboMonth()) {
    return NextResponse.json({ skipped: "Not the last day of the month (Colombo)." });
  }

  const result = await autoSaveMissingSalesBudgets();
  if (result.failed.length > 0) {
    console.error("Sales budget auto-save failed", result.failed);
  }
  return NextResponse.json(result);
}
