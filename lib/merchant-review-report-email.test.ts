import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn(), template: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.query, $executeRaw: mocks.execute, emailTemplate: { findUnique: mocks.template } } }));
vi.mock("@/lib/maileroo", () => ({ sendErpSyncFailureAlertEmail: mocks.send }));
vi.mock("@/lib/merchant-review-report-runs", () => ({ loadSavedReviewRun: vi.fn() }));
import { buildReviewReportEmail, sendDueReviewReports } from "./merchant-review-report-email";
import type { MerchantReviewReportRun } from "./merchant-review-report-runs";
import { buildMerchantReviewSummary } from "./merchant-review-summary";

const makeRun = (): MerchantReviewReportRun => {
  const report = buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], []);
  report.rows = [{ ...report.total, merchant: "Merchant <script>" }];
  report.customer = { ...report.customer, status: "ready", count: 3, totalReviews: 3, productsChecked: 2 };
  return { id: "run", companyId: "company", storeLocationId: "store", fromDate: "2026-11-01", toDate: "2026-11-30", kind: "monthly", scheduledDate: "2026-12-01", sendAt: new Date("2026-12-01T03:30:00Z"), status: "ready", checkedAt: null, leaseToken: null, attempts: 0, sendStatus: "pending", lastError: null, productIds: [1, 2], productCounts: {}, report };
};
beforeEach(() => {
  vi.resetAllMocks(); mocks.query.mockResolvedValue([makeRun()]); mocks.execute.mockResolvedValue(1);
  mocks.template.mockResolvedValue({ recipients: "reports@example.com", ccRecipients: "manager@example.com" });
  mocks.send.mockResolvedValue({ success: true });
});
describe("Review summary email", () => {
  it("renders the report month, escaped merchant names, and a real Excel attachment", async () => {
    const result = await buildReviewReportEmail(makeRun());
    expect(result.placeholders).toMatchObject({ monthName: "November", periodLabel: "Monthly", periodStart: "01.11.2026", periodEnd: "30.11.2026" });
    expect(result.placeholders.summaryTableHtml).toContain("Merchant &lt;script&gt;");
    expect(result.placeholders.summaryTableHtml).toContain("#c6efce");
    expect(Buffer.from(result.attachment.contentBase64, "base64").subarray(0, 2).toString()).toBe("PK");
  });
  it("does not send without configured recipients", async () => {
    mocks.template.mockResolvedValue({ recipients: "" });
    expect(await sendDueReviewReports()).toEqual([{ id: "run", status: "no_recipients" }]);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("sends the configured recipients and reserves the send to prevent duplicates", async () => {
    expect(await sendDueReviewReports()).toEqual([{ id: "run", status: "sent" }]);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ toEmails: ["reports@example.com"], ccEmails: ["manager@example.com"], attachments: [expect.objectContaining({ fileName: "website-reviews-2026-11-01-to-2026-11-30.xlsx" })] }));
    mocks.execute.mockResolvedValue(0);
    await sendDueReviewReports();
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
  it("holds uncertain delivery instead of automatically sending a duplicate", async () => {
    mocks.send.mockResolvedValue({ success: false });
    expect(await sendDueReviewReports()).toEqual([{ id: "run", status: "uncertain" }]);
    expect(mocks.execute.mock.calls.at(-1)?.[0].join("")).toContain("'uncertain'");
  });
});
