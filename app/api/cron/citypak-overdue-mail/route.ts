import { NextRequest, NextResponse } from "next/server";

import { sendPendingCitypakOverdueMails } from "@/lib/citypak-overdue/mail";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const pending = await prisma.citypakOverdueUpdate.findMany({
    where: { sentAt: null },
    distinct: ["companyId"],
    select: { companyId: true },
  });
  const results = [];
  for (const { companyId } of pending) {
    results.push({ companyId, mails: await sendPendingCitypakOverdueMails(companyId) });
  }
  const ok = results.every((r) => r.mails.every((m) => m.status !== "failed"));
  return NextResponse.json({ ok, results }, { status: ok ? 200 : 500 });
}
