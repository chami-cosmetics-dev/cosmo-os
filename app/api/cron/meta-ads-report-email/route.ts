import { NextRequest, NextResponse } from "next/server";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { sendScheduledMetaAdsEmails } from "@/lib/meta-ads/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (isVaultOsDeployment()) return NextResponse.json({ skipped: "Meta Ads reports are Cosmo-only" });
  try {
    const results = await sendScheduledMetaAdsEmails();
    const failed = results.some(r => ["failed", "uncertain", "invalid_recipients"].includes(r.status));
    return NextResponse.json({ results }, { status: failed ? 500 : 200 });
  } catch {
    return NextResponse.json({ error: "Meta Ads scheduled email failed. Check the delivery logs." }, { status: 500 });
  }
}
