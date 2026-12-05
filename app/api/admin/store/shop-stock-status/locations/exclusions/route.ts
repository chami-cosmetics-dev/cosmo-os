import { NextRequest, NextResponse } from "next/server";

import { addShopStockExclusion, removeShopStockExclusion } from "@/lib/shop-stock-status/location-admin";
import { locationErrorResponse, requireLocationEditor } from "@/lib/shop-stock-status/location-api";
import { readExclusionPattern } from "@/lib/shop-stock-status/location-rules";

export const dynamic = "force-dynamic";

const INVALID = 'Enter a warehouse name, or a prefix ending in "*" (e.g. "Stores - *").';

async function patternOf(request: NextRequest): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as { pattern?: unknown } | null;
  return readExclusionPattern(body?.pattern);
}

/** `{ pattern }`: excludes a warehouse (or prefix) from the "not on any card" warning. */
export async function POST(request: NextRequest) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  const pattern = await patternOf(request);
  if (!pattern) return NextResponse.json({ error: INVALID }, { status: 400 });
  try {
    return NextResponse.json({ exclusions: await addShopStockExclusion(editor.companyId, editor.actor, pattern) });
  } catch (error) {
    return locationErrorResponse(error, "Failed to add the exclusion");
  }
}

/** `{ pattern }`: removes an exclusion. */
export async function DELETE(request: NextRequest) {
  const editor = await requireLocationEditor();
  if (!editor.ok) return editor.response;
  const pattern = await patternOf(request);
  if (!pattern) return NextResponse.json({ error: INVALID }, { status: 400 });
  try {
    return NextResponse.json({ exclusions: await removeShopStockExclusion(editor.companyId, editor.actor, pattern) });
  } catch (error) {
    return locationErrorResponse(error, "Failed to remove the exclusion");
  }
}
