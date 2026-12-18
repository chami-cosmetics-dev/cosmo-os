import { NextRequest, NextResponse } from "next/server";

import { syncCustomerMap } from "@/lib/customer-map/sync";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Nightly Customer Map snapshot: adds new and changed orders and Adapt history. On Sundays
 * (Sri Lanka time) it does a full pass, which also picks up contact changes and removes
 * sales that no longer exist. `?full=1` forces a full pass. A pass that runs out of time
 * carries on from where it stopped at the next run.
 *
 * `?first=1` (every few minutes) only builds the very first full snapshot: it does nothing
 * once one exists, so a new deployment gets its snapshot without waiting for the night.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sundayInSriLanka = new Date(Date.now() + 5.5 * 3600_000).getUTCDay() === 0;
  const full = request.nextUrl.searchParams.get("full") === "1" || sundayInSriLanka;

  const firstBuildOnly = request.nextUrl.searchParams.get("first") === "1";
  const companies = await prisma.company.findMany({ select: { id: true } });
  const results = [];
  for (const company of companies) {
    if (firstBuildOnly) {
      const state = await prisma.customerMapSyncState.findUnique({ where: { companyId: company.id } });
      if (state?.lastFullBuildAt) continue;
    }
    try {
      results.push({ companyId: company.id, ...(await syncCustomerMap(company.id, { full, budgetMs: 700_000 })) });
    } catch (error) {
      console.error("[customer-map-sync]", company.id, error);
      results.push({ companyId: company.id, status: "error" });
    }
  }
  return NextResponse.json({ ok: results.every((r) => r.status !== "error"), results });
}
