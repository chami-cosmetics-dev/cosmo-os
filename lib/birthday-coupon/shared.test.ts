import { describe, expect, it } from "vitest";

import {
  birthdayCouponMerchantCode,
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
