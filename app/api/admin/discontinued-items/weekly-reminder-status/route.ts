import { NextResponse } from "next/server";

import { DISCONTINUED_ITEMS_PERMISSIONS } from "@/lib/discontinued-items/config";
import { loadWeeklyReminderBanner } from "@/lib/discontinued-items/weekly-reminder.server";
import { hasPermission, requireUserContext } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/** Yellow note on the Item Drafting dashboard: Manager (sees every tab) only. */
export async function GET() {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context, DISCONTINUED_ITEMS_PERMISSIONS.manager)) {
    return NextResponse.json({ show: false, message: "" });
  }
  return NextResponse.json(await loadWeeklyReminderBanner());
}
