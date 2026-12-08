import { NextRequest } from "next/server";

import { GET as ordersReport } from "@/app/api/admin/reports/orders/route";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/** Nightly saved copy of the 360-day item report. The report route checks CRON_SECRET. */
export function GET(request: NextRequest) {
  return ordersReport(new NextRequest(new URL("?source=build", request.url), { headers: request.headers }));
}
