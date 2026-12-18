import { beforeEach, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { MetaClient } from "./client";
import { metaConfig, normalizeAccount } from "./config";
import { action, category, MESSAGE_ACTION, PURCHASE_ACTION, NEW_CONTACT_ACTION, CONTACT_ACTION, messagingContacts, reportedResult, monthEnd, monthlyRanges, type ReportData } from "./model";
import { reportInput } from "./validation";
import { retrieveReport } from "./report";
import { buildMetaWorkbook } from "./workbook";

const config = { token: "private-token", accounts: ["act_123"], version: "v27.0", proof: "private-proof" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const input = { account: "act_123", from: "2026-11-01", to: "2026-11-30", summaryFrom: "2026-11" };
beforeEach(() => { vi.unstubAllEnvs(); });
it("normalizes configured account prefixes without a company binding", () => {
  expect(normalizeAccount(" act_act_123 ")).toBe("act_123");
  vi.stubEnv("META_ACCESS_TOKEN", "secret"); vi.stubEnv("META_AD_ACCOUNT_ID", "123,act_123,456");
  expect(metaConfig().accounts).toEqual(["act_123", "act_456"]);
});
it("validates calendar dates, range order and historical month bounds", () => {
  expect(reportInput.safeParse(input).success).toBe(true);
  for (const patch of [{ from: "2026-02-30" }, { to: "2026-10-01" }, { summaryFrom: "2026-12" }, { summaryFrom: "2020-01" }, { account: "https://evil" }]) expect(reportInput.safeParse({ ...input, ...patch }).success).toBe(false);
  expect(monthEnd("2024-02")).toBe("2024-02-29");
  expect(monthlyRanges("2026-10", "2026-11-15")).toEqual([{ from: "2026-10-01", to: "2026-10-31" }, { from: "2026-11-01", to: "2026-11-15" }]);
});
it("extracts exact action types without combining parent and child metrics or inventing zero", () => {
  expect(action({ actions: [{ action_type: "purchase", value: "30" }, { action_type: PURCHASE_ACTION, value: "12" }] }, PURCHASE_ACTION)).toBe(12);
  expect(action({ actions: [] }, PURCHASE_ACTION)).toBeNull();
  expect(action({ actions: [{ action_type: PURCHASE_ACTION, value: "0" }] }, PURCHASE_ACTION)).toBe(0);
});
it("categorizes by verified indicators or metadata, never misleading names", () => {
  expect(category({ campaign_name: "Website Purchases" }, { optimization_goal: "CONVERSATIONS" })).toBe("Messaging Convo");
  expect(category({ results: [{ indicator: `actions:${PURCHASE_ACTION}` }] }, {})).toBe("Website Purchases");
  expect(category({}, { promoted_object: { custom_event_type: "PURCHASE" }, destination_type: "APP" })).toBeNull();
  expect(category({}, { optimization_goal: "LEAD_GENERATION", destination_type: "ON_AD" })).toBe("Leads");
  expect(category({ campaign_name: "Facebook Likes" }, {})).toBeNull();
});
it("uses unique contacts rather than higher event counts from the verified November export", () => {
  const row = { actions: [{ action_type: NEW_CONTACT_ACTION, value: "2043" }, { action_type: CONTACT_ACTION, value: "2557" }],
    unique_actions: [{ action_type: NEW_CONTACT_ACTION, value: "2015" }, { action_type: CONTACT_ACTION, value: "2347" }] };
  expect(messagingContacts(row)).toEqual({ newContacts: 2015, contacts: 2347 });
  expect(messagingContacts({ actions: row.actions })).toEqual({ newContacts: null, contacts: null });
  expect(messagingContacts({ unique_actions: [{ action_type: CONTACT_ACTION, value: "0" }] }).contacts).toBe(0);
});
it("preserves Meta result types outside the template categories and the default attribution value", () => {
  for (const [indicator, label] of [["total_profile_visits", "Profile visits"], ["video_thruplay_watched_actions", "ThruPlays"], ["actions:post_interaction_gross", "Post engagements"], ["actions:onsite_conversion.purchase", "On-Meta purchases"]]) {
    expect(reportedResult({ spend: "100", results: [{ indicator, values: [{ value: "50", attribution_windows: ["default"] }, { value: "45", attribution_windows: ["7d_click"] }] }] }, null))
      .toMatchObject({ label, value: 50, cost: 2 });
  }
  expect(reportedResult({ results: [{ indicator: "total_profile_visits" }] }, null)).toMatchObject({ label: "Profile visits", value: null });
  expect(reportedResult({ results: [{ indicator: "reach", values: [{ value: "10", attribution_windows: ["1d_click"] }, { value: "20", attribution_windows: ["7d_click"] }] }] }, null).value).toBeNull();
  expect(reportedResult({ results: [{ indicator: "reach" }, { indicator: "actions:like" }] }, "Likes")).toMatchObject({ label: "Multiple result types", value: null, cost: null });
});
it("uses native cost per result including reach's per-thousand unit and exact result ROAS", () => {
  const reach = { spend: "6241.22", results: [{ indicator: "reach", values: [{ value: "146666" }] }], cost_per_result: [{ indicator: "reach", values: [{ value: "42.55396615" }] }] };
  expect(reportedResult(reach, "Reach").cost).toBe(42.55396615);
  expect(reportedResult({ ...reach, cost_per_result: undefined }, "Reach").cost).toBeCloseTo(42.55396615);
  const row = { spend: "100", results: [{ indicator: "actions:onsite_conversion.purchase", values: [{ value: "3", attribution_windows: ["default"] }] }],
    result_values_performance_indicator: "action_values:onsite_conversion.purchase", action_values: [{ action_type: "onsite_conversion.purchase", value: "600" }, { action_type: PURCHASE_ACTION, value: "900" }] };
  expect(reportedResult(row, null).roas).toBe(6);
  expect(reportedResult({ ...row, result_values_performance_indicator: `action_values:${PURCHASE_ACTION}` }, null).roas).toBeNull();
});
it("paginates using cursors, deduplicates IDs and never follows external next URLs", async () => {
  const row = { ad_id: "1", date_start: input.from, date_stop: input.to };
  const fetcher = vi.fn().mockResolvedValueOnce(json({ data: [row], paging: { next: "https://evil.invalid/?access_token=private-token", cursors: { after: "two" } } })).mockResolvedValueOnce(json({ data: [row, { ...row, ad_id: "2" }] }));
  const client = new MetaClient(config, new AbortController().signal, fetcher);
  expect(await client.pages("act_123/insights", {})).toHaveLength(2);
  expect(fetcher.mock.calls[1][0]).toContain("https://graph.facebook.com/v27.0/act_123/insights?");
  expect(fetcher.mock.calls[1][0]).toContain("after=two");
  expect(fetcher.mock.calls[0][0]).not.toContain("private-token");
});
it("fails on broken pagination instead of returning an incomplete workbook", async () => {
  const fetcher = vi.fn().mockResolvedValue(json({ data: [], paging: { next: "next" } }));
  await expect(new MetaClient(config, new AbortController().signal, fetcher).pages("act_123/insights", {})).rejects.toThrow("pagination did not complete");
});
it("reads metadata by object ID without the deprecated ids parameter and limits concurrency", async () => {
  let active = 0, peak = 0;
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    const parsed = new URL(String(url));
    expect(parsed.searchParams.has("ids")).toBe(false);
    expect(parsed.searchParams.get("fields")).toBe("id,status");
    active--;
    return json({ id: parsed.pathname.split("/").at(-1), status: "ACTIVE" });
  });
  const rows = await new MetaClient(config, new AbortController().signal, fetcher).metadata(["1", "2", "3", "4", "5", "1"], "id,status");
  expect([...rows.keys()]).toEqual(["1", "2", "3", "4", "5"]);
  expect(fetcher).toHaveBeenCalledTimes(5); expect(peak).toBeLessThanOrEqual(4);
});
it("fails metadata retrieval rather than skipping missing objects", async () => {
  const fetcher = vi.fn().mockResolvedValue(json({ id: "different" }));
  await expect(new MetaClient(config, new AbortController().signal, fetcher).metadata(["123"], "id")).rejects.toThrow("Required campaign metadata");
});
it("shows actionable code-100 details with credentials redacted", async () => {
  const fetcher = vi.fn().mockResolvedValue(json({ error: { code: 100, message: "The ids query parameter is deprecated. private-token private-proof" } }, 400));
  const error = await new MetaClient(config, new AbortController().signal, fetcher).request("123").catch(e => e);
  expect(error.message).toContain("ids query parameter is deprecated");
  expect(error.message).not.toContain("private-token"); expect(error.message).not.toContain("private-proof");
});
it("does not retry expired tokens and never exposes provider secrets", async () => {
  const fetcher = vi.fn().mockResolvedValue(json({ error: { code: 190, message: "private-token" } }, 400));
  await expect(new MetaClient(config, new AbortController().signal, fetcher).request("act_123")).rejects.toThrow("invalid or expired");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("backs off rate limits and negotiates only explicitly unsupported optional fields", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ error: { code: 4 } }, 429))
    .mockResolvedValueOnce(json({ error: { code: 100, message: "results is not valid for fields param" } }, 400))
    .mockResolvedValueOnce(json({ data: [] }));
  const sleep = vi.fn().mockResolvedValue(undefined), client = new MetaClient(config, new AbortController().signal, fetcher, sleep);
  expect(await client.insights("act_123", "ad", input.from, input.to)).toEqual([]);
  expect(sleep).toHaveBeenCalledTimes(1); expect([...client.warnings][0]).toContain("results");
  const fields = new URL(fetcher.mock.calls[2][0]).searchParams.get("fields")!;
  expect(fields.split(",")).not.toContain("results"); expect(fields.split(",")).toContain("spend");
});
it("falls back to a read-only Meta asynchronous report run on data limits", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ error: { code: 100, error_subcode: 1487534 } }, 400))
    .mockResolvedValueOnce(json({ report_run_id: "789" }))
    .mockResolvedValueOnce(json({ async_status: "Job Completed" }))
    .mockResolvedValueOnce(json({ data: [] }));
  expect(await new MetaClient(config, new AbortController().signal, fetcher, async () => {}).insights("act_123", "ad", input.from, input.to)).toEqual([]);
  expect(fetcher.mock.calls[1][1].method).toBe("POST");
  expect(fetcher.mock.calls[3][0]).toContain("/789/insights");
});

function fixture(): ReportData {
  const campaign = { id: "1", campaign_id: "1", campaign_name: "=literal campaign", spend: "100", clicks: "20", impressions: "1000", reach: "80", level: "campaign", actions: [{ action_type: PURCHASE_ACTION, value: "3" }], action_values: [{ action_type: PURCHASE_ACTION, value: "900" }] };
  const set = { ...campaign, id: "2", adset_id: "2", adset_name: "Set", level: "adset" };
  return { input, account: { id: "act_123", name: "Cosmo", currency: "LKR", timezone_name: "Asia/Colombo" }, levels: { account: [campaign], campaign: [campaign], adset: [set], ad: [
    { ...set, id: "3", ad_id: "3", ad_name: "Same name", level: "ad", effective_status: "ARCHIVED" },
    { ...set, id: "4", ad_id: "4", ad_name: "Same name", level: "ad", spend: "10", actions: [{ action_type: PURCHASE_ACTION, value: "1" }] },
  ] }, categories: new Map([["1", "Website Purchases"]]), totals: { "Website Purchases": campaign }, months: [{ from: input.from, to: input.to, row: { spend: "100", reach: "80", actions: [{ action_type: MESSAGE_ACTION, value: "40" }] } }], warnings: ["Test warning"] };
}
it("preserves seven template sheets, blank columns and styles, editable prices and dynamic formulas", async () => {
  const buffer = await buildMetaWorkbook(fixture());
  const w = new ExcelJS.Workbook(); await w.xlsx.load(buffer);
  expect(w.worksheets.map(s => s.name)).toEqual(["Messaging Convo", "Website Purchases", "Reach", "Leads", "Likes", "Monthly Summary", "Raw Data"]);
  const s = w.getWorksheet("Website Purchases")!;
  expect(s.getCell("B4").value).toBe("=literal campaign"); expect(s.getCell("B4").type).toBe(ExcelJS.ValueType.String);
  expect(s.getCell("D6").value).toBe("Same name"); expect(s.getCell("D7").value).toBe("Same name");
  expect(s.getCell("E6").value).toBe("archived"); expect(s.getCell("G7").value).toBe(10);
  expect(s.getCell("L6").value).toBeNull(); expect(s.getCell("M6").formula).toBe('IF(OR(H6="",L6=""),"",H6*L6)');
  expect(s.getCell("M5").formula).toBe('IF(COUNT(M6,M7)<2,"",SUM(M6,M7))');
  expect(s.getCell("M2").formula).toBe('IF(COUNT(M4)<1,"",SUM(M4))');
  expect(s.getCell("G2").value).toBe(100); expect(s.getCell("J4").value).toBe(9);
  expect(s.getCell("B3").fill).toMatchObject({ fgColor: { argb: "FF1F4E78" } });
  expect(w.getWorksheet("Raw Data")!.getCell("R1").value).toBeNull();
  expect(w.getWorksheet("Monthly Summary")!.getCell("C5").value).toBe(40);
  expect(w.getWorksheet("Monthly Summary")!.getCell("D4").value).toBeNull();
  const zip = await JSZip.loadAsync(buffer);
  expect(await zip.file("xl/workbook.xml")!.async("string")).toContain('fullCalcOnLoad="1"');
});
it("generates a valid empty workbook without any retained November sample data", async () => {
  const data = fixture(); data.levels = { account: [], campaign: [], adset: [], ad: [] }; data.categories.clear(); data.totals = {};
  const w = new ExcelJS.Workbook(); await w.xlsx.load(await buildMetaWorkbook(data));
  expect(w.getWorksheet("Website Purchases")!.getCell("B4").value).toBeNull();
  expect(w.getWorksheet("Raw Data")!.rowCount).toBe(1);
  expect(w.getWorksheet("Messaging Convo")!.getCell("F2").value).toBeNull();
});
it("prefills Shopify prices and caches calculated sales and subtotals while retaining editable formulas", async () => {
  const data = fixture();
  data.levels.ad[0].catalogPrice = 4200;
  data.levels.ad[1].catalogPrice = 3000;
  const w = new ExcelJS.Workbook(); await w.xlsx.load(await buildMetaWorkbook(data));
  const s = w.getWorksheet("Website Purchases")!;
  expect(s.getCell("L6").value).toBe(4200);
  expect(s.getCell("M6").result).toBe(12600);
  expect(s.getCell("M6").formula).toBe('IF(OR(H6="",L6=""),"",H6*L6)');
  expect(s.getCell("M5").result).toBe(15600);
  expect(s.getCell("M4").result).toBe(15600);
  expect(s.getCell("M2").result).toBe(15600);
});
it("omits zero-spend detail rows and updates sales formulas without changing summary totals", async () => {
  const data = fixture();
  data.levels.ad[1].spend = "0.00";
  data.levels.campaign.push({ ...data.levels.campaign[0], campaign_id: "zero", campaign_name: "Zero campaign", spend: 0 });
  data.categories.set("zero", "Website Purchases");
  data.levels.adset.push({ ...data.levels.adset[0], adset_id: "zero-set", adset_name: "Zero set", spend: "0" });
  const w = new ExcelJS.Workbook(); await w.xlsx.load(await buildMetaWorkbook(data));
  const s = w.getWorksheet("Website Purchases")!;
  expect(s.getCell("D7").value).toBeNull();
  expect(s.getCell("M5").formula).toBe('IF(COUNT(M6)<1,"",SUM(M6))');
  expect(s.getCell("G2").value).toBe(100);
  expect(w.getWorksheet("Monthly Summary")!.getCell("C5").value).toBe(40);
  const raw = w.getWorksheet("Raw Data")!;
  expect(raw.rowCount).toBe(4);
  raw.eachRow((row, n) => { if (n > 1) expect(Number(row.getCell(9).value)).not.toBe(0); });
});
it("retrieves all four levels and independent monthly account totals without a database", async () => {
  const client = new MetaClient(config, new AbortController().signal);
  vi.spyOn(client, "request").mockResolvedValue({ id: "act_123", name: "Cosmo", currency: "LKR", timezone_name: "Asia/Colombo" });
  vi.spyOn(client, "insights").mockResolvedValue([]);
  vi.spyOn(client, "metadata").mockResolvedValue(new Map());
  const data = await retrieveReport(client, { ...input, summaryFrom: "2026-10" }, () => {});
  expect(client.insights).toHaveBeenCalledWith("act_123", "account", "2026-10-01", "2026-10-31");
  expect(data.months).toHaveLength(2);
  expect(data.warnings.some(w => w.includes("Results (initial)"))).toBe(true);
});
it("writes verified contact fields and uncategorised campaign results into the workbook", async () => {
  const data = fixture();
  const message = { ...data.levels.campaign[0], campaign_id: "10", unique_actions: [{ action_type: NEW_CONTACT_ACTION, value: "2015" }, { action_type: CONTACT_ACTION, value: "2347" }] };
  const other = { ...data.levels.campaign[0], campaign_id: "11", results: [{ indicator: "video_thruplay_watched_actions", values: [{ value: "50", attribution_windows: ["default"] }] }] };
  data.levels.campaign.push(message, other); data.categories.set("10", "Messaging Convo"); data.totals["Messaging Convo"] = message;
  const w = new ExcelJS.Workbook(); await w.xlsx.load(await buildMetaWorkbook(data));
  expect(w.getWorksheet("Messaging Convo")!.getCell("K2").value).toBe(2015);
  expect(w.getWorksheet("Messaging Convo")!.getCell("L4").value).toBe(2347);
  const raw = w.getWorksheet("Raw Data")!;
  const otherRow = raw.getRows(2, raw.rowCount - 1)!.find(r => r.getCell(6).value === "ThruPlays")!;
  expect(otherRow.getCell(7).value).toBe(50); expect(otherRow.getCell(8).value).toBe(2);
  const contactRow = raw.getRows(2, raw.rowCount - 1)!.find(r => r.getCell(26).value === 2015)!;
  expect(contactRow.getCell(27).value).toBe(2347);
});
