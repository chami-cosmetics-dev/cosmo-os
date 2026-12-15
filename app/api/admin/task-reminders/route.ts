import { NextResponse } from "next/server";

import { fetchTaskReminders } from "@/lib/task-reminders";
import { getCurrentUserContext } from "@/lib/rbac";
import { timedReport } from "@/lib/reports/time-report";

export const dynamic = "force-dynamic";

async function handleGet() {
  const context = await getCurrentUserContext();
  const companyId = context?.user?.companyId;
  if (!context?.user?.id || !companyId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const result = await fetchTaskReminders(companyId, {
    permissionKeys: (context.permissionKeys ?? []) as string[],
    roleNames: (context.roleNames ?? []) as string[],
    userId: context.user.id,
  });

  return NextResponse.json(result);
}

export const GET = timedReport("task-reminders", handleGet, { logQuery: false });
