import { describe, expect, it } from "vitest";

import {
  isChamiLocation,
  isLwkLocation,
  lookupErpPriceBySku,
  mergeErpPriceMapsPreferPrimary,
  resolveStickerUnitPrice,
} from "@/lib/sticker-unit-price";

describe("isLwkLocation", () => {
  it("matches LWK reference case-insensitively", () => {
    expect(isLwkLocation("LWK")).toBe(true);
    expect(isLwkLocation(" lwk ")).toBe(true);
    expect(isLwkLocation("003")).toBe(false);
    expect(isLwkLocation("COL")).toBe(false);
  });

  it("matches LWK by location name when reference is numeric", () => {
    expect(isLwkLocation("003", "LWK Enterprises Pvt Ltd")).toBe(true);
    expect(isLwkLocation("003", "Cosmetics.lk")).toBe(false);
    expect(isLwkLocation(null, "lwk shop")).toBe(true);
  });

  it("matches USP as the current OGF shop company", () => {
    expect(isLwkLocation("USP")).toBe(true);
    expect(isLwkLocation("013")).toBe(true);
    expect(isLwkLocation("013", "USP Trading Lanka (Pvt) Ltd")).toBe(true);
    expect(isLwkLocation(null, "usp shop")).toBe(true);
    expect(isLwkLocation("006", "Cosmetics.lk")).toBe(false);
  });
});

describe("isChamiLocation", () => {
  it("matches location reference 005", () => {
    expect(isChamiLocation("005")).toBe(true);
    expect(isChamiLocation(" 005 ")).toBe(true);
    expect(isChamiLocation("003")).toBe(false);
    expect(isChamiLocation("006", "Cosmetics.lk")).toBe(false);
  });

  it("matches a location named Chami", () => {
    expect(isChamiLocation("12", "Chami Shop")).toBe(true);
  });
});

describe("lookupErpPriceBySku", () => {
  it("matches SKU case-insensitively", () => {
    expect(lookupErpPriceBySku({ TRS28_1: "8500.00" }, "trs28_1")).toBe("8500.00");
    expect(lookupErpPriceBySku({ trs28_1: "8500.00" }, "TRS28_1")).toBe("8500.00");
  });
});

describe("mergeErpPriceMapsPreferPrimary", () => {
  it("keeps ERP1 rate and fills only missing SKUs from ERP2", () => {
    expect(
      mergeErpPriceMapsPreferPrimary(
        { AA_1: "100.00", BB_1: "200.00" },
        { aa_1: "999.00", CC_1: "7450.00" },
      ),
    ).toEqual({ AA_1: "100.00", BB_1: "200.00", CC_1: "7450.00" });
  });

  it("fills when primary has no positive rate for SKU", () => {
    expect(
      mergeErpPriceMapsPreferPrimary({}, { NEH09_1: "7450.00" }),
    ).toEqual({ NEH09_1: "7450.00" });
  });
});

describe("resolveStickerUnitPrice", () => {
  it("uses ERP Standard Selling for non-LWK when present", () => {
    expect(
      resolveStickerUnitPrice({
        standardSellingErpPrice: "8250.00",
        isLwk: false,
      })
    ).toBe("8250.00");
  });

  it("falls back to catalog price when Standard Selling is missing", () => {
    expect(
      resolveStickerUnitPrice({
        lwkErpPrice: "120.00",
        catalogPrice: "7450.00",
        isLwk: false,
      })
    ).toBe("7450.00");
  });

  it("falls back to catalog when Standard Selling is zero", () => {
    expect(
      resolveStickerUnitPrice({
        standardSellingErpPrice: "0",
        catalogPrice: "7450.00",
        isLwk: false,
      })
    ).toBe("7450.00");
  });

  it("uses ERP LWK price for LWK", () => {
    expect(
      resolveStickerUnitPrice({
        lwkErpPrice: "120.00",
        standardSellingErpPrice: "8250.00",
        catalogPrice: "7450.00",
        isLwk: true,
      })
    ).toBe("120.00");
  });

  it("does not use Standard Selling or catalog when LWK ERP price is missing", () => {
    expect(
      resolveStickerUnitPrice({
        lwkErpPrice: null,
        standardSellingErpPrice: "8250.00",
        catalogPrice: "7450.00",
        isLwk: true,
      })
    ).toBe("");
  });

  it("uses Standard Selling for Chami online", () => {
    expect(
      resolveStickerUnitPrice({
        standardSellingErpPrice: "8250.00",
        gccErpPrice: "4100.00",
        catalogPrice: "7450.00",
        isLwk: false,
        isChami: true,
        channel: "online",
      })
    ).toBe("8250.00");
  });

  it("uses GCC PRICE LIST for Chami shop", () => {
    expect(
      resolveStickerUnitPrice({
        standardSellingErpPrice: "8250.00",
        gccErpPrice: "4100.00",
        catalogPrice: "7450.00",
        isLwk: false,
        isChami: true,
        channel: "shop",
      })
    ).toBe("4100.00");
  });

  it("does not fall back when Chami shop GCC price is missing", () => {
    expect(
      resolveStickerUnitPrice({
        standardSellingErpPrice: "8250.00",
        gccErpPrice: null,
        catalogPrice: "7450.00",
        isLwk: false,
        isChami: true,
        channel: "shop",
      })
    ).toBe("");
  });
});
