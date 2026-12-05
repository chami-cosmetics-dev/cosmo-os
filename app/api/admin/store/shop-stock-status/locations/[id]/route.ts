import { NextRequest, NextResponse } from "next/server";

import {
  setShopStockLocationActive,
  updateShopStockLocation,
} from "@/lib/shop-stock-status/location-admin";
import { locationErrorResponse, requireLocationEditor } from "@/lib/shop-stock-status/location-api";
import { readLocationInput } from "@/lib/shop-stock-status/location-rules";

export const dynamic = "force-dynamic";

/** `{ active: boolean }` switches the location on / off; otherwise the body is the edit form. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    if (body && Object.keys(body).length === 1 && typeof body.active === "boolean") {
      return NextResponse.json(await setShopStockLocationActive(editor.companyId, editor.actor, id, body.active));
    }
    const parsed = readLocationInput(body);
    if ("error" in parsed) {
      return NextResponse.json({ error: parsed.error, errors: [parsed.error] }, { status: 400 });
    }
    return NextResponse.json(await updateShopStockLocation(editor.companyId, editor.actor, id, parsed.input));
  } catch (error) {
    return locationErrorResponse(error, "Failed to save the location");
  }
}
