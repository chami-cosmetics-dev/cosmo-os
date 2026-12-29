import "server-only";
import { monthKeyInColombo } from "@/lib/osf/monthly-sales";
import { assembleRows } from "./assemble";
import { onlineAllocationFor, type InputRow } from "./calculate";
import { readMonth, readProducts, assignmentWarehouses } from "./live";
import type { CatalogItem } from "./assemble";

export async function assignmentSource(end: string,
  choices: Record<string, InputRow["type"]>, percentages: Record<string, number>) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(end) || end >= monthKeyInColombo(new Date()))
    throw Error("Choose a completed month.");
  const warehouses = await assignmentWarehouses();
  const ids = new Set(warehouses.map(w => w.warehouseId));
  if (Object.keys(choices).some(id => !ids.has(id))) throw Error("Warehouse mappings changed. Reload the page.");
  const selected = warehouses.filter(w => choices[w.warehouseId] && choices[w.warehouseId] !== "Excluded")
    .map(w => ({...w, type: choices[w.warehouseId]}));
  const allocation = onlineAllocationFor(selected, percentages);
  if (!selected.length || !allocation.valid) throw Error("Check warehouse selection and online percentages.");
  const months = [-2, -1, 0].map(offset => {
    const date = new Date(end + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
  });
  const rows: InputRow[] = [];
  const catalogs = new Map<string, Map<string, CatalogItem> | null>();
  for (const id of new Set(selected.map(w => w.instanceId))) {
    const scope = selected.filter(w => w.instanceId === id);
    const companyId = scope[0].sourceCompanyId;
    const first = !catalogs.has(companyId);
    const snapshot = await readProducts(companyId, id, first);
    if (first) {
      catalogs.set(companyId, snapshot.catalogItems && new Map(snapshot.catalogItems.map(i => [i.sku, i])));
    }
    const catalog = catalogs.get(companyId);
    if (catalog) snapshot.products = snapshot.products.filter(p => catalog.has(p.sku));
    if (!snapshot.products.length) continue;
    const monthly = [];
    for (const month of months) {
      const sales = await readMonth(companyId, id, month, scope.map(w => w.warehouseId));
      monthly.push(new Map(sales.map(s => [JSON.stringify([s.sku, s.warehouse]), s])));
    }
    for (const row of assembleRows(snapshot, scope, monthly)) rows.push(row);
  }
  const matched = new Set(rows.map(r => r.sku));
  const unmatched = new Map<string, CatalogItem>();
  for (const catalog of catalogs.values()) {
    for (const item of catalog?.values() ?? []) {
      if (!matched.has(item.sku)) unmatched.set(item.sku, item);
    }
  }
  const catalogOnly = [...unmatched.values()];
  if (!rows.length && !catalogOnly.length) throw Error("The selected warehouses returned no products.");
  return {source: {months, choices, rows, catalogOnly, warehouses: selected}, percentages: allocation.percentages};
}
