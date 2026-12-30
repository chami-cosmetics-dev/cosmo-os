import { describe, expect, it } from "vitest";
import {
  buildPhoneLookupVariants,
  buildPhoneSearchSuffixes,
  canonicalPhoneForErpCustomerId,
  formatReportPhone,
  formatReportPhoneList,
  normalizeOrderCustomerPhone,
  parseInsightPhoneSearchInput,
} from "@/lib/phone-lookup";

describe("canonicalPhoneForErpCustomerId", () => {
  it("keeps valid local 10-digit numbers", () => {
    expect(canonicalPhoneForErpCustomerId("0771234567")).toBe("0771234567");
  });

  it("prepends 0 for 9-digit local numbers", () => {
    expect(canonicalPhoneForErpCustomerId("771234567")).toBe("0771234567");
  });

  it("converts +94 / 94 country-code forms", () => {
    expect(canonicalPhoneForErpCustomerId("+94771234567")).toBe("0771234567");
    expect(canonicalPhoneForErpCustomerId("94771234567")).toBe("0771234567");
    expect(canonicalPhoneForErpCustomerId("+94 77 123 4567")).toBe("0771234567");
    expect(canonicalPhoneForErpCustomerId("940771234567")).toBe("0771234567");
    expect(canonicalPhoneForErpCustomerId("0094771234567")).toBe("0771234567");
  });

  it("collapses extra leading zeros", () => {
    expect(canonicalPhoneForErpCustomerId("00771234567")).toBe("0771234567");
  });

  it("returns null for numbers that cannot be safely corrected", () => {
    expect(canonicalPhoneForErpCustomerId("")).toBeNull();
    expect(canonicalPhoneForErpCustomerId("123")).toBeNull();
    expect(canonicalPhoneForErpCustomerId("7712345678")).toBeNull();
    expect(canonicalPhoneForErpCustomerId("947712345678")).toBeNull();
  });
});

describe("normalizeOrderCustomerPhone", () => {
  it("stores corrected local format when possible", () => {
    expect(normalizeOrderCustomerPhone("+94 771 234 567")).toBe("0771234567");
  });

  it("keeps original trimmed value when uncorrectable", () => {
    expect(normalizeOrderCustomerPhone("7712345678")).toBe("7712345678");
  });
});

describe("formatReportPhone", () => {
  it("keeps 9 local digits and strips +94 / 94 / leading 0", () => {
    expect(formatReportPhone("94766576655")).toBe("766576655");
    expect(formatReportPhone("+94766576655")).toBe("766576655");
    expect(formatReportPhone("0766576655")).toBe("766576655");
    expect(formatReportPhone("766576655")).toBe("766576655");
    expect(formatReportPhone("+94 77 123 4567")).toBe("771234567");
  });

  it("formats joined phone lists and dedupes", () => {
    expect(formatReportPhoneList("0771234567; +94771234567")).toBe("771234567");
    expect(formatReportPhoneList("")).toBe("");
  });
});

describe("buildPhoneLookupVariants", () => {
  it("includes local and country-code variants for matching", () => {
    const variants = buildPhoneLookupVariants("+94771234567");
    expect(variants).toEqual(
      expect.arrayContaining(["94771234567", "0771234567", "771234567", "+94771234567"]),
    );
  });

  it("matches local 0-prefix query to +94 stored form", () => {
    const variants = buildPhoneLookupVariants("0717106114");
    expect(variants).toEqual(
      expect.arrayContaining([
        "0717106114",
        "717106114",
        "94717106114",
        "+94717106114",
      ]),
    );
  });

  it("matches without leading 0", () => {
    const variants = buildPhoneLookupVariants("717106114");
    expect(variants).toEqual(
      expect.arrayContaining(["0717106114", "94717106114", "+94717106114"]),
    );
  });

  it("includes Adapt extra-leading-zero stored forms", () => {
    expect(buildPhoneLookupVariants("0752073461")).toEqual(
      expect.arrayContaining(["00752073461", "000752073461"]),
    );
    expect(buildPhoneLookupVariants("752073461")).toEqual(
      expect.arrayContaining(["0752073461", "00752073461"]),
    );
    expect(buildPhoneLookupVariants("00752073461")).toEqual(
      expect.arrayContaining(["0752073461", "00752073461"]),
    );
  });
});

describe("buildPhoneSearchSuffixes", () => {
  it("includes last-4 for partial digit searches", () => {
    const suffixes = buildPhoneSearchSuffixes("6114");
    expect(suffixes).toEqual(expect.arrayContaining(["6114"]));
  });

  it("omits last-4 when the query is a complete phone number", () => {
    const suffixes = buildPhoneSearchSuffixes("0717106114");
    expect(suffixes).toEqual(
      expect.arrayContaining(["717106114", "0717106114"]),
    );
    expect(suffixes).not.toContain("6114");
    expect(suffixes.every((s) => s.length >= 9)).toBe(true);
  });

  it("omits short suffixes for +94 complete numbers", () => {
    const suffixes = buildPhoneSearchSuffixes("+94774223062");
    expect(suffixes).not.toContain("3062");
    expect(suffixes).toEqual(
      expect.arrayContaining(["0774223062", "774223062"]),
    );
  });
});

describe("parseInsightPhoneSearchInput", () => {
  it("treats spaces inside one number as the same 10-digit local", () => {
    expect(parseInsightPhoneSearchInput("074 202 3010")).toEqual(["0742023010"]);
    expect(parseInsightPhoneSearchInput("+94 77 169 6734")).toEqual(["0771696734"]);
  });

  it("accepts +94, 077, and 77 as one number", () => {
    expect(parseInsightPhoneSearchInput("+94771234567")).toEqual(["0771234567"]);
    expect(parseInsightPhoneSearchInput("0771234567")).toEqual(["0771234567"]);
    expect(parseInsightPhoneSearchInput("771234567")).toEqual(["0771234567"]);
  });

  it("splits a paste of up to 10 numbers", () => {
    const pasted = [
      "+94771696734",
      "074 202 3010",
      "0717575468",
      "77 123 4567",
    ].join("\n");
    expect(parseInsightPhoneSearchInput(pasted)).toEqual([
      "0771696734",
      "0742023010",
      "0717575468",
      "0771234567",
    ]);
  });

  it("splits space-separated distinct numbers", () => {
    expect(parseInsightPhoneSearchInput("0771234567 0717575468")).toEqual([
      "0771234567",
      "0717575468",
    ]);
  });

  it("dedupes formats of the same number and caps at 10", () => {
    expect(
      parseInsightPhoneSearchInput("0771234567, +94771234567, 771234567")
    ).toEqual(["0771234567"]);
    const many = Array.from({ length: 12 }, (_, i) => `07712345${String(i).padStart(2, "0")}`);
    expect(parseInsightPhoneSearchInput(many.join("\n"))).toHaveLength(10);
  });

  it("keeps a short single query for partial search", () => {
    expect(parseInsightPhoneSearchInput("0771234")).toEqual(["0771234"]);
  });
});
