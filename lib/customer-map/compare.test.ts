import { describe, expect, it } from "vitest";

import { createCustomerMapTally, type CustomerMapSale } from "@/lib/customer-map/calc";
import { changeBetween, topDistrictComparison } from "@/lib/customer-map/compare";

const tally = (sales: Array<Partial<CustomerMapSale>>) => {
  const t = createCustomerMapTally();
  for (const sale of sales) {
    t.add({ channel: "online", district: "Kandy", customerKey: "x", isLoyalty: false, ...sale });
  }
  return t.result();
};

describe("comparison", () => {
  it("describes a change, with no percentage from zero", () => {
    expect(changeBetween(100, 125)).toEqual({ direction: "up", difference: 25, percent: 25 });
    expect(changeBetween(100, 75)).toEqual({ direction: "down", difference: -25, percent: -25 });
    expect(changeBetween(0, 5).direction).toBe("new");
    expect(changeBetween(0, 0).direction).toBe("same");
  });

  it("counts a customer once in a district with online and shop sales", () => {
    const b = tally([
      { customerKey: "1" },
      { customerKey: "1", channel: "shop" },
      { customerKey: "2", channel: "shop", district: "Galle" },
    ]);
    const a = tally([{ customerKey: "1" }]);
    expect(topDistrictComparison(a, b, "all")).toEqual([
      { district: "Galle", a: 0, b: 1 },
      { district: "Kandy", a: 1, b: 1 },
    ]);
    expect(topDistrictComparison(a, b, "online")).toEqual([{ district: "Kandy", a: 1, b: 1 }]);
  });
});

describe("new, existing and repeat customers", () => {
  it("splits by earlier purchases and counts two or more in the period", () => {
    const t = createCustomerMapTally();
    const sale = (customerKey: string, channel: "online" | "shop" = "online", count = 1) =>
      t.add({ channel, district: null, customerKey, isLoyalty: false, count });
    t.addEarlier({ customerKey: "old" });
    sale("old");
    sale("twice");
    sale("twice", "shop");
    sale("grouped", "online", 3);
    expect(t.result().buyers).toEqual({
      all: { newCustomers: 2, existingCustomers: 1, repeatCustomers: 2 },
      online: { newCustomers: 2, existingCustomers: 1, repeatCustomers: 1 },
    });
  });
});
