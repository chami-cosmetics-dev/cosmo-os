import "server-only";
import ExcelJS from "exceljs";
import path from "node:path";
import { CATEGORIES, MESSAGE_ACTION, PURCHASE_ACTION, action, numeric, ratio, result, reportedResult, messagingContacts, monthEnd, type Category, type MetaRow, type ReportData } from "./model";

const copy = <T,>(v: T): T => structuredClone(v);
function metrics(row: MetaRow, cat: Category | null) {
  const spend = numeric(row.spend), purchases = action(row, PURCHASE_ACTION), messages = action(row, MESSAGE_ACTION);
  const clicks = numeric(row.clicks), impressions = numeric(row.impressions), reach = numeric(row.reach), link = numeric(row.inline_link_clicks);
  const results = result(row, cat), landing = action(row, "landing_page_view");
  return { spend, purchases, messages, results, impressions, reach, ...messagingContacts(row),
    cpc: ratio(spend, clicks), ctr: ratio(clicks, impressions, 100), cost: ratio(spend, results),
    purchaseCost: ratio(spend, purchases), messageCost: ratio(spend, messages),
    frequency: ratio(impressions, reach), cpm: ratio(spend, impressions, 1000),
    carts: action(row, "offsite_conversion.fb_pixel_add_to_cart"),
    roas: ratio(action(row, PURCHASE_ACTION, "action_values"), spend),
    purchaseRoas: action(row, "omni_purchase", "purchase_roas"),
    likes: action(row, "like"), landing, landingCost: ratio(spend, landing), link, linkCost: ratio(spend, link) };
}
function values(row: MetaRow, cat: Category) {
  const m = metrics(row, cat);
  switch (cat) {
    case "Messaging Convo": return [m.spend, m.cpc, m.ctr, m.messages, m.messageCost, m.newContacts, m.contacts];
    case "Website Purchases": return [m.spend, m.purchases, m.purchaseCost, m.roas, m.carts, null, null];
    case "Reach": return [m.spend, m.impressions, m.reach, m.frequency, m.cpm];
    case "Leads": return [m.cost, m.spend, m.reach, m.results];
    case "Likes": return [m.results, m.cost, m.spend, m.reach];
  }
}
export async function buildMetaWorkbook(data: ReportData) {
  // Filter detail rows only; keep Meta's independently retrieved summary totals.
  const levels = {
    campaign: data.levels.campaign.filter(row => numeric(row.spend) !== 0),
    adset: data.levels.adset.filter(row => numeric(row.spend) !== 0),
    ad: data.levels.ad.filter(row => numeric(row.spend) !== 0),
  };
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path.join(process.cwd(), "lib/meta-ads/template.xlsx"));
  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.creator = "Cosmo OS";
  const status = (row: MetaRow) => String(row.effective_status ?? row.status ?? "").toLowerCase();
  const sort = (a: MetaRow, b: MetaRow) => (numeric(b.spend) ?? 0) - (numeric(a.spend) ?? 0) || String(a.id).localeCompare(String(b.id));
  for (const cat of CATEGORIES) {
    const sheet = workbook.getWorksheet(cat)!;
    const nested = cat === "Website Purchases" || cat === "Reach";
    const startMetric = nested ? 7 : 6;
    const count = cat === "Website Purchases" ? 13 : cat === "Messaging Convo" ? 12 : cat === "Reach" ? 11 : 9;
    const samples = { campaign: 4, adset: cat === "Website Purchases" ? 5 : 4, ad: cat === "Website Purchases" ? 6 : 5 };
    const styles = Object.fromEntries(Object.entries(samples).map(([level, n]) => [level, { height: sheet.getRow(n).height, cells: Array.from({ length: count }, (_, i) => copy(sheet.getCell(n, i + 1).style)) }])) as Record<string, { height?: number; cells: Partial<ExcelJS.Style>[] }>;
    // ExcelJS does not reliably splice an entire trailing range in one call.
    for (let n = sheet.rowCount; n >= 4; n--) sheet.spliceRows(n, 1);
    // Reference row 1 contained old ad-hoc calculations; replace with provenance.
    sheet.getCell("B1").value = `${data.input.from} to ${data.input.to} · ${data.account.currency} · ${data.account.timezone_name}`;
    sheet.getCell("B1").font = { name: "Calibri", size: 10, italic: true };
    sheet.getRow(2).eachCell({ includeEmpty: true }, cell => { cell.value = null; });
    sheet.getCell("B2").value = "Grand Total";
    values(data.totals[cat] ?? {}, cat).forEach((v, i) => { sheet.getCell(2, startMetric + i).value = v; });
    const campaignSales: string[] = [];
    function append(row: MetaRow, level: "campaign" | "adset" | "ad") {
      const r = sheet.addRow([]);
      if (styles[level].height !== undefined) r.height = styles[level].height;
      styles[level].cells.forEach((style, i) => { r.getCell(i + 1).style = copy(style); });
      const label = level === "campaign" ? row.campaign_name : level === "adset" ? row.adset_name : row.ad_name;
      r.getCell(level === "campaign" ? 2 : nested ? level === "adset" ? 3 : 4 : 3).value = String(label ?? "");
      if (level === "campaign") { r.getCell(3).value = "All"; if (nested) r.getCell(4).value = "All"; }
      if (level === "adset") r.getCell(4).value = "All";
      r.getCell(nested ? 5 : 4).value = status(row);
      r.getCell(nested ? 6 : 5).value = level;
      values(row, cat).forEach((v, i) => { r.getCell(startMetric + i).value = v; });
      if (cat === "Website Purchases" && level === "ad") {
        const price = numeric(row.catalogPrice), purchases = action(row, PURCHASE_ACTION);
        r.getCell(12).value = price;
        r.getCell(12).note = typeof row.catalogPriceNote === "string" ? row.catalogPriceNote : "No unambiguous Shopify price match. Enter product price; otherwise estimated sales remain incomplete.";
        r.getCell(13).value = { formula: `IF(OR(H${r.number}="",L${r.number}=""),"",H${r.number}*L${r.number})`, result: price !== null && purchases !== null ? price * purchases : "" };
      }
      return r.number;
    }
    function salesSubtotal(r: number, cells: string[]) {
      if (!cells.length) return;
      // Blank if any child is incomplete, so entered prices cannot imply complete sales.
      const amounts = cells.map(address => sheet.getCell(address).result);
      const total = amounts.every(v => typeof v === "number") ? amounts.reduce<number>((sum, v) => sum + Number(v), 0) : "";
      sheet.getCell(r, 13).value = { formula: `IF(COUNT(${cells.join(",")})<${cells.length},"",SUM(${cells.join(",")}))`, result: total };
    }
    for (const campaign of levels.campaign.filter(r => data.categories.get(String(r.campaign_id)) === cat).sort(sort)) {
      const cr = cat === "Reach" ? 0 : append(campaign, "campaign"), campaignId = campaign.campaign_id;
      const subtotals: string[] = [];
      if (nested) {
        for (const set of levels.adset.filter(r => r.campaign_id === campaignId).sort(sort)) {
          const sr = append(set, "adset"), sales: string[] = [];
          if (cat === "Reach") sheet.getCell(sr, 2).value = String(campaign.campaign_name ?? "");
          for (const ad of levels.ad.filter(r => r.adset_id === set.adset_id && r.campaign_id === campaignId).sort(sort)) sales.push(`M${append(ad, "ad")}`);
          if (cat === "Website Purchases") { salesSubtotal(sr, sales); subtotals.push(`M${sr}`); }
        }
      } else for (const ad of levels.ad.filter(r => r.campaign_id === campaignId).sort(sort)) append(ad, "ad");
      if (cat === "Website Purchases") { salesSubtotal(cr, subtotals); campaignSales.push(`M${cr}`); }
    }
    if (cat === "Website Purchases") salesSubtotal(2, campaignSales);
    // Warnings travel with the file without changing its seven-sheet layout.
    sheet.getCell("B2").note = "Direct Meta category-level total. Unique metrics are not summed from child rows.\n" + data.warnings.join("\n");
    if (sheet.autoFilter) sheet.autoFilter = { from: { row: 3, column: 2 }, to: { row: Math.max(3, sheet.rowCount), column: count } };
  }
  const summary = workbook.getWorksheet("Monthly Summary")!;
  const monthStyles = Array.from({ length: 5 }, (_, i) => copy(summary.getCell(i + 2, 3).style));
  summary.unMergeCells("C2:H2");
  for (let col = 3; col <= Math.max(8, data.months.length + 2); col++) for (let row = 2; row <= 6; row++) { summary.getCell(row, col).value = null; summary.getCell(row, col).style = {}; }
  for (const [i, month] of data.months.entries()) {
    const col = i + 3;
    summary.getColumn(col).width = summary.getColumn(3).width ?? 18;
    monthStyles.forEach((style, r) => { summary.getCell(r + 2, col).style = copy(style); });
    const label = new Date(`${month.from}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    summary.getCell(3, col).value = label + (month.to !== monthEnd(month.from.slice(0, 7)) ? ` (through ${month.to}, partial)` : "");
    summary.getCell(3, col).alignment = { ...summary.getCell(3, col).alignment, wrapText: true };
    [numeric(month.row.spend), action(month.row, MESSAGE_ACTION), numeric(month.row.reach)].forEach((v, r) => { summary.getCell(r + 4, col).value = v; });
  }
  if (data.months.length > 1) summary.mergeCells(2, 3, 2, data.months.length + 2);
  summary.getCell("C2").value = "Month";
  summary.getCell("B1").value = `${data.account.name} · ${data.account.currency} · ${data.account.timezone_name}`;
  summary.getCell("B2").note = data.warnings.join("\n");
  const raw = workbook.getWorksheet("Raw Data")!;
  for (let n = raw.rowCount; n >= 2; n--) raw.spliceRows(n, 1);
  const all = [...data.levels.campaign].sort(sort).flatMap(campaign => [campaign,
    ...data.levels.adset.filter(set => set.campaign_id === campaign.campaign_id).sort(sort).flatMap(set => [set,
      ...data.levels.ad.filter(ad => ad.campaign_id === campaign.campaign_id && ad.adset_id === set.adset_id).sort(sort),
    ]),
  ]);
  for (const row of all) {
    if (numeric(row.spend) === 0) continue;
    const cat = data.categories.get(String(row.campaign_id)) ?? null, m = metrics(row, cat);
    const reported = reportedResult(row, cat);
    const r = raw.addRow([String(row.campaign_name ?? ""), String(row.adset_name ?? "All"), String(row.ad_name ?? "All"), status(row), row.level,
      reported.label, reported.value, reported.cost, m.spend, m.impressions, m.reach, row.quality_ranking ?? null, row.engagement_rate_ranking ?? null, row.conversion_rate_ranking ?? null,
      m.frequency, m.link, m.linkCost, null, m.cpm, null, null, m.ctr, m.purchaseRoas, m.purchases, m.purchaseCost,
      m.newContacts, m.contacts, m.messages, m.messageCost, m.likes, m.landing, m.landingCost, m.carts,
      typeof row.result_values_performance_indicator === "string" ? row.result_values_performance_indicator : null,
      reported.roas, m.cpc, data.input.from, data.input.to, null]);
    r.getCell(1).note = `Campaign ID: ${row.campaign_id}; Ad set ID: ${row.adset_id ?? ""}; Ad ID: ${row.ad_id ?? ""}`;
    r.eachCell(cell => { if (typeof cell.value === "number") cell.numFmt = Number.isInteger(cell.value) ? "#,##0" : "#,##0.00"; });
  }
  raw.getCell("A1").note = data.warnings.join("\n") + "\nRaw rows contain overlapping levels; do not sum all rows. CTR is Meta's percentage value (e.g. 3.5 means 3.5%). Attribution: unified ad-set settings; no breakdowns.";
  raw.getCell("Z1").note = "unique_actions: onsite_conversion.messaging_first_reply. Unique new contacts, not total first-reply events.";
  raw.getCell("AA1").note = "unique_actions: onsite_conversion.total_messaging_connection. Unique total contacts, not total connection events.";
  raw.getCell("H1").note = "Meta cost_per_result for the returned result indicator. Reach uses cost per 1,000 people reached.";
  raw.getCell("AM1").note = "Results (initial) has no verified public Insights API mapping and was blank throughout the supplied export. It is not substituted with Results or first-conversion attribution.";
  for (const sheet of workbook.worksheets) sheet.eachRow(row => row.eachCell(cell => {
    if (typeof cell.value === "string" && cell.value.includes("Amount spent (LKR)")) cell.value = cell.value.replace("(LKR)", `(${data.account.currency})`);
  }));
  return workbook.xlsx.writeBuffer();
}
