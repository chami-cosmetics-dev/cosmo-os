import { NextRequest } from "next/server";

import { GET as ordersReport } from "@/app/api/admin/reports/orders/route";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/** Nightly saved copy of the 360-day item report; ?kind=invoice-90 or item-90 builds a 90-day copy. The report route checks CRON_SECRET. */
export function GET(request: NextRequest) {
  const asked = request.nextUrl.searchParams.get("kind");
  const kind = asked === "invoice-90" || asked === "item-90" ? `&kind=${asked}` : "";
  return ordersReport(new NextRequest(new URL(`?source=build${kind}`, request.url), { headers: request.headers }));
}
