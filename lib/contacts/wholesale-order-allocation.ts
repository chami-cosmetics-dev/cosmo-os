import {
  WHOLESALE_ASSIGNED_MERCHANT,
  isWholesaleAssignedMerchant,
} from "@/lib/contacts/staff-sales-allocation";
import { isWholesaleTrackingCode, orderIsWholesale } from "@/lib/merchant-wholesale";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { parseShopifyDiscountCodes } from "@/lib/shopify-discount-codes";

function payloadRecords(rawPayload: unknown): Record<string, unknown>[] {
  if (rawPayload == null || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    return [];
  }
  const root = rawPayload as Record<string, unknown>;
  const records = [root];
  if (root.data != null && typeof root.data === "object" && !Array.isArray(root.data)) {
    records.push(root.data as Record<string, unknown>);
  }
  return records;
}

function payloadCouponCodes(rawPayload: unknown): string[] {
  const codes: string[] = [];
  for (const payload of payloadRecords(rawPayload)) {
    codes.push(
      ...parseShopifyDiscountCodes(payload.discount_codes).map((entry) => entry.code),
      ...parseShopifyDiscountCodes(payload.discountCodes).map((entry) => entry.code),
    );
    for (const key of [
      "merchant_coupon_code",
      "custom_merchant_coupon_code",
      "coupon_code",
      "custom_coupon_code",
    ]) {
      const value = payload[key];
      if (typeof value === "string" && value.trim() && value.trim().toLowerCase() !== "none") {
        codes.push(value.trim());
      }
    }
  }
  return codes;
}

/** Coupon strings from stored discount JSON, ERP merchant coupon, and the preferred tracking code. */
export function couponCodesForWholesaleCheck(input: {
  sourceName?: string | null;
  discountCodes?: unknown;
  rawPayload?: unknown;
  merchantCouponCode?: string | null;
}): string[] {
  const codes = [
    ...parseShopifyDiscountCodes(input.discountCodes).map((entry) => entry.code),
    ...payloadCouponCodes(input.rawPayload),
  ];
  const tracking = getMerchantCouponCode({
    sourceName: input.sourceName,
    discountCodes: input.discountCodes,
    rawPayload: input.rawPayload,
  });
  if (tracking) {
    codes.push(...tracking.split(",").map((code) => code.trim()).filter(Boolean));
  }
  const merchantCoupon = input.merchantCouponCode?.trim();
  if (merchantCoupon) codes.push(merchantCoupon);
  return codes;
}

/** True when the order used a WH## merchant coupon. */
export function orderUsesWholesaleCoupon(input: {
  sourceName?: string | null;
  discountCodes?: unknown;
  rawPayload?: unknown;
  merchantCouponCode?: string | null;
}): boolean {
  const codes = couponCodesForWholesaleCheck(input);
  return orderIsWholesale(codes) || codes.some((code) => isWholesaleTrackingCode(code));
}

/**
 * WH orders move the contact into the WholeSale allocation bucket.
 * Returns the stored label to write, or null when already WholeSale.
 */
export function resolveWholesaleContactAllocation(
  assignedMerchant: string | null | undefined,
): string | null {
  if (isWholesaleAssignedMerchant(assignedMerchant)) return null;
  return WHOLESALE_ASSIGNED_MERCHANT;
}
