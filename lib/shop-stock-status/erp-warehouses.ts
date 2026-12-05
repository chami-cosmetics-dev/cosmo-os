import "server-only";

import { getAllOsfErpInstances, type OsfErpCredentials } from "@/lib/osf/erp-stock";

/**
 * Every usable ERP warehouse (not a group, not disabled) on each of the company's ERPs, for the
 * Locations screen's picker (which also fills in each warehouse's ERP instance) and the
 * "no longer in ERP" check. Read-only (GET), cached for an hour like the stock.
 */

export type ErpWarehouseOption = { warehouse: string; erpnextInstanceId: string; erpLabel: string };

const CACHE_TTL_MS = 60 * 60 * 1000;
const PAGE_LENGTH = 500;
const MAX_PAGES = 20;
const cache = new Map<string, { at: number; list: ErpWarehouseOption[] }>();

async function listWarehouses(cfg: OsfErpCredentials): Promise<string[]> {
  const fields = encodeURIComponent(JSON.stringify(["name", "is_group", "disabled"]));
  const names: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const path =
      `/api/resource/Warehouse?fields=${fields}` +
      `&limit_page_length=${PAGE_LENGTH}&limit_start=${page * PAGE_LENGTH}`;
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      method: "GET",
      headers: { Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`ERP warehouse list failed [${res.status}]`);
    const rows =
      ((await res.json()) as { data?: Array<{ name?: string; is_group?: number; disabled?: number }> }).data ?? [];
    for (const row of rows) {
      const name = String(row.name ?? "").trim();
      if (name && !row.is_group && !row.disabled) names.push(name);
    }
    if (rows.length < PAGE_LENGTH) break;
  }
  return names;
}

/** Null when the company has no ERP or any ERP could not be read (then nothing is checked). */
export async function listErpWarehouses(
  companyId: string,
  options: { refresh?: boolean } = {},
): Promise<ErpWarehouseOption[] | null> {
  const cached = cache.get(companyId);
  if (!options.refresh && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.list;
  try {
    const instances = await getAllOsfErpInstances(companyId);
    if (instances.length === 0) return null;
    const perInstance = await Promise.all(
      instances.map(async (i) =>
        (await listWarehouses(i.cfg)).map((warehouse) => ({ warehouse, erpnextInstanceId: i.id, erpLabel: i.label ?? "ERP" })),
      ),
    );
    const list = perInstance.flat().sort((a, b) => a.warehouse.localeCompare(b.warehouse));
    cache.set(companyId, { at: Date.now(), list });
    return list;
  } catch (error) {
    console.error("Shop Stock Status: reading the ERP warehouse list failed:", error);
    return null;
  }
}
