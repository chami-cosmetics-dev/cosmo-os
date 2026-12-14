import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildMerchantReviewSummary } from "./merchant-review-summary";
import { buildMerchantReviewSummaryWorkbook } from "./merchant-review-summary-excel";

describe("Review summary Excel export", () => {
  it("exports a manually reviewed order as Reviewed without inventing a TrustShop review", async () => {
    const report = buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [{ id: "legacy", reference: "100-2", eligible: true,
      deliveredAt: "2026-11-10T00:00:00Z", merchant: { id: "m", name: "Semini" }, status: "reviewed", itemIds: ["i"] }], []);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(await buildMerchantReviewSummaryWorkbook(report).xlsx.writeBuffer());
    const sheet = restored.getWorksheet("Review Summary")!;
    expect(sheet.getCell("C7").value).toBe(1);
    expect(sheet.getCell("D7").value).toBe(0);
    expect(sheet.getCell("J7").value).toBe(0);
    expect(restored.getWorksheet("Orders")?.getCell("E2").value).toBe("Reviewed");
  });
  it("exports the completed Customer count and adds it to merchant reviews in Grand Total", async () => {
    const report = buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], []);
    report.customer = { status: "ready", count: 5, totalReviews: 5, checkedAt: "2026-12-14T00:00:00Z", productsChecked: 10 };
    const book = buildMerchantReviewSummaryWorkbook(report);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(await book.xlsx.writeBuffer());
    const sheet = restored.getWorksheet("Review Summary")!;
    expect(sheet.getCell("J8").value).toBe(5);
    expect(sheet.getCell("J9").value).toEqual({ formula: "J7+J8", result: 5 });
  });
  it("round-trips dates, counts, formulas and trace sheets with pending customer totals", async () => {
    const report = buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [{ id: "a", reference: "100-1", eligible: true,
      deliveredAt: "2026-11-10T00:00:00Z", merchant: { id: "m", name: "Semini" }, status: "reviewed", itemIds: ["i"] }],
    [{ id: "r", reviewId: "100", storeLocationId: "store", orderId: "a", lineItemId: "i", status: "claimed", completedAt: "2026-12-01T00:00:00Z",
      postedAt: "2026-11-15T00:00:00Z", productTitle: "Product", sku: "SKU" }]);
    const book = buildMerchantReviewSummaryWorkbook(report);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(await book.xlsx.writeBuffer());
    const sheet = restored.getWorksheet("Review Summary")!;
    expect(sheet.getCell("B1").value).toBe("2026-11-01");
    expect(sheet.getCell("A7").value).toBe("Semini");
    expect(sheet.getCell("C7").value).toBe(1);
    expect(sheet.getCell("J7").value).toBe(1);
    expect(sheet.getCell("I7").value).toEqual({ formula: "G7+H7", result: 1 });
    expect(sheet.getCell("K7").value).toEqual({ formula: 'IF(I7=0,"",J7/I7)', result: 1 });
    expect(sheet.getCell("J8").value).toEqual({ formula: "SUM(J7:J7)", result: 1 });
    expect(sheet.getCell("J9").value).toBe("Pending");
    expect(sheet.getCell("J10").value).toBe("Pending");
    expect(restored.getWorksheet("Orders")?.getCell("A2").value).toBe("100-1");
    expect(restored.getWorksheet("Collected Reviews")?.getCell("A2").value).toBe("100");
  });
  it("handles an empty report without invalid SUM ranges or a fabricated customer zero", () => {
    const book = buildMerchantReviewSummaryWorkbook(buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], []));
    const sheet = book.getWorksheet("Review Summary")!;
    expect(sheet.getCell("J7").value).toBe(0);
    expect(sheet.getCell("K7").formula).toBe('IF(I7=0,"",J7/I7)');
    expect(sheet.getCell("K7").result).toBe("");
    expect(sheet.getCell("J8").value).toBe("Pending");
  });
});
