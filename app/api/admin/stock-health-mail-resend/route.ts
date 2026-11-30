import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireAnyPermission } from "@/lib/rbac";
import { resendStockHealthSummaryMail } from "@/lib/stock-health/summary-mail";

export const dynamic = "force-dynamic";
/** Regenerates the ERP stock report before sending. */
export const maxDuration = 300;

const bodySchema = z.object({ mailId: z.string().trim().min(1).max(64) });

/** OGF & Sales Logs → Stock Health Mails tab: send a failed mail again (same log row). */
export async function POST(request: NextRequest) {
  const auth = await requireAnyPermission(["settings.manage"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const user = auth.context.user;
  const companyId = user?.companyId;
  if (!user || !companyId) return NextResponse.json({ error: "No company" }, { status: 400 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "mailId required" }, { status: 400 });

  try {
    const result = await resendStockHealthSummaryMail({
      companyId,
      mailId: parsed.data.mailId,
      triggeredBy: user.name?.trim() || user.email || "Unknown user",
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.error ?? "Resend failed" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, note: result.note ?? null });
  } catch (error) {
    console.error("Stock Health mail resend failed:", error);
    return NextResponse.json({ ok: false, message: "Resend failed" }, { status: 500 });
  }
}
