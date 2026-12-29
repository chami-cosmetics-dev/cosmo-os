import { calculate, defaults, onlineAllocationFor, rowKey, type InputRow, type Result, type Settings } from "./calculate";
import type { CatalogItem, PreviewWarehouse } from "./assemble";

export type Decision = { fingerprint: string; remarks: string; time: string; excluded: boolean; by?: string };
export type Review = {
  settings: Settings;
  wh: Record<string, Pick<InputRow, "type">>;
  onlinePercentages: Record<string, number>;
  rules: Record<string, Pick<InputRow, "priority">>;
  moves: Record<string, string>;
  manual: Record<string, number>;
  decisions: Record<string, Decision>;
  manualReview: Record<string, boolean>;
  brand: string; supplier: string; priority: string; skuScope: string;
};
export type BatchSource = {
  choices?: Record<string, InputRow["type"]>; months: string[]; rows: InputRow[]; catalogOnly: CatalogItem[]; warehouses: PreviewWarehouse[];
};
export type BatchInfo = {
  id: string; name: string; created: string; creator: string; approvedAt: string;
  approver: string; revision: number; monthFrom: string; monthTo: string;
};
export type Batch = BatchInfo & BatchSource & { review: Review; frozen?: Result[] };
export function initialReview(onlinePercentages: Record<string, number>, settings = defaults): Review {
  return { settings: {...settings}, wh: {}, onlinePercentages, rules: {}, moves: {}, manual: {},
    decisions: {}, manualReview: {}, brand: "", supplier: "", priority: "", skuScope: "" };
}
export const hardIssue = (r: Result) =>
  !!r.sourceIssue ||
  r.issues.some((s) =>
    /^(Missing|Incomplete|Confirm priority|Positive override|Resolve conflicting|No positive)/.test(
      s,
    ),
  );

export function skuFingerprints(rows: Result[], bySku: Map<string, Result[]>) {
    const values = new Map<string, string>();
    const families = new Map<string, string>();
    for (const r of rows)
      families.set(
        r.base,
        (families.get(r.base) ?? "") +
          "|" +
          [r.final, r.generated, r.priority, r.effective].join(","),
      );

    for (const [sku, items] of bySku)
      values.set(
        sku,
        families.get(items[0].base) +
          JSON.stringify(
            items.map((r) => [
              r.warehouseId,
              r.priority,
              r.type,
              r.effective,
              r.generated,
              r.final,
              r.issues,
            ]),
          ),
      );
    return values;
}
export function calculateReview(source: BatchSource, state: Review) {
  const classified = source.warehouses.map(w => ({ ...w, ...state.wh[w.warehouseId] }));
  const allocation = onlineAllocationFor(classified, state.onlinePercentages);
  const inputs = source.rows.filter(r =>
    (!state.brand || r.brand === state.brand) && (!state.supplier || r.supplier === state.supplier) &&
    (!state.priority || r.priority === state.priority) && r.sku.toLowerCase().includes(state.skuScope.toLowerCase()))
    .map(r => ({...r, ...state.wh[r.warehouseId], ...state.rules[r.sku]}));
  return { allocation, rows: calculate(inputs, state.settings, state.manual, state.moves, allocation) };
}

export function summarizeReview(rows: Result[], review: Review) {
  const bySku = new Map<string, Result[]>();
  for (const r of rows) {
    const list = bySku.get(r.sku) ?? [];
    list.push(r);
    bySku.set(r.sku, list);
  }
  const fingerprints = skuFingerprints(rows, bySku);
  const accepted = [];
  let pending = 0, excluded = 0;
  for (const r of rows) {
    const k = rowKey(r);
    const decision = review.decisions[k];
    const resolved = decision && decision.fingerprint === fingerprints.get(r.sku);
    if (resolved && decision.excluded) { excluded++; continue; }
    if (hardIssue(r) || ((r.issues.length || review.manualReview[k]) && !resolved)) { pending++; continue; }
    if (r.final !== null && r.generated !== null) {
      accepted.push({sku: r.sku, warehouseId: r.warehouseId, warehouse: r.warehouse,
        instanceId: r.instanceId!, approved: r.final, generated: r.generated});
    }
  }
  return {accepted, summary: {products: bySku.size, rows: rows.length, pending, excluded, quantities: accepted.length}};
}
