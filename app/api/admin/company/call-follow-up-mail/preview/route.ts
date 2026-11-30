import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CallFollowUpInputError, previewCallFollowUpMail } from "@/lib/call-follow-up-mail/send";
import { prisma } from "@/lib/prisma";
import { requireAnyPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";
/** Loads the whole month from Customer Insight. */
export const maxDuration = 300;

const bodySchema = z.object({
  merchantKey: z.string().trim().min(1).max(120),
  purchaseMonth: z.string().trim().max(7),
  sendTest: z.boolean().optional().default(false),
});

/** Preview / Send test email for the selected merchant (or the summary mail). Test mail goes only to the logged-in user. */
export async function POST(request: NextRequest) {
  const auth = await requireAnyPermission([
    "settings.email_templates",
    "settings.call_follow_up_mail",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const companyId = auth.context!.user!.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten() }, { status: 400 });
  }

  let testRecipient: string | null = null;
  if (parsed.data.sendTest) {
    const user = await prisma.user.findUnique({
      where: { id: auth.context!.user!.id },
      select: { email: true },
    });
    testRecipient = user?.email?.trim().toLowerCase() || null;
    if (!testRecipient) {
      return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });
    }
  }

  try {
    const { mail, test, noCustomers } = await previewCallFollowUpMail({
      companyId,
      merchantKey: parsed.data.merchantKey,
      purchaseMonth: parsed.data.purchaseMonth,
      testRecipient,
    });
    // Zero Grand Total: nothing previewed or sent, just the message.
    if (!mail) return NextResponse.json({ noCustomers: noCustomers ?? "No customers in the selected month." });
    if (test && !test.ok) {
      return NextResponse.json({ error: test.error ?? "Failed to send test email" }, { status: 502 });
    }
    return NextResponse.json({
      merchantName: mail.merchantName,
      group: mail.group,
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      html: mail.html,
      // Summary mail: no summary table counts / Excel (null).
      counts: mail.summary?.counts ?? [],
      grandTotal: mail.summary?.grandTotal ?? null,
      followUpCount: mail.summary?.followUpRows.length ?? null,
      attachmentName: mail.attachment?.fileName ?? null,
      // Excel preview on the card: its rows + the exact file the mail attaches.
      excelColumns: !mail.summary
        ? []
        : mail.summary.kind === "category"
          ? ["Contact Number", "Category"]
          : ["Contact Number", "Status"],
      excelRows: mail.summary?.followUpRows ?? [],
      attachmentBase64: mail.attachment?.contentBase64 ?? null,
      testSentTo: test?.ok ? testRecipient : null,
    });
  } catch (error) {
    if (error instanceof CallFollowUpInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Call Follow-up Mail preview failed:", error);
    return NextResponse.json({ error: "Preview failed" }, { status: 500 });
  }
}
