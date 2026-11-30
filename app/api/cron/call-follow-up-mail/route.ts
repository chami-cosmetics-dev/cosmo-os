import { NextRequest, NextResponse } from "next/server";

import { runDueCallFollowUpFollowUps } from "@/lib/call-follow-up-mail/follow-up";
import { runCallFollowUpMailForCompany } from "@/lib/call-follow-up-mail/send";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Call Follow-up Mail. Runs every 5 minutes (one cheap query when nothing is due); sends only for
 * companies that are Enabled, whose Sending date is today and whose Send time has passed
 * (Asia/Colombo). Merchants already sent for that sending date + month are skipped, so later
 * runs only retry failed mails (max 3 attempts each).
 * Also sends due follow-ups: runs saved with "Send follow-up mail" ticked, N days after the run's
 * earliest successful send, from the run's send time (independent of the current card settings).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const todayYmd = formatAppIsoDate(now);
  const configs = await prisma.callFollowUpMailConfig.findMany({
    where: { enabled: true, sendingDate: todayYmd },
    select: { companyId: true },
  });

  const results = [];
  for (const config of configs) {
    try {
      results.push(await runCallFollowUpMailForCompany({ companyId: config.companyId, now }));
    } catch (error) {
      console.error("Call Follow-up Mail cron failed for company", config.companyId, error);
      results.push({ companyId: config.companyId, status: "error" as const });
    }
  }

  let followUps: Awaited<ReturnType<typeof runDueCallFollowUpFollowUps>> = [];
  try {
    followUps = await runDueCallFollowUpFollowUps(now);
  } catch (error) {
    console.error("Call Follow-up Mail follow-up cron failed", error);
  }

  return NextResponse.json({ ok: true, todayYmd, processed: configs.length, results, followUps });
}
