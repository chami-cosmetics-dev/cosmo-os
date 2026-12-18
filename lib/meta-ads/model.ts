export type Level = "account" | "campaign" | "adset" | "ad";
export const CATEGORIES = ["Messaging Convo", "Website Purchases", "Reach", "Leads", "Likes"] as const;
export type Category = typeof CATEGORIES[number];
export type MetaRow = Record<string, unknown>;
export type ReportInput = { account: string; from: string; to: string; summaryFrom: string };
export type ReportData = { input: ReportInput; account: { id: string; name: string; currency: string; timezone_name: string }; levels: Record<Level, MetaRow[]>; categories: Map<string, Category>; totals: Partial<Record<Category, MetaRow>>; months: { from: string; to: string; row: MetaRow }[]; warnings: string[] };
export const MESSAGE_ACTION = "onsite_conversion.messaging_conversation_started_7d";
export const PURCHASE_ACTION = "offsite_conversion.fb_pixel_purchase";
export const LEAD_ACTION = "onsite_conversion.lead_grouped";
export const NEW_CONTACT_ACTION = "onsite_conversion.messaging_first_reply";
export const CONTACT_ACTION = "onsite_conversion.total_messaging_connection";
// Contacts count people, not repeated messaging events. Verified against the
// supplied November Ads Manager export: all 42 campaign contact cells matched.
export function messagingContacts(row: MetaRow) {
  return { newContacts: action(row, NEW_CONTACT_ACTION, "unique_actions"), contacts: action(row, CONTACT_ACTION, "unique_actions") };
}
export function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
export function action(row: MetaRow, type: string, field = "actions"): number | null {
  if (!Array.isArray(row[field])) return null;
  const matches = (row[field] as MetaRow[]).filter(a => a.action_type === type);
  // Omitted actions are not asserted to be zero; preserve unavailable metrics as blanks.
  return matches.length === 1 ? numeric(matches[0].value) : null;
}
export function ratio(a: number | null, b: number | null, scale = 1) { return a !== null && b !== null && b !== 0 ? a / b * scale : null; }
function indicatorCategory(value: unknown): Category | null {
  if (typeof value !== "string") return null;
  const s = value.replace(/^actions[:.]/, "");
  return s === MESSAGE_ACTION ? "Messaging Convo" : s === PURCHASE_ACTION ? "Website Purchases" : s === "reach" ? "Reach" : s === LEAD_ACTION ? "Leads" : s === "like" ? "Likes" : null;
}
export function category(row: MetaRow, metadata: MetaRow): Category | null {
  const results = Array.isArray(row.results) ? row.results as MetaRow[] : [];
  const indicators = results.map(r => indicatorCategory(r.indicator));
  if (indicators.length) return indicators.every(v => v && v === indicators[0]) ? indicators[0] : null;
  const goal = metadata.optimization_goal;
  const destination = metadata.destination_type;
  const promoted = metadata.promoted_object as MetaRow | undefined;
  if (goal === "CONVERSATIONS") return "Messaging Convo";
  if (goal === "REACH" || metadata.objective === "REACH") return "Reach";
  if (goal === "PAGE_LIKES" || metadata.objective === "PAGE_LIKES") return "Likes";
  if (goal === "LEAD_GENERATION" && destination === "ON_AD") return "Leads";
  if (promoted?.custom_event_type === "PURCHASE" && destination === "WEBSITE") return "Website Purchases";
  return null;
}
export function resultType(cat: Category | null) { return cat === "Messaging Convo" ? "Messaging conversations started" : cat === "Website Purchases" ? "Website purchases" : cat === "Reach" ? "Reach" : cat === "Leads" ? "Leads (form)" : cat === "Likes" ? "Facebook likes" : ""; }
export function result(row: MetaRow, cat: Category | null) { return cat === "Messaging Convo" ? action(row, MESSAGE_ACTION) : cat === "Website Purchases" ? action(row, PURCHASE_ACTION) : cat === "Reach" ? numeric(row.reach) : cat === "Leads" ? action(row, LEAD_ACTION) : cat === "Likes" ? action(row, "like") : null; }
const RESULT_LABELS: Record<string, string> = {
  [MESSAGE_ACTION]: "Messaging conversations started", [PURCHASE_ACTION]: "Website purchases",
  [LEAD_ACTION]: "Leads (form)", "leadgen.other": "Leads (form)", like: "Facebook likes", reach: "Reach",
  total_profile_visits: "Profile visits", video_thruplay_watched_actions: "ThruPlays",
  "onsite_conversion.purchase": "On-Meta purchases", post_interaction_gross: "Post engagements",
};
const normalizeIndicator = (value: string) => value.replace(/^actions[:.]/, "");
function defaultResultValue(entry: MetaRow | undefined): number | null {
  if (!entry || !Array.isArray(entry.values)) return null;
  const values = entry.values as MetaRow[];
  const defaults = values.filter(v => Array.isArray(v.attribution_windows) && v.attribution_windows.includes("default"));
  if (defaults.length === 1) return numeric(defaults[0].value);
  // Explicit attribution windows overlap: never add them or select an arbitrary one.
  return defaults.length === 0 && values.length === 1 && (!Array.isArray(values[0].attribution_windows) || values[0].attribution_windows.length === 0)
    ? numeric(values[0].value) : null;
}
export function reportedResult(row: MetaRow, cat: Category | null) {
  const entries = Array.isArray(row.results) ? row.results as MetaRow[] : [];
  const indicators = [...new Set(entries.map(e => typeof e.indicator === "string" ? normalizeIndicator(e.indicator) : ""))];
  if (entries.length && (indicators.length !== 1 || !indicators[0] || entries.length !== 1)) {
    return { label: "Multiple result types", value: null, cost: null, roas: null, indicator: null };
  }
  const indicator = indicators[0] ?? null;
  const value = entries.length ? defaultResultValue(entries[0]) : result(row, cat);
  const costs = Array.isArray(row.cost_per_result) ? (row.cost_per_result as MetaRow[]).filter(e => typeof e.indicator === "string" && normalizeIndicator(e.indicator) === indicator) : [];
  const apiCost = costs.length === 1 ? defaultResultValue(costs[0]) : null;
  // Reach cost is per 1,000 people; the other supported results are per action.
  const cost = apiCost ?? ratio(numeric(row.spend), value, indicator === "reach" || (!indicator && cat === "Reach") ? 1000 : 1);
  const valueIndicator = typeof row.result_values_performance_indicator === "string" ? row.result_values_performance_indicator : "";
  const valueAction = valueIndicator.startsWith("action_values:") ? valueIndicator.slice("action_values:".length) : null;
  const roasAction = valueAction && valueAction === indicator ? valueAction : !indicator && cat === "Website Purchases" ? PURCHASE_ACTION : null;
  return { label: indicator ? RESULT_LABELS[indicator] ?? indicator : resultType(cat), value, cost,
    roas: roasAction ? ratio(action(row, roasAction, "action_values"), numeric(row.spend)) : null, indicator };
}
export function monthEnd(month: string) { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
export function monthlyRanges(start: string, end: string) {
  const ranges: { from: string; to: string }[] = [];
  let month = start;
  while (month <= end.slice(0, 7)) {
    ranges.push({ from: `${month}-01`, to: monthEnd(month) < end ? monthEnd(month) : end });
    const [y, m] = month.split("-").map(Number);
    month = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    if (ranges.length > 37) throw new Error("Monthly Summary is limited to 37 months.");
  }
  return ranges;
}
