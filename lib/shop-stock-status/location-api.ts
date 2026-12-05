import "server-only";

import { NextResponse } from "next/server";

import { requirePermission } from "@/lib/rbac";
import { ShopStockLocationError, type ShopStockLocationActor } from "@/lib/shop-stock-status/location-admin";

/** The Locations API's permission (every route, read and write). */
export const SHOP_STOCK_LOCATIONS_PERMISSION = "store.shop_stock_locations.manage";

/** The signed-in editor's company + actor, or the refusal to send back. */
export async function requireLocationEditor(): Promise<
  { ok: true; companyId: string; actor: ShopStockLocationActor } | { ok: false; response: NextResponse }
> {
  const auth = await requirePermission(SHOP_STOCK_LOCATIONS_PERMISSION);
  if (!auth.ok) {
    return { ok: false, response: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  }
  const user = auth.context!.user;
  const companyId = user?.companyId ?? null;
  if (!user || !companyId) {
    return {
      ok: false,
      response: NextResponse.json({ error: "No company associated with your account" }, { status: 404 }),
    };
  }
  return { ok: true, companyId, actor: { userId: user.id } };
}

/** A failed change as JSON (validation problems listed in `errors`). */
export function locationErrorResponse(error: unknown, fallback: string): NextResponse {
  if (error instanceof ShopStockLocationError) {
    return NextResponse.json({ error: error.message, errors: error.errors }, { status: error.status });
  }
  console.error(`Shop Stock Status locations: ${fallback}`, error);
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status: 500 });
}
