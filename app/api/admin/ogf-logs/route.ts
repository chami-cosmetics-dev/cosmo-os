import { NextRequest, NextResponse } from "next/server";

import { loadCallFollowUpMailLogPage } from "@/lib/call-follow-up-mail/log-groups";
import {
  clampPage,
  nightlyLogsQuerySchema,
  type DailySalesSmsLogDto,
  type NightlyLogsPagination,
  type OgfEmailLogDto,
} from "@/lib/nightly-logs";
import { prisma } from "@/lib/prisma";
import { hasPermission, requireAnyPermission } from "@/lib/rbac";
import { loadStockHealthMailLogPage } from "@/lib/stock-health/mail-logs";

export async function GET(request: NextRequest) {
  const auth = await requireAnyPermission(["settings.manage", "logs.call_follow_up_mail"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const companyId = auth.context?.user?.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company" }, { status: 400 });
  }

  const parsed = nightlyLogsQuerySchema.safeParse({
    kind: request.nextUrl.searchParams.get("kind") ?? undefined,
    page: request.nextUrl.searchParams.get("page") ?? undefined,
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
    type: request.nextUrl.searchParams.get("type") ?? undefined,
    mail: request.nextUrl.searchParams.get("mail") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid query" },
      { status: 400 },
    );
  }

  const { kind, limit } = parsed.data;
  // logs.call_follow_up_mail alone may read only the Call Follow-up Mail log.
  if (kind !== "call_follow_up" && !hasPermission(auth.context, "settings.manage")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  let page = parsed.data.page;

  if (kind === "call_follow_up") {
    // One entry per mail, with its attempt history (cron tries + Resends).
    const { logs, pagination } = await loadCallFollowUpMailLogPage(companyId, parsed.data.type, page, limit);
    return NextResponse.json({ kind, logs, pagination });
  }

  if (kind === "stock_health") {
    const { logs, pagination, summary } = await loadStockHealthMailLogPage(companyId, page, limit, parsed.data.mail);
    return NextResponse.json({ kind, logs, pagination, summary });
  }

  if (kind === "sms") {
    const total = await prisma.dailySalesSmsSendLog.count({
      where: { companyId },
    });
    page = clampPage(page, limit, total);
    const rows = await prisma.dailySalesSmsSendLog.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    });

    const logs: DailySalesSmsLogDto[] = rows.map((row) => ({
      id: row.id,
      reportDate: row.reportDate,
      status: row.status,
      source: row.source,
      errorSummary: row.errorSummary,
      recipients: row.recipients,
      recipientCount: row.recipientCount,
      createdAt: row.createdAt.toISOString(),
    }));

    const pagination: NightlyLogsPagination = { page, limit, total };
    return NextResponse.json({ kind, logs, pagination });
  }

  const total = await prisma.ogfEmailLog.count({ where: { companyId } });
  page = clampPage(page, limit, total);
  const rows = await prisma.ogfEmailLog.findMany({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });

  const logs: OgfEmailLogDto[] = rows.map((row) => ({
    id: row.id,
    batchCode: row.batchCode,
    orderCount: row.orderCount,
    emailTo: row.emailTo,
    status: row.status,
    errorMessage: row.errorMessage,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
  }));

  const pagination: NightlyLogsPagination = { page, limit, total };
  return NextResponse.json({ kind, logs, pagination });
}
