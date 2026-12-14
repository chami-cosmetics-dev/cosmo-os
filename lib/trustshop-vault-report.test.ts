import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => true }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/maileroo", () => ({ sendErpSyncFailureAlertEmail: vi.fn() }));
vi.mock("@/lib/merchant-review-report-runs", () => ({ loadSavedReviewRun: vi.fn() }));
import { trustShopBrand } from "./trustshop-brand";
import { builtinTemplateByKey } from "./email-templates/catalog";
import { MERCHANT_REVIEW_REPORT_TEMPLATE } from "./merchant-review-report-email-template";
import { buildMerchantReviewSummaryWorkbook } from "./merchant-review-summary-excel";
import { reviewSummaryEmailTable } from "./merchant-review-report-email";
import { buildMerchantReviewSummary } from "./merchant-review-summary";

describe("Vault TrustShop report branding", () => {
  it("uses the Supplementvault.lk store and Vault OS labels", () => {
    expect(trustShopBrand()).toEqual({ appName: "Vault OS", storeName: "Supplementvault.lk" });
    expect(MERCHANT_REVIEW_REPORT_TEMPLATE.subject).toContain("Supplementvault.lk");
    expect(MERCHANT_REVIEW_REPORT_TEMPLATE.subject).not.toContain("Cosmetics.lk");
    expect(MERCHANT_REVIEW_REPORT_TEMPLATE.recipients).toBe("");
    expect(builtinTemplateByKey("merchant_reviews_summary")).toBe(MERCHANT_REVIEW_REPORT_TEMPLATE);
  });
  it("brands the workbook and email table for Vault without changing the report values", () => {
    const report = buildMerchantReviewSummary({ from: "2026-12-01", to: "2026-12-14" }, [], []);
    const workbook = buildMerchantReviewSummaryWorkbook(report);
    expect(workbook.creator).toBe("Vault OS");
    expect(workbook.getWorksheet("Review Summary")!.getCell("C1").value).toContain("VAULT OS");
    expect(workbook.getWorksheet("Review Summary")!.getCell("B5").value).toBe("VAULT OS");
    const html = reviewSummaryEmailTable(report);
    expect(html).toContain("VAULT OS");
    expect(html).not.toContain("COSMO");
  });
});
