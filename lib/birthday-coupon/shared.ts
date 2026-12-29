import { normalizeMerCodeKey } from "@/lib/merchant-allocation";
import { isDmCouponCode, isMerchantTrackingCode } from "@/lib/merchant-dm-sales";
import { isWholesaleTrackingCode } from "@/lib/merchant-wholesale";

export const BIRTHDAY_COUPON_PERCENT = 20;
export const BIRTHDAY_COUPON_VALID_DAYS = 7;
export const BIRTHDAY_SMS_MAX_LENGTH = 480;

const BIRTHDAY_COUPON_PATTERN = /^BDAY[A-Z0-9]{8}$/;

export function isBirthdayCouponCode(code: string): boolean {
  return BIRTHDAY_COUPON_PATTERN.test(code.trim().toUpperCase());
}

/** Sender's personal MER code; falls back to a DM code only when they have no other. */
export function birthdayCouponMerchantCode(couponCodes: string[] | null | undefined): string | null {
  const codes = (couponCodes ?? [])
    .map((code) => normalizeMerCodeKey(code))
    .filter((code): code is string => Boolean(code));
  return codes.find((code) => !isDmCouponCode(code)) ?? codes[0] ?? null;
}

export const BIRTHDAY_COUPON_CODE_PLACEHOLDER = "{{couponCode}}";
export const BIRTHDAY_COUPON_EXPIRY_PLACEHOLDER = "{{expiry}}";

export function birthdayCouponSmsLine(input: {
  code: string;
  merchantCode: string;
  expiresOn: string;
}): string {
  return `Enjoy ${BIRTHDAY_COUPON_PERCENT}% off with code ${input.code}, valid until ${input.expiresOn}. Advisor code: ${input.merchantCode}.`;
}

/** Fill the coupon placeholders, or add the coupon line if the merchant removed it. */
export function applyBirthdayCouponToSms(
  message: string,
  input: { code: string; merchantCode: string; expiresOn: string },
): string {
  const line = birthdayCouponSmsLine(input);
  const template = birthdayCouponSmsLine({
    code: BIRTHDAY_COUPON_CODE_PLACEHOLDER,
    merchantCode: input.merchantCode,
    expiresOn: BIRTHDAY_COUPON_EXPIRY_PLACEHOLDER,
  });
  if (message.includes(template)) return message.replace(template, line);
  if (message.includes(BIRTHDAY_COUPON_CODE_PLACEHOLDER)) {
    return message
      .replaceAll(BIRTHDAY_COUPON_CODE_PLACEHOLDER, input.code)
      .replaceAll(BIRTHDAY_COUPON_EXPIRY_PLACEHOLDER, input.expiresOn);
  }
  return `${message} ${line}`;
}

export function stripBirthdayCouponFromSms(message: string, merchantCode: string): string {
  const template = birthdayCouponSmsLine({
    code: BIRTHDAY_COUPON_CODE_PLACEHOLDER,
    merchantCode,
    expiresOn: BIRTHDAY_COUPON_EXPIRY_PLACEHOLDER,
  });
  if (!message.includes(template)) return message;
  return message.replace(template, "").replace(/ {2,}/g, " ").trim();
}

/** Replace any merchant tracking code on the order with the coupon owner's MER code. */
export function withBirthdayCouponMerchant<T extends { code?: unknown }>(
  discountCodes: T[],
  merchantCode: string,
): Array<T | { code: string; amount: string; type: string }> {
  const kept = discountCodes.filter((row) => {
    const code = row?.code == null ? "" : String(row.code).trim();
    return !isMerchantTrackingCode(code) && !isWholesaleTrackingCode(code);
  });
  return [...kept, { code: merchantCode, amount: "0.00", type: "percentage" }];
}
