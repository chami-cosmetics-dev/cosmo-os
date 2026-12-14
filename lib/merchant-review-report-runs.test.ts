import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn(), config: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.query, $executeRaw: mocks.execute } }));
vi.mock("@/lib/trustshop", () => ({ trustShopConfig: mocks.config, shopifyProductId: (s: string) => Number(s) || null }));
vi.mock("@/lib/trustshop-review-count-data", () => ({ reviewCountCatalog: vi.fn() }));
vi.mock("@/lib/merchant-review-summary-data", () => ({ fetchMerchantReviewSummary: vi.fn() }));
vi.mock("@/lib/merchant-review-product-count", () => ({ countReviewProduct: mocks.count }));
import { completeReviewRunReport, processNextReviewRun, type MerchantReviewReportRun } from "./merchant-review-report-runs";
import { buildMerchantReviewSummary } from "./merchant-review-summary";
const makeRun = (): MerchantReviewReportRun => ({ id: "run", companyId: "company", storeLocationId: "store", fromDate: "2026-11-01", toDate: "2026-11-30",
  kind: "monthly", scheduledDate: "2026-12-01", sendAt: new Date("2026-12-01T03:30:00Z"), status: "pending", checkedAt: null, leaseToken: null,
  attempts: 0, sendStatus: "pending", lastError: null, productIds: [1, 2], productCounts: {}, report: buildMerchantReviewSummary({ from: "2026-11-01", to: "2026-11-30" }, [], []) });
beforeEach(() => { vi.resetAllMocks(); mocks.config.mockResolvedValue({ token: "key", locationId: "store" }); mocks.execute.mockResolvedValue(1); });
describe("Saved review report jobs", () => {
  it("does not publish incomplete or unreconciled aggregate counts", () => {
    const run = makeRun(); run.productCounts = { "1": { total: 3, matched: 0 } };
    expect(() => completeReviewRunReport(run)).toThrow("incomplete");
    run.productCounts["2"] = { total: 2, matched: 1 };
    expect(() => completeReviewRunReport(run)).toThrow("reconcile");
    run.productCounts["2"].matched = 0;
    expect(completeReviewRunReport(run).customer).toMatchObject({ totalReviews: 5, count: 5, productsChecked: 2 });
  });
  it("leases work atomically and resumes only products that were not already saved", async () => {
    const run = makeRun(); run.productCounts = { "1": { total: 3, matched: 0 } }; mocks.query.mockResolvedValue([run]);
    mocks.count.mockResolvedValue({ total: 2, matched: 0 });
    expect(await processNextReviewRun()).toMatchObject({ status: "ready" });
    expect(mocks.count).toHaveBeenCalledTimes(1);
    expect(mocks.count.mock.calls[0][0].productId).toBe(2);
    expect(mocks.query.mock.calls[0][0].join("")).toContain("FOR UPDATE SKIP LOCKED");
    expect(mocks.execute.mock.calls.every((call) => call[0].join("").includes('"leaseToken"'))).toBe(true);
  });
  it("keeps completed product counts and schedules a retry on failure", async () => {
    const run = makeRun(); run.productCounts = { "1": { total: 3, matched: 0 } }; mocks.query.mockResolvedValue([run]); mocks.count.mockRejectedValue(new Error("provider timeout"));
    expect(await processNextReviewRun()).toMatchObject({ status: "retry_pending" });
    expect(run.productCounts).toEqual({ "1": { total: 3, matched: 0 } });
    expect(mocks.execute.mock.calls[0][0].join("")).toContain('"retryAt"');
  });
  it("does nothing when another worker owns the lease or no jobs remain", async () => {
    mocks.query.mockResolvedValue([]);
    expect(await processNextReviewRun()).toEqual({ status: "idle" });
    expect(mocks.count).not.toHaveBeenCalled();
  });
});
