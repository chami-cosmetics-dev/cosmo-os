import { NextRequest, NextResponse } from "next/server";

import { hasPermission, requireUserContext } from "@/lib/rbac";
import { loadShopStockStatus } from "@/lib/shop-stock-status/load";
import { buildCompanyWiseLocations } from "@/lib/stock-health/company-wise";

export const dynamic = "force-dynamic";
/** May regenerate the ERP stock report when the cache is cold. */
export const maxDuration = 300;

/**
 * Stock Health → Summary, "Stock Availability Status - Company Wise": the same location rows as the
 * Stock Availability Status mail (same loader, same locations from the database).
 * `?refresh=1` regenerates the ERP stock report (shared with the other Summary cards).
 */
export async function GET(request: NextRequest) {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context, "purchasing.stock_health.read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  const companyId = auth.user.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  try {
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const shopStock = await loadShopStockStatus(companyId, { refresh });
    return NextResponse.json({ fetchedAt: shopStock.fetchedAt, locations: buildCompanyWiseLocations(shopStock) });
  } catch (error) {
    console.error("Stock Health Company Wise failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load Company Wise" },
      { status: 502 },
    );
  }
}
