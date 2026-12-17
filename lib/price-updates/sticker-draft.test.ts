import { describe, expect, it } from "vitest";
import { linkedStickerQuantity, priceUpdateBatchDateSchema, priceUpdateBatchRowSchema } from "./sticker-draft";
const row = { locationId: "cm123456789012345678901234", itemCode: "SKU1", itemName: "Item", unitPrice: "100.00", quantity: 2, manufactureDate: "", expireDate: "" };
const task = { sku: "SKU1", locationId: row.locationId, rate: 100, remainingQuantity: 5 };
describe("editable Price Update sticker drafts", () => {
  it("counts only matching SKU and outlet rows, including split rows", () => {
    expect(linkedStickerQuantity([row, { ...row, quantity: 1 }, { ...row, itemCode: "OTHER", quantity: 20 }, { ...row, locationId: "other", quantity: 10 }], task)).toBe(3);
  });
  it("requires at least one row linked to the task", () => {
    expect(() => linkedStickerQuantity([{ ...row, itemCode: "OTHER" }], task)).toThrow("Keep at least one row");
  });
  it("rejects linked price changes and excess allocations", () => {
    expect(() => linkedStickerQuantity([{ ...row, unitPrice: "110" }], task)).toThrow("approved price");
    expect(() => linkedStickerQuantity([{ ...row, quantity: 6 }], task)).toThrow("between 1 and 5");
  });
  it("validates dates and keeps existing manufacture-date rules", () => {
    expect(priceUpdateBatchDateSchema.safeParse("31/02/2026").success).toBe(false);
    expect(priceUpdateBatchDateSchema.safeParse("14/12/2026").success).toBe(true);
    expect(priceUpdateBatchRowSchema.safeParse({ ...row, manufactureDate: "01/01/2023" }).success).toBe(false);
    expect(priceUpdateBatchRowSchema.safeParse({ ...row, manufactureDate: "01/12/2026", expireDate: "01/01/2026" }).success).toBe(false);
    expect(priceUpdateBatchRowSchema.safeParse({ ...row, manufactureDate: "01/12/2026", expireDate: "01/01/2028" }).success).toBe(true);
  });
  it("rejects incomplete and invalid rows", () => {
    for (const invalid of [{ itemCode: "" }, { locationId: "" }, { quantity: 1.5 }, { quantity: 0 }, { unitPrice: "-1" }, { unitPrice: "1.001" }, { unitPrice: "1000000000" }])
      expect(priceUpdateBatchRowSchema.safeParse({ ...row, ...invalid }).success).toBe(false);
  });
});
