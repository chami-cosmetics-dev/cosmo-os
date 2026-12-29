import { NextRequest, NextResponse } from "next/server";

import {
  BirthdayCouponError,
  claimBirthdayCoupon,
  getBirthdayCouponConfig,
  releaseBirthdayCoupon,
} from "@/lib/birthday-coupon/service";
import {
  BIRTHDAY_SMS_MAX_LENGTH,
  birthdayCouponMerchantCode,
  applyBirthdayCouponToSms,
  stripBirthdayCouponFromSms,
} from "@/lib/birthday-coupon/shared";
import { isAllocatedOwner } from "@/lib/customer-insight/ownership";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { sendSms } from "@/lib/hutch-sms";
import {
  buildBirthdayWishMessage,
} from "@/lib/page-data/merchant-birthday-wish-message";
import { getMerchantDisplayName } from "@/lib/merchant-groups";
import {
  canAccessMerchantDashboard,
  hasMerchantDashboardAdminView,
} from "@/lib/merchant-role";
import { prisma } from "@/lib/prisma";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { birthdayWishSendSchema } from "@/lib/validation/merchant-dashboard";

export async function POST(request: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context?.user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const roleNames = (context.roleNames ?? []) as string[];
  const allowed =
    canAccessMerchantDashboard(roleNames) ||
    hasPermission(context, "dashboard.merchant_view");
  if (!allowed) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const companyId = context.user.companyId ?? null;
  if (!companyId) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 },
    );
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: context.user.id },
    select: { couponCodes: true, mobile: true },
  });
  const couponCodes = dbUser?.couponCodes ?? null;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = birthdayWishSendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const contact = await prisma.contactMaster.findFirst({
    where: { id: parsed.data.contactId, companyId },
    select: {
      id: true,
      name: true,
      phoneNumber: true,
      assignedMerchant: true,
    },
  });
  if (!contact) {
    return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  const viewerIsAdmin = hasMerchantDashboardAdminView({
    roleNames,
    permissionKeys: context.permissionKeys as string[] | undefined,
  });
  if (
    !viewerIsAdmin &&
    !isAllocatedOwner(
      {
        knownName: context.user.knownName,
        name: context.user.name,
        email: context.user.email,
        roleNames,
        couponCodes,
        permissionKeys: context.permissionKeys as string[] | undefined,
      },
      contact.assignedMerchant,
    )
  ) {
    return NextResponse.json(
      { error: "You can only wish customers allocated to you" },
      { status: 403 },
    );
  }

  const phone = (parsed.data.phoneNumber || contact.phoneNumber || "").trim();
  if (!phone) {
    return NextResponse.json(
      { error: "Contact has no phone number" },
      { status: 400 },
    );
  }

  // One birthday wish per contact phone per calendar year
  const yearStart = new Date(`${new Date().getUTCFullYear()}-01-01T00:00:00.000Z`);
  const phoneTail = phone.replace(/\D/g, "").slice(-9);
  const prior = await prisma.smsLog.findFirst({
    where: {
      companyId,
      phoneNumber: { contains: phoneTail },
      status: "success",
      sentAt: { gte: yearStart },
      OR: [
        { message: { contains: "[BDWISH]" } },
        { message: { contains: "from your cosmetics.lk advisor" } },
      ],
    },
    select: { id: true, sentAt: true },
  });
  if (prior) {
    return NextResponse.json(
      {
        error: "A birthday wish was already sent to this number this year",
        sentAt: prior.sentAt.toISOString(),
      },
      { status: 409 },
    );
  }

  const merchantName = getMerchantDisplayName(context.user);
  const message =
    parsed.data.message?.trim() ||
    buildBirthdayWishMessage({
      customerName: contact.name,
      merchantName,
      merchantMobile: dbUser?.mobile ?? null,
      couponMerchantCode: parsed.data.includeCoupon ? birthdayCouponMerchantCode(couponCodes) : null,
    });

  let finalMessage = message.replace(/\s*\[BDWISH\]\s*/g, " ").trim();

  const senderMerchantCode = birthdayCouponMerchantCode(couponCodes);
  if (!parsed.data.includeCoupon && senderMerchantCode) {
    finalMessage = stripBirthdayCouponFromSms(finalMessage, senderMerchantCode);
  }

  const couponEnabled = getBirthdayCouponConfig() != null;
  if (couponEnabled && !parsed.data.includeCoupon) {
    const sentCoupon = await prisma.birthdayCoupon.findFirst({
      where: { companyId, phoneTail, year: new Date().getUTCFullYear(), sentAt: { not: null } },
      select: { sentAt: true },
    });
    if (sentCoupon?.sentAt) {
      return NextResponse.json(
        { error: "A birthday wish was already sent to this number this year", sentAt: sentCoupon.sentAt.toISOString() },
        { status: 409 },
      );
    }
  }

  let couponId: string | null = null;
  let couponCode: string | null = null;
  if (parsed.data.includeCoupon) {
    const merchantCode = senderMerchantCode;
    if (!merchantCode) {
      return NextResponse.json(
        { error: "Your staff profile needs a MER code to send a birthday coupon" },
        { status: 400 },
      );
    }
    const preview = applyBirthdayCouponToSms(finalMessage, {
      code: "BDAYXXXXXXXX",
      merchantCode,
      expiresOn: "0000-00-00",
    });
    if (preview.length > BIRTHDAY_SMS_MAX_LENGTH) {
      return NextResponse.json(
        { error: `Shorten the message by ${preview.length - BIRTHDAY_SMS_MAX_LENGTH} characters to fit the coupon` },
        { status: 400 },
      );
    }
    try {
      const coupon = await claimBirthdayCoupon({
        companyId,
        merchantId: context.user.id,
        merchantCode,
        contactId: contact.id,
        phoneTail,
      });
      couponId = coupon.id;
      couponCode = coupon.code;
      finalMessage = applyBirthdayCouponToSms(finalMessage, {
        code: coupon.code,
        merchantCode: coupon.merchantCode,
        expiresOn: formatAppIsoDate(coupon.expiresAt),
      });
    } catch (err) {
      if (err instanceof BirthdayCouponError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      console.error("[Birthday coupon] claim failed", err);
      return NextResponse.json({ error: "Failed to create birthday coupon" }, { status: 502 });
    }
  }

  let result: Awaited<ReturnType<typeof sendSms>>;
  try {
    result = await sendSms(companyId, phone, finalMessage, context.user.id);
  } catch (err) {
    if (couponId) await releaseBirthdayCoupon(couponId, false);
    throw err;
  }
  if (couponId) await releaseBirthdayCoupon(couponId, result.success);
  if (!result.success) {
    return NextResponse.json(
      { error: result.message || "Failed to send SMS" },
      { status: 502 },
    );
  }

  return NextResponse.json({
    ok: true,
    contactId: contact.id,
    phoneNumber: phone,
    couponCode,
  });
}
