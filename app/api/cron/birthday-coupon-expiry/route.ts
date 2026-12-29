import { NextRequest, NextResponse } from "next/server";

import { expireBirthdayCoupons, getBirthdayCouponConfig } from "@/lib/birthday-coupon/service";

export const maxDuration = 60;

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!getBirthdayCouponConfig()) {
    return NextResponse.json({ skipped: true });
  }
  const result = await expireBirthdayCoupons();
  return NextResponse.json(result, { status: result.failed > 0 ? 500 : 200 });
}
