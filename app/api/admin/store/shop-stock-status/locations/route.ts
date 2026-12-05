import { NextRequest, NextResponse } from "next/server";

import {
  createShopStockLocation,
  listShopStockExclusions,
  listShopStockLocationHistory,
  listShopStockLocationRecords,
  listShopStockRopColumnOptions,
} from "@/lib/shop-stock-status/location-admin";
import { locationErrorResponse, requireLocationEditor } from "@/lib/shop-stock-status/location-api";
import { readLocationInput } from "@/lib/shop-stock-status/location-rules";
import { listErpWarehouses } from "@/lib/shop-stock-status/erp-warehouses";

export const dynamic = "force-dynamic";

/** Shop Stock Status → Locations: everything the screen needs. `?refresh=1` re-reads ERP warehouses. */
export async function GET(request: NextRequest) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  try {
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const [locations, ropColumns, erpWarehouses, exclusions, history] = await Promise.all([
      listShopStockLocationRecords(editor.companyId),
      listShopStockRopColumnOptions(editor.companyId),
      listErpWarehouses(editor.companyId, { refresh }),
      listShopStockExclusions(editor.companyId),
      listShopStockLocationHistory(editor.companyId),
    ]);
    return NextResponse.json({ locations, ropColumns, erpWarehouses, exclusions, history });
  } catch (error) {
    return locationErrorResponse(error, "Failed to load locations");
  }
}

/** Adds a location. */
export async function POST(request: NextRequest) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  const parsed = readLocationInput(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error, errors: [parsed.error] }, { status: 400 });
  try {
    return NextResponse.json(await createShopStockLocation(editor.companyId, editor.actor, parsed.input));
  } catch (error) {
    return locationErrorResponse(error, "Failed to add the location");
  }
}
