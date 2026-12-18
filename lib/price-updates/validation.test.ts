import { describe, expect, it } from "vitest";
import { draftSchema, PRICE_LISTS } from "./shared";
import { priceUpdateValidation } from "./validation";

describe("Price Updates form feedback", () => {
  it("turns an empty new request into readable, field-specific messages", () => {
    const result = draftSchema.safeParse({ title: "", reason: "", outletIds: [], items: [{ sku: "", itemName: "", supplierId: "", prices: ["erp1", "erp2"].flatMap(slot => PRICE_LISTS.map(priceList => ({ slot, priceList, rate: 0 }))) }] });
    expect(result.success).toBe(false);
    if (result.success) throw new Error("Expected validation failure");
    const feedback = priceUpdateValidation(result.error);
    expect(feedback.error).toBe("Please check the highlighted fields before continuing.");
    expect(feedback.fieldErrors).toMatchObject({ title: expect.stringContaining("Enter a title"), reason: expect.stringContaining("Enter a reason"), outletIds: expect.stringContaining("Select at least one"), "items.0.sku": expect.stringContaining("SKU"), "items.0.itemName": expect.stringContaining("item name") });
    expect(feedback.fieldErrors).not.toHaveProperty("items.0.supplierId");
    for (let i = 0; i < 6; i++) expect(feedback.fieldErrors[`items.0.prices.${i}.rate`]).toContain("greater than zero");
    expect(JSON.stringify(feedback)).not.toMatch(/too_small|invalid_format|regex|origin/);
  });

  it("keeps precise decimal validation and clears when corrected", () => {
    const draft = { title: "Update", reason: "Supplier change", outletIds: ["cm123456789012345678901234"], items: [{ sku: "A", itemName: "Product", supplierId: "cm123456789012345678901235", prices: [{ slot: "erp1", priceList: "Standard Selling", rate: 1.234 }] }] };
    const result = draftSchema.safeParse(draft);
    if (result.success) throw new Error("Expected validation failure");
    expect(priceUpdateValidation(result.error).fieldErrors["items.0.prices.0.rate"]).toBe("Use at most two decimal places");
    draft.items[0].prices[0].rate = 1.23;
    expect(draftSchema.safeParse(draft).success).toBe(true);
  });
});
