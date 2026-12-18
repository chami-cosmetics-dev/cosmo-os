import { NextRequest, NextResponse } from "next/server";

import { sendScheduledWeeklyReminderForAllCompanies } from "@/lib/discontinued-items/weekly-reminder.server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Item Drafting weekly reminder: every Monday 10:00 AM Asia/Colombo (vercel.json "30 4 * * 1" =
 * Monday 04:30 UTC). Mails what is waiting in Purchasing Approval / Shopify Draft; when both are
 * empty nothing is sent (the dashboard shows a note to managers). At most once per Monday.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const results = await sendScheduledWeeklyReminderForAllCompanies();
  return NextResponse.json({ ok: results.every((r) => r.status !== "failed"), results });
}
