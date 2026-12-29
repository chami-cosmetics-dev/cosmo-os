import { describe, expect, it } from "vitest";

import { buildBirthdayWishMessage } from "@/lib/page-data/merchant-birthday-wish-message";
import {
  applyBirthdayCouponToSms,
  BIRTHDAY_SMS_MAX_LENGTH,
  birthdayCouponMerchantCode,
  stripBirthdayCouponFromSms,
  isBirthdayCouponCode,
  withBirthdayCouponMerchant,
} from "@/lib/birthday-coupon/shared";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { getDiscountCouponCode } from "@/lib/shopify-discount-codes";

describe("birthday coupon", () => {
  it("recognises only generated codes", () => {
    expect(isBirthdayCouponCode("bdayab23cd45")).toBe(true);
    expect(isBirthdayCouponCode("BDAY20")).toBe(false);
  });

  it("prefers the sender's personal MER code", () => {
    expect(birthdayCouponMerchantCode(["MER115", "MER107-Dulshi"])).toBe("MER107");
    expect(birthdayCouponMerchantCode(["WH1"])).toBeNull();
  });

  it("shows the 20% discount in the SMS and fills in the code", () => {
    const draft = buildBirthdayWishMessage({
      customerName: "H.A.T.R. PRIYADARSHANI",
      merchantName: "Dulshi",
      merchantMobile: "0762495567",
      couponMerchantCode: "MER107",
    });
    expect(draft).toContain("Enjoy 20% off");
    const coupon = { code: "BDAYAB23CD45", merchantCode: "MER107", expiresOn: "2027-01-05" };
    const sent = applyBirthdayCouponToSms(draft, coupon);
    expect(sent).toContain("Enjoy 20% off with code BDAYAB23CD45, valid until 2027-01-05.");
    expect(sent).not.toContain("{{");
    expect(sent.length).toBeLessThanOrEqual(BIRTHDAY_SMS_MAX_LENGTH);
    expect(stripBirthdayCouponFromSms(draft, "MER107")).not.toContain("20%");
    expect(applyBirthdayCouponToSms("Happy Birthday!", coupon)).toContain("BDAYAB23CD45");
  });

  it("credits the coupon owner over any other merchant code", () => {
    const codes = withBirthdayCouponMerchant(
      [
        { code: "MER90", amount: "0.00" },
        { code: "BDAYAB23CD45", amount: "500.00" },
        { code: "FREESP", amount: "0.00" },
      ],
      "MER107",
    );
    expect(codes.map((row) => row.code)).toEqual(["BDAYAB23CD45", "FREESP", "MER107"]);
    expect(getMerchantCouponCode({ sourceName: "web", discountCodes: codes, rawPayload: null })).toBe("MER107");
    expect(getDiscountCouponCode(codes)).toBe("BDAYAB23CD45");
  });
});
