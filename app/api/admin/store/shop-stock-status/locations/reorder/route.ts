import { NextRequest, NextResponse } from "next/server";

import { reorderShopStockLocations } from "@/lib/shop-stock-status/location-admin";
import { locationErrorResponse, requireLocationEditor } from "@/lib/shop-stock-status/location-api";

export const dynamic = "force-dynamic";

/** `{ ids }`: every location id, in the new display (card) order. */
export async function POST(request: NextRequest) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) && body.ids.every((id) => typeof id === "string") ? (body.ids as string[]) : null;
  if (!ids) return NextResponse.json({ error: "Invalid order" }, { status: 400 });
  try {
    return NextResponse.json(await reorderShopStockLocations(editor.companyId, editor.actor, ids));
  } catch (error) {
    return locationErrorResponse(error, "Failed to reorder the locations");
  }
}
