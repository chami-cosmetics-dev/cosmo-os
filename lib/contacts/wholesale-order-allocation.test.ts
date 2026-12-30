import { describe, expect, it } from "vitest";

import {
  couponCodesForWholesaleCheck,
  orderUsesWholesaleCoupon,
  resolveWholesaleContactAllocation,
} from "@/lib/contacts/wholesale-order-allocation";

describe("wholesale order contact allocation", () => {
  it("detects WH coupons on Shopify discount codes", () => {
    expect(
      orderUsesWholesaleCoupon({
        sourceName: "web",
        discountCodes: [{ code: "WH56", amount: "0" }, { code: "SV20", amount: "100" }],
      }),
    ).toBe(true);
  });

  it("detects WH merchant coupon on ERP invoices", () => {
    expect(
      orderUsesWholesaleCoupon({
        sourceName: "erpnext-pos",
        merchantCouponCode: "WH-1",
      }),
    ).toBe(true);
  });

  it("detects WH coupons stored only on the Shopify payload", () => {
    expect(
      orderUsesWholesaleCoupon({
        sourceName: "web",
        discountCodes: null,
        rawPayload: { discount_codes: [{ code: "WH36", amount: "0.00" }] },
      }),
    ).toBe(true);
  });

  it("ignores personal MER coupons", () => {
    expect(
      orderUsesWholesaleCoupon({
        sourceName: "web",
        discountCodes: [{ code: "MER102", amount: "0" }],
      }),
    ).toBe(false);
  });

  it("collects tracking codes from discount JSON", () => {
    expect(
      couponCodesForWholesaleCheck({
        sourceName: "web",
        discountCodes: [{ code: "WH99", amount: 0 }],
      }),
    ).toEqual(expect.arrayContaining(["WH99"]));
  });

  it("overwrites an existing merchant allocation", () => {
    expect(resolveWholesaleContactAllocation("Naduni")).toBe("WHOLESALE");
    expect(resolveWholesaleContactAllocation("WHOLESALE")).toBeNull();
    expect(resolveWholesaleContactAllocation("WholeSale")).toBeNull();
  });
});
