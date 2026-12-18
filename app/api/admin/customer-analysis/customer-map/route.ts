import { NextResponse } from "next/server";

import { requireCustomerMapAccess } from "@/lib/customer-map/access";
import { loadCustomerMapAuto } from "@/lib/customer-map/snapshot";
import { parseCustomerMapFilters } from "@/lib/customer-map/params";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const access = await requireCustomerMapAccess();
  if (!access.ok) return access.response;

  const filters = parseCustomerMapFilters(new URL(request.url).searchParams);
  if ("error" in filters) {
    return NextResponse.json({ error: filters.error }, { status: 400 });
  }

  const result = await loadCustomerMapAuto(access.companyId, filters);
  return NextResponse.json({ filters, ...result });
}
