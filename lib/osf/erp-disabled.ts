import "server-only";

import { OsfErpError, type OsfErpCredentials } from "@/lib/osf/erp-stock";
import { normalizeSkuKey } from "@/lib/product-items/erp-priority-sync";

const ITEM_BATCH = 80;

async function erpGetJson<T>(cfg: OsfErpCredentials, path: string): Promise<T> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    headers: {
      Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new OsfErpError(`ERPNext GET ${path} [${res.status}]: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

function asDisabled(value: unknown): boolean {
  return value === 1 || value === true || value === "1";
}

/**
 * Hide from Cosmo OSF when every ERP that has the Item marks it disabled.
 * Live (enabled) on any ERP keeps the SKU. Missing from both ERPs keeps it
 * (Shopify-only / not yet in ERP).
 */
export function isErpDisabledForOsf(input: {
  erp1Disabled?: boolean | null;
  erp2Disabled?: boolean | null;
}): boolean {
  const flags = [input.erp1Disabled, input.erp2Disabled].filter(
    (v): v is boolean => v === true || v === false,
  );
  if (flags.length === 0) return false;
  return flags.every((disabled) => disabled);
}

/** SKU → disabled flag for Items that exist on this ERP. Missing SKU omitted. */
export async function fetchErpDisabledBySkus(
  cfg: OsfErpCredentials,
  itemCodes: string[],
): Promise<Map<string, boolean>> {
  const items = [...new Set(itemCodes.map((s) => s.trim()).filter(Boolean))];
  const bySku = new Map<string, boolean>();
  if (items.length === 0) return bySku;

  const fields = JSON.stringify(["name", "item_code", "disabled"]);

  for (let i = 0; i < items.length; i += ITEM_BATCH) {
    const batch = items.slice(i, i + ITEM_BATCH);
    const filters = JSON.stringify([["item_code", "in", batch]]);
    const path =
      `/api/resource/Item?filters=${encodeURIComponent(filters)}` +
      `&fields=${encodeURIComponent(fields)}&limit_page_length=${ITEM_BATCH}`;
    const json = await erpGetJson<{ data?: Array<Record<string, unknown>> }>(cfg, path);
    for (const row of json.data ?? []) {
      const code = String(row.item_code ?? row.name ?? "").trim();
      if (!code) continue;
      bySku.set(normalizeSkuKey(code), asDisabled(row.disabled));
    }
  }

  return bySku;
}

export function lookupErpDisabled(
  bySku: Map<string, boolean>,
  sku: string,
): boolean | null {
  const key = normalizeSkuKey(sku);
  if (!key) return null;
  if (!bySku.has(key)) return null;
  return bySku.get(key) ?? null;
}

/** Drop catalog rows whose Item is disabled on every ERP that has it. */
export function filterCatalogExcludingErpDisabled<T extends { sku: string }>(
  rows: T[],
  erp1DisabledBySku: Map<string, boolean>,
  erp2DisabledBySku: Map<string, boolean>,
): T[] {
  return rows.filter(
    (row) =>
      !isErpDisabledForOsf({
        erp1Disabled: lookupErpDisabled(erp1DisabledBySku, row.sku),
        erp2Disabled: lookupErpDisabled(erp2DisabledBySku, row.sku),
      }),
  );
}
