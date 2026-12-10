import { NextRequest } from "next/server";

import { GET as ordersReport } from "@/app/api/admin/reports/orders/route";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/** Nightly saved copy of the 360-day item report; ?kind=invoice-90 builds the Dump 2 copy. The report route checks CRON_SECRET. */
export function GET(request: NextRequest) {
  const kind = request.nextUrl.searchParams.get("kind") === "invoice-90" ? "&kind=invoice-90" : "";
  return ordersReport(new NextRequest(new URL(`?source=build${kind}`, request.url), { headers: request.headers }));
}
