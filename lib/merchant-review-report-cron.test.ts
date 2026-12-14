import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ vault: vi.fn(), templates: vi.fn(), create: vi.fn(), count: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { emailTemplate: { findMany: mocks.templates } } }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/merchant-review-report-runs", () => ({ createScheduledReviewRun: mocks.create, processNextReviewRun: mocks.count }));
vi.mock("@/lib/merchant-review-report-email", () => ({ sendDueReviewReports: mocks.send }));
import { GET } from "@/app/api/cron/merchant-review-reports/route";
const request = (authorized = true) => new NextRequest("https://example.com/api/cron/merchant-review-reports", { headers: authorized ? { authorization: "Bearer test-secret" } : {} });
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("CRON_SECRET", "test-secret");
  mocks.vault.mockReturnValue(false); mocks.templates.mockResolvedValue([]); mocks.count.mockResolvedValue({ status: "idle" }); mocks.send.mockResolvedValue([]);
});
describe("Review report cron boundaries", () => {
  it("rejects an unauthorized request before reading or sending anything", async () => {
    expect((await GET(request(false))).status).toBe(401);
    expect(mocks.templates).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("runs the authenticated report job in Vault too", async () => {
    mocks.vault.mockReturnValue(true);
    expect((await GET(request())).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1); expect(mocks.count).toHaveBeenCalledTimes(1);
  });
  it("dispatches ready reports before starting another long counting batch", async () => {
    expect((await GET(request())).status).toBe(200);
    expect(mocks.send.mock.invocationCallOrder[0]).toBeLessThan(mocks.count.mock.invocationCallOrder[0]);
  });
});
