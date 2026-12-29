import { isBirthdayCouponCode, withBirthdayCouponMerchant } from "@/lib/birthday-coupon/shared";
import { prisma } from "@/lib/prisma";

/** Find the birthday coupon on an order and credit its sender. Null when none applies. */
export async function applyBirthdayCouponMerchant<T extends { code?: unknown }>(
  companyId: string,
  discountCodes: T[] | null | undefined,
) {
  if (!Array.isArray(discountCodes)) return null;
  const codes = discountCodes
    .map((row) => (row?.code == null ? "" : String(row.code).trim().toUpperCase()))
    .filter(isBirthdayCouponCode);
  if (codes.length === 0) return null;

  const coupon = await prisma.birthdayCoupon.findFirst({
    where: { companyId, code: { in: codes } },
    select: { merchantId: true, merchantCode: true, merchant: { select: { companyId: true } } },
  });
  if (!coupon) return null;

  return {
    merchantId: coupon.merchant?.companyId === companyId ? coupon.merchantId : null,
    discountCodes: withBirthdayCouponMerchant(discountCodes, coupon.merchantCode),
  };
}
