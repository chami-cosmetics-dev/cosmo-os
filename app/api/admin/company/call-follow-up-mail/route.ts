import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit-log";
import { isValidMonth, isValidYmd } from "@/lib/call-follow-up-mail/calc";
import {
  getCallFollowUpMailConfig,
  isValidSendTime,
  loadCallFollowUpMerchants,
  upsertCallFollowUpMailConfig,
} from "@/lib/call-follow-up-mail/send";
import { parseEmailAddressList } from "@/lib/email-templates/render";
import { requireAnyPermission } from "@/lib/rbac";
import { emailSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const putSchema = z.object({
  enabled: z.boolean(),
  sendingDate: z.string().max(10).nullable(),
  purchaseMonth: z.string().max(7).nullable(),
  merchantEmails: z.record(z.string().max(120), z.string().max(254)),
  ccOnline: z.string().max(2000),
  ccShop: z.string().max(2000),
  fixedEmail: z.string().max(2000),
  fixedCc: z.string().max(2000),
  sendTime: z.string().max(5).nullable(),
  followUpEnabled: z.boolean().optional().default(false),
  followUpDays: z.number().int().min(1).max(365).optional().default(14),
});

async function resolveContext() {
  const auth = await requireAnyPermission([
    "settings.email_templates",
    "settings.call_follow_up_mail",
  ]);
  if (!auth.ok) {
    return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  }
  const companyId = auth.context!.user!.companyId;
  if (!companyId) {
    return {
      error: NextResponse.json({ error: "No company associated with your account" }, { status: 404 }),
    };
  }
  return { companyId, userId: auth.context!.user!.id };
}

async function buildResponse(companyId: string) {
  const [config, { merchants }] = await Promise.all([
    getCallFollowUpMailConfig(companyId),
    loadCallFollowUpMerchants(companyId),
  ]);
  return { ...config, merchants };
}

export async function GET() {
  const ctx = await resolveContext();
  if ("error" in ctx) return ctx.error;
  return NextResponse.json(await buildResponse(ctx.companyId));
}

function invalidEmails(list: string): string[] {
  return list
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !emailSchema.safeParse(s.toLowerCase()).success);
}

export async function PUT(request: NextRequest) {
  const ctx = await resolveContext();
  if ("error" in ctx) return ctx.error;

  const body = await request.json().catch(() => null);
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten() }, { status: 400 });
  }
  const data = parsed.data;

  const sendingDate = data.sendingDate?.trim() || null;
  const purchaseMonth = data.purchaseMonth?.trim() || null;
  if (sendingDate && !isValidYmd(sendingDate)) {
    return NextResponse.json({ error: "Sending date is not a valid date." }, { status: 400 });
  }
  if (purchaseMonth && !isValidMonth(purchaseMonth)) {
    return NextResponse.json({ error: "Last purchase month is not a valid month." }, { status: 400 });
  }
  const sendTime = data.sendTime?.trim() || null;
  if (sendTime && !isValidSendTime(sendTime)) {
    return NextResponse.json({ error: "Send time is not a valid time." }, { status: 400 });
  }
  if (data.enabled && (!sendingDate || !purchaseMonth || !sendTime)) {
    return NextResponse.json(
      { error: "Set the Sending date, Send time and Last purchase month before enabling." },
      { status: 400 }
    );
  }

  const { merchants } = await loadCallFollowUpMerchants(ctx.companyId);
  const nameByKey = new Map(merchants.map((m) => [m.key, m.name]));
  const merchantEmails: Record<string, string> = {};
  const badMerchantEmails: string[] = [];
  for (const [key, raw] of Object.entries(data.merchantEmails)) {
    const email = raw.trim().toLowerCase();
    if (!email || !nameByKey.has(key)) continue;
    if (!emailSchema.safeParse(email).success) {
      badMerchantEmails.push(`${nameByKey.get(key)}: ${raw.trim()}`);
      continue;
    }
    merchantEmails[key] = email;
  }
  if (badMerchantEmails.length > 0) {
    return NextResponse.json(
      { error: `Invalid merchant email(s): ${badMerchantEmails.slice(0, 5).join("; ")}` },
      { status: 400 }
    );
  }

  const badCc = [
    ...invalidEmails(data.ccOnline),
    ...invalidEmails(data.ccShop),
    ...invalidEmails(data.fixedCc),
  ];
  if (badCc.length > 0) {
    return NextResponse.json({ error: `Invalid CC email(s): ${badCc.slice(0, 5).join(", ")}` }, { status: 400 });
  }
  const badFixedTo = invalidEmails(data.fixedEmail);
  if (badFixedTo.length > 0) {
    return NextResponse.json(
      { error: `Invalid fixed mail To email(s): ${badFixedTo.slice(0, 5).join(", ")}` },
      { status: 400 }
    );
  }

  const config = {
    enabled: data.enabled,
    sendingDate,
    purchaseMonth,
    sendTime,
    merchantEmails,
    ccOnline: parseEmailAddressList(data.ccOnline).join(", "),
    ccShop: parseEmailAddressList(data.ccShop).join(", "),
    fixedEmail: parseEmailAddressList(data.fixedEmail).join(", "),
    fixedCc: parseEmailAddressList(data.fixedCc).join(", "),
    followUpEnabled: data.followUpEnabled,
    followUpDays: data.followUpDays,
  };
  await upsertCallFollowUpMailConfig(ctx.companyId, config);

  await writeAuditLog({
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: "setting_updated",
    module: "settings",
    entityType: "CallFollowUpMailConfig",
    entityId: ctx.companyId,
    summary: `Updated Call Follow-up Mail settings (enabled=${config.enabled}, sending ${
      config.sendingDate ?? "—"
    }, month ${config.purchaseMonth ?? "—"}, ${Object.keys(merchantEmails).length} merchant email(s))`,
    afterData: config,
  });

  return NextResponse.json(await buildResponse(ctx.companyId));
}
