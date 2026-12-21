import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { isMetaAdsEmailDue, metaAdsEmailPeriod } from "./email-period";
import { META_ADS_REPORT_EMAIL_KEY } from "./email-template";

const m = vi.hoisted(() => ({
  vault: vi.fn(), templates: vi.fn(), create: vi.fn(), retry: vi.fn(), find: vi.fn(), update: vi.fn(),
  attempt: vi.fn(), retrieve: vi.fn(), prices: vi.fn(), workbook: vi.fn(), send: vi.fn(),
}));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: m.vault }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  emailTemplate: { findMany: m.templates },
  stockHealthSummaryMail: { createMany: m.create, updateMany: m.retry, findUniqueOrThrow: m.find, update: m.update },
  stockHealthSummaryMailAttempt: { create: m.attempt },
} }));
vi.mock("./report", () => ({ retrieveReport: m.retrieve }));
vi.mock("./catalog", () => ({ populateCatalogPrices: m.prices }));
vi.mock("./workbook", () => ({ buildMetaWorkbook: m.workbook }));
vi.mock("@/lib/maileroo", () => ({ sendErpSyncFailureAlertEmail: m.send }));
import { buildMetaAdsEmail, sendScheduledMetaAdsEmails } from "./email";
import { GET } from "@/app/api/cron/meta-ads-report-email/route";

const tuesday = new Date("2026-07-21T05:00:00Z");
const template = { companyId: "cosmo", key: META_ADS_REPORT_EMAIL_KEY, recipients: "reports@example.com", ccRecipients: "manager@example.com", subject: "Report {{periodStart}} to {{periodEnd}}", bodyHtml: "<p>Find attached {{periodStart}} to {{periodEnd}}.</p>" };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("META_ACCESS_TOKEN", "test-token"); vi.stubEnv("META_AD_ACCOUNT_ID", "123");
  vi.stubEnv("CRON_SECRET", "cron-test");
  m.vault.mockReturnValue(false); m.templates.mockResolvedValue([template]);
  m.create.mockResolvedValue({ count: 1 }); m.retry.mockResolvedValue({ count: 0 });
  m.find.mockResolvedValue({ id: "log1" }); m.update.mockResolvedValue({}); m.attempt.mockResolvedValue({});
  m.retrieve.mockResolvedValue({ warnings: [] }); m.workbook.mockResolvedValue(Buffer.from("workbook"));
  m.send.mockResolvedValue({ success: true });
});

it("uses Sri Lanka Tuesday 10:30, month-to-cutoff and six inclusive summary months", () => {
  expect(isMetaAdsEmailDue(tuesday)).toBe(true);
  expect(isMetaAdsEmailDue(new Date("2026-07-21T04:59:59Z"))).toBe(false);
  expect(isMetaAdsEmailDue(new Date("2026-07-22T05:00:00Z"))).toBe(false);
  expect(metaAdsEmailPeriod(tuesday)).toEqual({ sendDate: "2026-07-21", from: "2026-07-01", to: "2026-07-18", summaryFrom: "2026-02" });
  expect(metaAdsEmailPeriod(new Date("2026-12-01T05:00Z"))).toMatchObject({ from: "2026-11-01", to: "2026-11-28", summaryFrom: "2026-06" });
  expect(metaAdsEmailPeriod(new Date("2027-01-01T05:00Z"))).toMatchObject({ from: "2026-12-01", to: "2026-12-29", summaryFrom: "2026-07" });
  expect(metaAdsEmailPeriod(new Date("2024-03-02T18:30Z"))).toMatchObject({ sendDate: "2024-03-03", to: "2024-02-29" });
});

it("sends the real generator output with saved To/CC, dates and company-scoped pricing", async () => {
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "sent" }]);
  expect(m.retrieve).toHaveBeenCalledWith(expect.anything(), { account: "act_123", from: "2026-07-01", to: "2026-07-18", summaryFrom: "2026-02" }, expect.any(Function));
  expect(m.prices).toHaveBeenCalledWith({ warnings: [] }, expect.anything(), "cosmo", expect.any(AbortSignal));
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({
    toEmails: ["reports@example.com"], ccEmails: ["manager@example.com"], subject: "Report 2026-07-01 to 2026-07-18",
    html: "<p>Find attached 2026-07-01 to 2026-07-18.</p>",
    attachments: [{ fileName: "Meta Ads Report 2026-07-01 to 2026-07-18.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: Buffer.from("workbook").toString("base64") }],
  }));
});

it("skips Vault, other days and absent or invalid recipients before fetching advertising data", async () => {
  m.vault.mockReturnValue(true); expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([]);
  await expect(buildMetaAdsEmail("cosmo", tuesday)).rejects.toThrow("Vault");
  m.vault.mockReturnValue(false); await sendScheduledMetaAdsEmails(new Date("2026-07-20T05:00Z"));
  m.templates.mockResolvedValue([]); await sendScheduledMetaAdsEmails(tuesday);
  m.templates.mockResolvedValue([{ ...template, recipients: "" }]); await sendScheduledMetaAdsEmails(tuesday);
  m.templates.mockResolvedValue([{ ...template, ccRecipients: "invalid" }]); await sendScheduledMetaAdsEmails(tuesday);
  expect(m.retrieve).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

it("does not regenerate or resend an already reserved delivery", async () => {
  m.create.mockResolvedValue({ count: 0 });
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "already_reserved" }]);
  expect(m.retry).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "cosmo", mailDate: "2026-07-21", part: META_ADS_REPORT_EMAIL_KEY, status: "failed" } }));
  expect(m.retrieve).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

it("retries generation failures but does not send partial attachments", async () => {
  m.create.mockResolvedValue({ count: 0 }); m.retry.mockResolvedValue({ count: 1 });
  m.workbook.mockRejectedValue(new Error("test-token sensitive upstream response"));
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "failed" }]);
  expect(m.send).not.toHaveBeenCalled();
  expect(JSON.stringify(m.update.mock.calls)).not.toContain("test-token");
});

it("keeps ambiguous sends reserved, including a DB error after provider acceptance", async () => {
  m.send.mockRejectedValueOnce(new Error("timeout"));
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "uncertain" }]);
  m.update.mockRejectedValueOnce(new Error("db unavailable"));
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "failed" }]);
  m.update.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("db after send"));
  expect(await sendScheduledMetaAdsEmails(tuesday)).toEqual([{ companyId: "cosmo", status: "uncertain" }]);
});

it("attaches every configured account separately and aborts instead of sending incomplete output", async () => {
  vi.stubEnv("META_AD_ACCOUNT_ID", "123,456");
  const result = await buildMetaAdsEmail("cosmo", tuesday);
  expect(result.attachments.map(a => a.fileName)).toEqual(["Meta Ads Report 2026-07-01 to 2026-07-18 (act_123).xlsx", "Meta Ads Report 2026-07-01 to 2026-07-18 (act_456).xlsx"]);
  await expect(buildMetaAdsEmail("cosmo", tuesday, AbortSignal.abort())).rejects.toThrow();
});

it("requires cron authentication even when CRON_SECRET is missing", async () => {
  const request = (auth?: string) => new NextRequest("http://localhost/api/cron/meta-ads-report-email", { headers: auth ? { authorization: auth } : {} });
  expect((await GET(request())).status).toBe(401);
  expect((await GET(request("Bearer wrong"))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", ""); expect((await GET(request("Bearer "))).status).toBe(401);
  expect(m.templates).not.toHaveBeenCalled();
  vi.stubEnv("CRON_SECRET", "cron-test"); m.vault.mockReturnValue(true);
  expect((await GET(request("Bearer cron-test"))).status).toBe(200);
  expect(m.templates).not.toHaveBeenCalled();
});
