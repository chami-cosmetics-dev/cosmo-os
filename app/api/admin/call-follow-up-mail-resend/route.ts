import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { resendCallFollowUpMailFromLog } from "@/lib/call-follow-up-mail/send";
import { requireAnyPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";
/** Rebuilds the month's data from Customer Insight. */
export const maxDuration = 300;

const bodySchema = z.object({ logId: z.string().trim().min(1).max(64) });

/** OGF & Daily Sales Logs → Call Follow-up Mail tab: send a logged merchant mail again. */
export async function POST(request: NextRequest) {
  const auth = await requireAnyPermission(["settings.manage", "logs.call_follow_up_mail"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const companyId = auth.context?.user?.companyId;
  if (!companyId) return NextResponse.json({ error: "No company" }, { status: 400 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "logId required" }, { status: 400 });

  try {
    const result = await resendCallFollowUpMailFromLog({ companyId, logId: parsed.data.logId });
    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.error ?? "Resend failed" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, merchantName: result.merchantName });
  } catch (error) {
    console.error("Call Follow-up Mail resend failed:", error);
    return NextResponse.json({ ok: false, message: "Resend failed" }, { status: 500 });
  }
}
