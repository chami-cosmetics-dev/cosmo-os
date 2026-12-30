import { describe, expect, it } from "vitest";

import {
  applyOsRegExportGuard,
  customerTypeWhere,
  hasNoPurchaseInDateRange,
  noPurchaseDateRangeWhere,
  purchasedAtBounds,
  hasNoPurchaseWithinMonths,
  matchesBirthdayRange,
  matchesBirthdayThisMonth,
  mergeBrandLastPurchaseAts,
  insightFilterSqlPaginate,
  mergeRankedSpendMaps,
  monthDayKey,
  osRegWhereAnd,
  resolveOsRegScope,
  transferAbsorbedDates,
} from "@/lib/customer-insight/filters";
import {
  canAssignLoyaltyTier,
  isLoyaltyEligibleByTotal,
  nextOutreachStatus,
  suggestedLoyaltyTier,
} from "@/lib/customer-insight/loyalty-outreach";

describe("matchesBirthdayThisMonth", () => {
  it("matches current calendar month", () => {
    const aug = new Date("2026-08-15T12:00:00Z");
    expect(matchesBirthdayThisMonth(8, aug)).toBe(true);
    expect(matchesBirthdayThisMonth(7, aug)).toBe(false);
  });
});

describe("matchesBirthdayRange", () => {
  it("matches inclusive non-wrap range", () => {
    expect(
      matchesBirthdayRange(8, 12, { month: 8, day: 1 }, { month: 8, day: 31 })
    ).toBe(true);
    expect(
      matchesBirthdayRange(9, 1, { month: 8, day: 1 }, { month: 8, day: 31 })
    ).toBe(false);
  });

  it("supports year wrap", () => {
    expect(
      matchesBirthdayRange(12, 25, { month: 12, day: 20 }, { month: 1, day: 5 })
    ).toBe(true);
    expect(
      matchesBirthdayRange(1, 3, { month: 12, day: 20 }, { month: 1, day: 5 })
    ).toBe(true);
    expect(
      matchesBirthdayRange(6, 1, { month: 12, day: 20 }, { month: 1, day: 5 })
    ).toBe(false);
  });
});

describe("monthDayKey", () => {
  it("orders months", () => {
    expect(monthDayKey(1, 1)).toBeLessThan(monthDayKey(12, 31));
  });
});

describe("hasNoPurchaseWithinMonths", () => {
  const now = new Date("2026-08-11T06:00:00.000Z");
  it("treats never-purchased as inactive", () => {
    expect(hasNoPurchaseWithinMonths(null, 3, now)).toBe(true);
  });
});

describe("purchasedAtBounds", () => {
  it("uses inclusive Colombo calendar days", () => {
    const bounds = purchasedAtBounds("2026-10-01", "2026-10-01");
    expect(bounds?.gte?.toISOString()).toBe(
      new Date("2026-10-01T00:00:00+05:30").toISOString()
    );
    expect(bounds?.lte?.toISOString()).toBe(
      new Date("2026-10-01T23:59:59.999+05:30").toISOString()
    );
  });

  it("returns null when both dates are empty", () => {
    expect(purchasedAtBounds()).toBeNull();
    expect(purchasedAtBounds("  ", "")).toBeNull();
  });
});

describe("noPurchaseDateRangeWhere", () => {
  it("includes never-bought and last purchase outside the window", () => {
    const where = noPurchaseDateRangeWhere("2026-10-23", "2026-10-30");
    const from = new Date("2026-10-23T00:00:00+05:30");
    const to = new Date("2026-10-30T23:59:59.999+05:30");
    expect(where.OR).toEqual([
      { purchaseLastOrderAt: null },
      { purchaseLastOrderAt: { lt: from } },
      { purchaseLastOrderAt: { gt: to } },
    ]);
  });
});

describe("hasNoPurchaseInDateRange", () => {
  it("true when last purchase outside window", () => {
    expect(
      hasNoPurchaseInDateRange(
        new Date("2026-01-01T00:00:00+05:30"),
        "2026-06-01",
        "2026-06-30"
      )
    ).toBe(true);
  });
  it("false when purchase inside window", () => {
    expect(
      hasNoPurchaseInDateRange(
        new Date("2026-06-15T12:00:00+05:30"),
        "2026-06-01",
        "2026-06-30"
      )
    ).toBe(false);
  });
});

describe("loyalty outreach", () => {
  it("eligibility and assign bands use 100k/250k", () => {
    expect(isLoyaltyEligibleByTotal(99_999)).toBe(false);
    expect(isLoyaltyEligibleByTotal(100_000)).toBe(true);
    expect(suggestedLoyaltyTier(120_000)).toBe("gold");
    expect(suggestedLoyaltyTier(250_000)).toBe("platinum");
    expect(canAssignLoyaltyTier("gold", 120_000)).toBe(true);
    expect(canAssignLoyaltyTier("gold", 250_000)).toBe(false);
    expect(canAssignLoyaltyTier("platinum", 250_000)).toBe(true);
  });

  it("maps actions to status", () => {
    expect(nextOutreachStatus("loyalty_informed")).toBe("contacted");
    expect(nextOutreachStatus("responded")).toBe("responded");
    expect(nextOutreachStatus("not_responded")).toBe("not_responded");
    expect(nextOutreachStatus("not_interested")).toBe("not_interested");
  });
});

describe("mergeRankedSpendMaps", () => {
  it("unions contacts across brands (OR), not intersection", () => {
    const merged = mergeRankedSpendMaps([
      [{ contactId: "a", spend: 10 }],
      [
        { contactId: "b", spend: 5 },
        { contactId: "a", spend: 3 },
      ],
    ]);
    expect(merged.sortedContactIds).toEqual(["a", "b"]);
    expect(merged.spendById.get("a")).toBe(13);
    expect(merged.spendById.get("b")).toBe(5);
  });

  it("keeps a contact who bought only one of the selected brands", () => {
    const merged = mergeRankedSpendMaps([
      [{ contactId: "anua-only", spend: 1 }],
      [{ contactId: "cosrx-only", spend: 99 }],
    ]);
    expect(merged.sortedContactIds).toEqual(["cosrx-only", "anua-only"]);
  });
});

describe("mergeBrandLastPurchaseAts", () => {
  it("keeps newest completed brand buy across OR brands", () => {
    const older = new Date("2026-01-10T00:00:00+05:30");
    const newer = new Date("2026-10-15T00:00:00+05:30");
    const merged = mergeBrandLastPurchaseAts([
      [{ contactId: "a", brandSpend: 10, lastPurchaseAt: older }],
      [{ contactId: "a", brandSpend: 5, lastPurchaseAt: newer }],
      [{ contactId: "b", brandSpend: 1, lastPurchaseAt: older }],
    ]);
    expect(merged.get("a")?.toISOString()).toBe(newer.toISOString());
    expect(merged.get("b")?.toISOString()).toBe(older.toISOString());
  });

  it("skips contacts with only voided brand matches", () => {
    const merged = mergeBrandLastPurchaseAts([
      [{ contactId: "void-only", brandSpend: 0, lastPurchaseAt: null }],
    ]);
    expect(merged.has("void-only")).toBe(false);
  });
});

describe("transferAbsorbedDates", () => {
  it("moves absorbed brand last dates onto keeper (newest)", () => {
    const keeperOlder = new Date("2026-02-01T00:00:00+05:30");
    const absorbedNewer = new Date("2026-09-01T00:00:00+05:30");
    const map = new Map<string, Date>([
      ["keeper", keeperOlder],
      ["absorbed", absorbedNewer],
    ]);
    transferAbsorbedDates(
      map,
      new Map([["keeper", ["absorbed"]]])
    );
    expect(map.get("keeper")?.toISOString()).toBe(absorbedNewer.toISOString());
    expect(map.has("absorbed")).toBe(false);
  });
});

describe("resolveOsRegScope", () => {
  it("is inactive with no location or kind flags", () => {
    expect(resolveOsRegScope({})).toEqual({
      active: false,
      includeNew: false,
      includeAlready: false,
      location: undefined,
    });
  });

  it("location only includes both kinds", () => {
    expect(resolveOsRegScope({ osRegLocation: " Kandy " })).toEqual({
      active: true,
      includeNew: true,
      includeAlready: true,
      location: "Kandy",
    });
  });

  it("created flag alone is new users only", () => {
    expect(resolveOsRegScope({ osRegCreated: true })).toMatchObject({
      active: true,
      includeNew: true,
      includeAlready: false,
    });
  });

  it("already flag alone is already-registered only", () => {
    expect(resolveOsRegScope({ osRegAlready: true })).toMatchObject({
      active: true,
      includeNew: false,
      includeAlready: true,
    });
  });
});

describe("applyOsRegExportGuard", () => {
  it("drops already-registered on export", () => {
    const scoped = applyOsRegExportGuard(
      {
        active: true,
        includeNew: true,
        includeAlready: true,
        location: "Kandy",
      },
      true
    );
    expect(scoped).toMatchObject({
      includeNew: true,
      includeAlready: false,
      location: "Kandy",
    });
  });
});

describe("osRegWhereAnd", () => {
  it("both kinds + location match location only", () => {
    expect(
      osRegWhereAnd({
        active: true,
        includeNew: true,
        includeAlready: true,
        location: "Kandy",
      })
    ).toEqual([
      {
        osRegLocation: { equals: "Kandy", mode: "insensitive" },
      },
    ]);
  });

  it("already-registered only excludes osRegistrationCreated", () => {
    expect(
      osRegWhereAnd({
        active: true,
        includeNew: false,
        includeAlready: true,
        location: "Kandy",
      })
    ).toEqual([
      { osRegistrationCreated: { not: true } },
      { osRegLocation: { equals: "Kandy", mode: "insensitive" } },
    ]);
  });
});

describe("insightFilterSqlPaginate", () => {
  const base = {
    hasBrands: false,
    hasItemScope: false,
    needLastContacted: false,
    needAllocated: false,
  };

  it("uses SQL paging when no live Lifetime bound is set", () => {
    expect(insightFilterSqlPaginate(base)).toBe(true);
  });

  it("skips SQL cache paging when min or max total is set", () => {
    expect(insightFilterSqlPaginate({ ...base, minTotal: 100_000 })).toBe(false);
    expect(insightFilterSqlPaginate({ ...base, maxTotal: 50_000 })).toBe(false);
  });
});

describe("customerTypeWhere", () => {
  it("matches the registered gold or platinum tier", () => {
    expect(customerTypeWhere("gold")).toEqual({ loyaltyAssignedTier: "gold" });
    expect(customerTypeWhere("platinum")).toEqual({ loyaltyAssignedTier: "platinum" });
  });

  it("treats unregistered contacts as standard", () => {
    expect(customerTypeWhere("standard")).toEqual({
      OR: [
        { loyaltyAssignedTier: null },
        { loyaltyAssignedTier: { notIn: ["gold", "platinum"] } },
      ],
    });
  });
});
