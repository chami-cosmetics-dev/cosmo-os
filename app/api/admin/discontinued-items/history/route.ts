import { NextResponse } from "next/server";

import { DISCONTINUED_ITEMS_PERMISSIONS } from "@/lib/discontinued-items/config";
import { loadDiscontinuedItemsHistory } from "@/lib/discontinued-items/history.server";
import { hasPermission, requireUserContext } from "@/lib/rbac";

export const dynamic = "force-dynamic";
/** Three database reads only. */
export const maxDuration = 60;

/** Manager: the History tab (same data as "Download history"). Read only. */
export async function GET() {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context, DISCONTINUED_ITEMS_PERMISSIONS.manager)) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  try {
    return NextResponse.json(await loadDiscontinuedItemsHistory());
  } catch (error) {
    console.error("Discontinued Items history failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load history" },
      { status: 500 },
    );
  }
}
