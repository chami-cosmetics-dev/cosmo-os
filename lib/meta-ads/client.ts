import "server-only";
import type { MetaConfig } from "./config";
import type { Level, MetaRow } from "./model";

export class MetaError extends Error {
  constructor(public code: number, public subcode: number, public detail: string, public transient = false) {
    super(code === 190 ? "Meta access token is invalid or expired. Ask an administrator to update it."
      : [10, 200, 294].includes(code) ? "Meta denied access. Verify ads_read permission and advertising account access."
      : code === 100 ? `Meta rejected a reporting parameter (code 100). ${detail}`
      : `Meta reporting request failed (code ${code}). Try a smaller date range or ask an administrator to check the integration.`);
  }
}
const BASE = ["account_id", "account_name", "account_currency", "date_start", "date_stop", "spend", "impressions", "reach", "clicks", "actions"];
const OPTIONAL = ["frequency", "cpc", "cpm", "ctr", "inline_link_clicks", "cost_per_inline_link_click", "action_values", "cost_per_action_type", "purchase_roas", "website_purchase_roas", "results", "cost_per_result", "result_values_performance_indicator", "unique_actions"];
const IDS: Record<Level, string[]> = { account: [], campaign: ["campaign_id", "campaign_name", "objective"], adset: ["campaign_id", "campaign_name", "adset_id", "adset_name", "objective"], ad: ["campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "objective"] };
export class MetaClient {
  readonly warnings = new Set<string>();
  private unsupported = new Set<string>();
  constructor(private config: MetaConfig, private signal: AbortSignal, private fetcher: typeof fetch = fetch, private sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))) {}
  async request(path: string, params: Record<string, string> = {}, method: "GET" | "POST" = "GET"): Promise<MetaRow> {
    // Only fixed Graph paths, never follow provider-supplied next URLs containing credentials.
    if (!/^(?:act_\d+|\d+)?(?:\/insights)?$/.test(path)) throw new Error("Invalid Meta reporting path.");
    const query = new URLSearchParams(params);
    if (this.config.proof) query.set("appsecret_proof", this.config.proof);
    for (let attempt = 0; attempt < 4; attempt++) {
      this.signal.throwIfAborted();
      let response: Response;
      try {
        response = await this.fetcher(`https://graph.facebook.com/${this.config.version}/${path}${method === "GET" ? `?${query}` : ""}`, {
          method, headers: { Authorization: `Bearer ${this.config.token}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
          ...(method === "POST" ? { body: query.toString() } : {}), cache: "no-store", redirect: "error",
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(25000)]),
        });
      } catch {
        this.signal.throwIfAborted();
        if (attempt === 3) throw new MetaError(2, 0, "timeout", true);
        await this.sleep(500 * 2 ** attempt); continue;
      }
      const json = await response.json().catch(() => null);
      if (!json || typeof json !== "object") throw new MetaError(response.status, 0, "Invalid response");
      if (json.error || !response.ok) {
        const e = json.error ?? {};
        const code = Number(e.code) || response.status;
        const transient = ![190, 10, 200, 294].includes(code) && (e.is_transient || [1, 2, 4, 17, 32, 613, 80004, 429].includes(code) || response.status >= 500);
        let detail = String(e.message ?? "");
        for (const secret of [this.config.token, this.config.proof, process.env.META_APP_SECRET].filter(Boolean) as string[]) detail = detail.split(secret).join("[redacted]");
        detail = detail.replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]").replace(/((?:access_token|appsecret_proof|client_secret)=)[^\s&]+/gi, "$1[redacted]").replace(/<[^>]*>/g, "").replace(/[\r\n\t]+/g, " ").slice(0, 500);
        const error = new MetaError(code, Number(e.error_subcode) || 0, detail, Boolean(transient));
        if (!transient || attempt === 3) throw error;
        const retry = Number(response.headers.get("retry-after"));
        await this.sleep(Math.min(15000, Math.max(500 * 2 ** attempt, Number.isFinite(retry) ? retry * 1000 : 0))); continue;
      }
      return json;
    }
    throw new Error("Meta reporting retries exhausted.");
  }
  async pages(path: string, params: Record<string, string>): Promise<MetaRow[]> {
    const rows: MetaRow[] = [], cursors = new Set<string>(), records = new Map<string, string>();
    let after = "";
    for (let page = 0; page < 1000; page++) {
      const json = await this.request(path, { ...params, limit: "500", ...(after ? { after } : {}) });
      if (!Array.isArray(json.data)) throw new Error("Meta returned an invalid reporting page.");
      for (const row of json.data as MetaRow[]) {
        const id = row.ad_id ?? row.adset_id ?? row.campaign_id ?? row.account_id;
        if (!id) throw new Error("Meta returned a report row without an identifier.");
        const key = `${id}|${row.date_start}|${row.date_stop}`, value = JSON.stringify(row);
        if (records.has(key) && records.get(key) !== value) throw new Error("Meta returned conflicting duplicate report records. Generate the report again.");
        if (!records.has(key)) { records.set(key, value); rows.push(row); }
      }
      if (rows.length > 100000) throw new Error("This report exceeds 100,000 rows. Select a smaller period.");
      const paging = json.paging as { next?: string; cursors?: { after?: string } } | undefined;
      if (!paging?.next) return rows;
      after = paging.cursors?.after ?? "";
      if (!after || cursors.has(after)) throw new Error("Meta pagination did not complete. No report was generated.");
      cursors.add(after);
    }
    throw new Error("Meta pagination exceeded the reporting limit. Select a smaller period.");
  }
  async insights(account: string, level: Level, from: string, to: string, filtering?: string): Promise<MetaRow[]> {
    const optional = [...OPTIONAL, ...(level === "ad" ? ["quality_ranking", "engagement_rate_ranking", "conversion_rate_ranking"] : [])];
    for (let n = 0; n <= optional.length; n++) {
      const fields = [...BASE, ...IDS[level], ...optional.filter(f => !this.unsupported.has(f))];
      const params = { level, fields: fields.join(","), time_range: JSON.stringify({ since: from, until: to }), use_unified_attribution_setting: "true", ...(filtering ? { filtering } : {}) };
      try {
        try { return await this.pages(`${account}/insights`, params); }
        catch (e) {
          if (!(e instanceof MetaError) || !([1, 2].includes(e.code) || e.subcode === 1487534)) throw e;
          // Creating a Meta report run is read-only reporting, not an advertising mutation.
          const job = await this.request(`${account}/insights`, params, "POST");
          if (!/^\d+$/.test(String(job.report_run_id))) throw new Error("Meta did not return a reporting job ID.");
          for (let poll = 0; poll < 80; poll++) {
            await this.sleep(1500); this.signal.throwIfAborted();
            const status = await this.request(String(job.report_run_id), { fields: "async_status,async_percent_completion" });
            if (status.async_status === "Job Completed") return await this.pages(`${job.report_run_id}/insights`, {});
            if (["Job Failed", "Job Skipped"].includes(String(status.async_status))) throw new Error("Meta could not complete the reporting job. Select a smaller period.");
          }
          throw new Error("Meta is taking too long to prepare this report. Select a smaller date range.");
        }
      } catch (e) {
        // Remove only a field explicitly identified as unsupported; never discard a required metric.
        const field = e instanceof MetaError && e.code === 100 && /not valid|nonexisting|unknown field|not supported|does not exist/i.test(e.detail)
          ? optional.find(f => !this.unsupported.has(f) && new RegExp(`\\b${f}\\b`).test(e.detail)) : undefined;
        if (!field) throw e;
        this.unsupported.add(field); this.warnings.add(`Meta API ${this.config.version} does not support ${field}; affected cells are unavailable.`);
      }
    }
    throw new Error("Meta reporting field negotiation failed.");
  }
  async metadata(ids: string[], fields: string) {
    const result = new Map<string, MetaRow>();
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.some(id => !/^\d+$/.test(id))) throw new Error("Meta returned an invalid object ID.");
    // Graph v26+ no longer supports the multi-object `ids` query parameter.
    // Use direct read-only object requests, bounded to four in flight at a time.
    for (let offset = 0; offset < uniqueIds.length; offset += 4) {
      const chunk = uniqueIds.slice(offset, offset + 4);
      const responses = await Promise.allSettled(chunk.map(id => this.request(id, { fields })));
      for (const [index, response] of responses.entries()) {
        if (response.status === "rejected") throw response.reason;
        const id = chunk[index], row = response.value;
        if (String(row.id) !== id) throw new Error("Required campaign metadata could not be retrieved. No report was generated.");
        result.set(id, row as MetaRow);
      }
    }
    return result;
  }
}
