import "server-only";

import { OsfErpError, type OsfErpCredentials } from "@/lib/osf/erp-stock";
import { normalizeSkuKey } from "@/lib/product-items/erp-priority-sync";
import type { ErpItemTaxHit } from "@/lib/vat-status/types";

/** Cosmetics.lk / trading Item Manufacturing → Tax Status. */
export const ERP_TAX_STATUS_FIELD = "custom_tax_status";

/** Cosmetics.lk / trading Item Manufacturing → Product Priority. */
export const ERP_PRODUCT_PRIORITY_FIELD = "custom_product_priority";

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

function pickTaxStatus(row: Record<string, unknown>): string | null {
  const value = row[ERP_TAX_STATUS_FIELD];
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function pickItemName(row: Record<string, unknown>): string | null {
  const value = row.item_name;
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function pickProductPriority(row: Record<string, unknown>): string | null {
  const value = row[ERP_PRODUCT_PRIORITY_FIELD];
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

/** Item rows for the given codes. Missing item codes are omitted. */
export async function fetchErpItemTaxHits(
  cfg: OsfErpCredentials,
  itemCodes: string[],
): Promise<ErpItemTaxHit[]> {
  const items = [...new Set(itemCodes.map((s) => s.trim()).filter(Boolean))];
  const hits: ErpItemTaxHit[] = [];
  if (items.length === 0) return hits;

  const fields = JSON.stringify([
    "name",
    "item_code",
    "item_name",
    ERP_TAX_STATUS_FIELD,
    ERP_PRODUCT_PRIORITY_FIELD,
  ]);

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
      hits.push({
        itemCode: code,
        itemName: pickItemName(row),
        taxStatus: pickTaxStatus(row),
        productPriority: pickProductPriority(row),
      });
    }
  }

  return hits;
}

function asDisabled(value: unknown): boolean {
  return value === 1 || value === true || value === "1";
}

export type ErpTaxAndDisabledMaps = {
  taxBySku: Map<string, string | null>;
  disabledBySku: Map<string, boolean>;
};

/**
 * One Item batch pass: Tax Status + disabled.
 * Missing item codes are omitted from both maps.
 */
export async function fetchErpTaxAndDisabledBySkus(
  cfg: OsfErpCredentials,
  itemCodes: string[],
): Promise<ErpTaxAndDisabledMaps> {
  const items = [...new Set(itemCodes.map((s) => s.trim()).filter(Boolean))];
  const taxBySku = new Map<string, string | null>();
  const disabledBySku = new Map<string, boolean>();
  if (items.length === 0) return { taxBySku, disabledBySku };

  const fields = JSON.stringify(["name", "item_code", ERP_TAX_STATUS_FIELD, "disabled"]);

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
      const key = normalizeSkuKey(code);
      taxBySku.set(key, pickTaxStatus(row));
      disabledBySku.set(key, asDisabled(row.disabled));
    }
  }

  return { taxBySku, disabledBySku };
}

/** SKU → Tax Status (`Vat` / `Non Vat` / `Vat / Non Vat`). Missing item omitted. */
export async function fetchErpTaxStatusBySkus(
  cfg: OsfErpCredentials,
  itemCodes: string[],
): Promise<Map<string, string | null>> {
  const { taxBySku } = await fetchErpTaxAndDisabledBySkus(cfg, itemCodes);
  return taxBySku;
}

export function mergeTaxStatusMaps(
  maps: Array<Map<string, string | null>>,
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const map of maps) {
    for (const [sku, value] of map) {
      if (!out.has(sku) || out.get(sku) == null) out.set(sku, value);
    }
  }
  return out;
}
