import { describe, expect, it } from "vitest";
import { draftSchema, allPricesVerified, outletPriceList, setSharedPrice, sharedDraftPrices } from "./shared";
const draft = { title: "New prices", reason: "Supplier update", outletIds: ["cm123456789012345678901234"], items: [{ sku: "SKU1", itemName: "Item", prices: [{ slot: "erp1", priceList: "Standard Selling", rate: 100 }] }] };
describe("price update validation", () => {
  it("accepts requests without a supplier and discards legacy request supplier input", () => {
    const parsed = draftSchema.parse(draft);
    expect(parsed.items[0]).not.toHaveProperty("supplierId");
    expect(draftSchema.parse({ ...draft, items: [{ ...draft.items[0], supplierId: "legacy" }] }).items[0]).not.toHaveProperty("supplierId");
  });
  it("rejects zero/negative prices, duplicate SKUs and empty outlet selections", () => {
    expect(draftSchema.safeParse(draft).success).toBe(true);
    expect(draftSchema.safeParse({ ...draft, outletIds: [] }).success).toBe(false);
    expect(draftSchema.safeParse({ ...draft, items: [draft.items[0], { ...draft.items[0], sku: "sku1" }] }).success).toBe(false);
    for (const rate of [0, -1, 1.001, Infinity]) expect(draftSchema.safeParse({ ...draft, items: [{ ...draft.items[0], prices: [{ ...draft.items[0].prices[0], rate }] }] }).success).toBe(false);
  });
  it("rejects duplicate ERP/list operations", () => {
    expect(draftSchema.safeParse({ ...draft, items: [{ ...draft.items[0], prices: [draft.items[0].prices[0], draft.items[0].prices[0]] }] }).success).toBe(false);
  });
  it("uses the outlet's price list", () => {
    expect(outletPriceList("OGF")).toBe("OGF Price List"); expect(outletPriceList("Galle")).toBe("GCC PRICE LIST"); expect(outletPriceList("Kiribathgoda")).toBe("Standard Selling");
  });
  it("requires every price operation to be verified", () => {
    expect(allPricesVerified([])).toBe(false); expect(allPricesVerified([{ prices: [{ status: "UPDATED" }, { status: "FAILED" }] }])).toBe(false);
    expect(allPricesVerified([{ prices: [{ status: "UPDATED" }] }])).toBe(true);
  });
});

describe("shared selling prices", () => {
  it("applies a price to both ERPs without duplicating operations", () => {
    const prices = setSharedPrice([], "Standard Selling", 100);
    expect(prices).toEqual([
      { slot: "erp1", priceList: "Standard Selling", rate: 100 },
      { slot: "erp2", priceList: "Standard Selling", rate: 100 },
    ]);
    expect(setSharedPrice(prices, "Standard Selling", 200)).toEqual(prices.map(p => ({ ...p, rate: 200 })));
  });
  it("deselects a list from both ERPs while preserving other lists", () => {
    const standard = setSharedPrice([], "Standard Selling", 100);
    const all = setSharedPrice(standard, "OGF Price List", 120);
    expect(setSharedPrice(all, "OGF Price List", null)).toEqual(standard);
  });
  it("preserves a saved single-ERP choice when reopening a draft", () => {
    expect(sharedDraftPrices([{ slot: "erp2", priceList: "GCC PRICE LIST", rate: 150 }]))
      .toEqual(setSharedPrice([], "GCC PRICE LIST", 150, ["erp2"]));
  });
  it.each(["erp1", "erp2"] as const)("keeps edits and list selection limited to %s", slot => {
    const prices = setSharedPrice([], "Standard Selling", 100, [slot]);
    const changed = setSharedPrice(prices, "Standard Selling", 200, [slot]);
    expect(changed).toEqual([{ slot, priceList: "Standard Selling", rate: 200 }]);
    expect(setSharedPrice(changed, "OGF Price List", 180, [slot]).every(p => p.slot === slot)).toBe(true);
  });
  it("removes deselected ERP operations and restores shared values when selected again", () => {
    const both = setSharedPrice(setSharedPrice([], "Standard Selling", 100), "OGF Price List", 120);
    const one = sharedDraftPrices(both, ["erp1"]);
    expect(one).toHaveLength(2);
    expect(one.every(p => p.slot === "erp1")).toBe(true);
    expect(sharedDraftPrices(one, ["erp1", "erp2"])).toEqual(both);
  });
  it("requires re-entry if older ERP prices disagree", () => {
    expect(sharedDraftPrices([
      { slot: "erp1", priceList: "Standard Selling", rate: 100 },
      { slot: "erp2", priceList: "Standard Selling", rate: 200 },
    ])).toEqual(setSharedPrice([], "Standard Selling", 0));
  });
});
