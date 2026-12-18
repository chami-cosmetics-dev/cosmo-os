import "server-only";
import { MetaClient } from "./client";
import { CATEGORIES, category, reportedResult, monthlyRanges, type MetaRow, type ReportData, type ReportInput, type Level } from "./model";

export async function retrieveReport(client: MetaClient, input: ReportInput, progress: (percent: number, message: string) => void): Promise<ReportData> {
  progress(5, "Reading advertising account details");
  const accountInfo = await client.request(input.account, { fields: "id,account_id,name,currency,timezone_name" });
  if (!accountInfo.currency || !accountInfo.timezone_name || accountInfo.id !== input.account) throw new Error("Meta did not return valid account currency and time zone information.");
  const account = accountInfo as ReportData["account"];
  const levels: Record<Level, MetaRow[]> = { account: [], campaign: [], adset: [], ad: [] };
  for (const [i, level] of (["account", "campaign", "adset", "ad"] as const).entries()) {
    progress(10 + i * 10, `Retrieving ${level} performance`);
    levels[level] = await client.insights(input.account, level, input.from, input.to);
  }
  if (levels.account.length > 1) throw new Error("Meta returned multiple account totals for one reporting period.");
  const ids = (level: Level, key: string) => [...new Set(levels[level].map(r => String(r[key])))];
  progress(50, "Reading campaign and advertisement settings");
  const campaigns = await client.metadata(ids("campaign", "campaign_id"), "id,status,effective_status,objective");
  const adsets = await client.metadata(ids("adset", "adset_id"), "id,campaign_id,status,effective_status,optimization_goal,destination_type,promoted_object");
  const ads = await client.metadata(ids("ad", "ad_id"), "id,status,effective_status");
  for (const level of ["campaign", "adset", "ad"] as const) {
    const metadata = level === "campaign" ? campaigns : level === "adset" ? adsets : ads;
    levels[level] = levels[level].map(row => ({ ...row, ...metadata.get(String(row[`${level}_id`])), level }));
  }
  const categories = new Map<string, typeof CATEGORIES[number]>();
  for (const campaign of levels.campaign) {
    const id = String(campaign.campaign_id);
    const children = levels.adset.filter(row => row.campaign_id === id);
    const own = category(campaign, campaign);
    const choices = children.map(row => category(row, row));
    const resolved = choices.length ? choices.every(c => c && c === choices[0]) ? choices[0] : null : own;
    if (resolved && (!own || own === resolved)) categories.set(id, resolved);
    else {
      const labels = [...new Set([reportedResult(campaign, null).label, ...children.map(row => reportedResult(row, null).label)].filter(Boolean))];
      client.warnings.add(`Campaign outside the five template categories: ${String(campaign.campaign_name)} (${id})${labels.length ? ` — ${labels.join(", ")}` : ""}. Its results are reported in Raw Data where supplied by Meta; expenditure is also included in account-wide Monthly Summary.`);
    }
  }
  // Reject incomplete hierarchy rather than silently dropping child spend from category sheets.
  const campaignIds = new Set(ids("campaign", "campaign_id")), adsetIds = new Set(ids("adset", "adset_id"));
  if (levels.adset.some(r => !campaignIds.has(String(r.campaign_id))) || levels.ad.some(r => !campaignIds.has(String(r.campaign_id)) || !adsetIds.has(String(r.adset_id)))) throw new Error("Meta returned an incomplete campaign hierarchy. Generate the report again.");
  const totals: ReportData["totals"] = {};
  for (const [i, cat] of CATEGORIES.entries()) {
    const members = [...categories].filter(([, c]) => c === cat).map(([id]) => id);
    if (!members.length) continue;
    progress(55 + i * 3, `Retrieving deduplicated ${cat} totals`);
    const total = await client.insights(input.account, "account", input.from, input.to, JSON.stringify([{ field: "campaign.id", operator: "IN", value: members }]));
    if (total.length !== 1) throw new Error(`Meta did not provide a complete ${cat} category total.`);
    totals[cat] = total[0];
  }
  const months: ReportData["months"] = [];
  const ranges = monthlyRanges(input.summaryFrom, input.to);
  for (const [i, range] of ranges.entries()) {
    progress(72 + Math.floor(i / ranges.length * 17), `Retrieving Monthly Summary: ${range.from.slice(0, 7)}`);
    const rows = range.from === input.from && range.to === input.to ? levels.account : await client.insights(input.account, "account", range.from, range.to);
    if (rows.length > 1) throw new Error("Meta returned multiple totals for a monthly period.");
    months.push({ ...range, row: rows[0] ?? { spend: 0, reach: 0, actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "0" }] } });
  }
  client.warnings.add("Results (initial) remains blank: no verified public API mapping was found, and this column is blank throughout the supplied Ads Manager export.");
  client.warnings.add("Missing metrics remain blank, not assumed zero. Messaging contacts use unique_actions at each reporting level. Raw Data Results and Cost per result use Meta's result indicators; Results ROAS uses the matching result action value divided by spend when available.");
  if (account.currency !== "LKR") client.warnings.add(`This account reports in ${account.currency}. Currency headings were updated; no currency conversion was applied.`);
  return { input, account, levels, categories, totals, months, warnings: [...client.warnings] };
}
