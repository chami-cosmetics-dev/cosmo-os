import { AGE_BUCKETS, type AgeBucket, type AgeingItem, type AgeingDiagnostic } from './calculate';

export type StockBalance = { erp: string; company: string; warehouse: string; itemCode: string; stockUom?: string; qty: number };
export type PurchaseSource = { erp: string; company: string; warehouse: string; itemCode: string; stockUom: string; prName: string; prItemName: string; supplier: string; postingDate: string; postingTime: string; creation: string; receivedQty: number; returnedQty: number; invoicedQty: number; invoiceAmount: number; invoiceIds: string[]; invoiceItemIds: string[]; intercompany: boolean };
const EPS = 1e-6;
const id = (item: string, stockUom: string) => JSON.stringify([item, stockUom]);
const buckets = (): AgeingItem['buckets'] => Object.fromEntries(AGE_BUCKETS.map((bucket) => [bucket, { qty: 0, cost: 0 }])) as AgeingItem['buckets'];
export function bucketForPostingDate(postingDate: string, reportDate: string): AgeBucket | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(postingDate) || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return null;
  const age = (Date.parse(`${reportDate}T00:00:00Z`) - Date.parse(`${postingDate}T00:00:00Z`)) / 86400000;
  if (!Number.isInteger(age) || age < 0) return null;
  return age <= 30 ? '0_30' : age <= 60 ? '31_60' : age <= 90 ? '61_90' : age <= 150 ? '91_150' : 'above_150';
}
type Summary = { brand: string; currency: string | null; stockUom: string; totalStock: number; totalCost: number; unpricedQty: number; unallocatedQty: number; costStatus: 'Complete' | 'Incomplete'; buckets: AgeingItem['buckets'] };
export function allocateAgeing(input: { reportDate: string; balances: StockBalance[]; receipts: PurchaseSource[]; metadata: Map<string, Pick<AgeingItem, 'stockUom' | 'barcode' | 'description' | 'brand' | 'sellingRate' | 'currency'>> }) {
  const diagnostics: AgeingDiagnostic[] = [];
  const stock = new Map<string, number>(), representative = new Map<string, StockBalance>(), sources = new Map<string, PurchaseSource[]>();
  for (const balance of input.balances) { const key = id(balance.itemCode, balance.stockUom ?? ''); stock.set(key, (stock.get(key) ?? 0) + balance.qty); representative.set(key, balance); if (balance.qty < -EPS) diagnostics.push({ ...balance, kind: 'negative_stock', detail: `Negative warehouse stock ${balance.qty}`, difference: balance.qty }); }
  for (const receipt of input.receipts) { if (receipt.intercompany || receipt.receivedQty <= EPS || receipt.postingDate > input.reportDate) continue; const key = id(receipt.itemCode, receipt.stockUom); sources.set(key, [...(sources.get(key) ?? []), receipt]); }
  const itemsByKey = new Map<string, AgeingItem & { unallocatedQty: number }>();
  let actualStockQty = 0, eligibleStockQty = 0, unallocatedStockQty = 0, unpricedEligibleQty = 0;
  for (const [stockKey, rawQty] of stock) {
    const identity = representative.get(stockKey)!;
    actualStockQty += rawQty;
    if (rawQty <= EPS) continue;
    const meta = input.metadata.get(JSON.stringify([identity.erp, identity.company, identity.itemCode])) ?? { stockUom: '', barcode: null, description: null, brand: null, sellingRate: null, currency: null };
    const itemKey = JSON.stringify([identity.itemCode, meta.stockUom, meta.currency]);
    let row = itemsByKey.get(itemKey);
    if (!row) { row = { erp: identity.erp, company: identity.company, itemCode: identity.itemCode, ...meta, openingStock: 0, totalStockLeft: 0, totalCost: 0, unpricedQty: 0, unallocatedQty: 0, costStatus: 'Complete', buckets: buckets(), layers: [] }; itemsByKey.set(itemKey, row); }
    row.barcode ||= meta.barcode; row.description ||= meta.description; row.brand ||= meta.brand;
    if (row.sellingRate !== meta.sellingRate) row.sellingRate = null;
    let remaining = rawQty;
    const purchases = (sources.get(stockKey) ?? []).sort((a, b) => `${b.postingDate} ${b.postingTime} ${b.creation} ${b.prName} ${b.prItemName}`.localeCompare(`${a.postingDate} ${a.postingTime} ${a.creation} ${a.prName} ${a.prItemName}`));
    for (const source of purchases) {
      if (remaining <= EPS) break;
      const available = Math.max(0, source.receivedQty - source.returnedQty), qty = Math.min(remaining, available), bucket = bucketForPostingDate(source.postingDate, input.reportDate);
      if (qty <= EPS || !bucket) continue;
      const priced = source.invoicedQty > EPS && source.invoicedQty + EPS >= available;
      const unitCost = priced ? source.invoiceAmount / source.invoicedQty : null;
      const cost = qty * (unitCost ?? 0);
      row.buckets[bucket].qty += qty; row.buckets[bucket].cost += cost; row.totalCost += cost; row.unpricedQty += priced ? 0 : qty;
      row.layers.push({ erp: source.erp, company: source.company, warehouse: source.warehouse, itemCode: source.itemCode, prName: source.prName, prItemName: source.prItemName, supplier: source.supplier, prCreation: source.postingDate, postingDate: source.postingDate, receivedQty: source.receivedQty, eligibleQty: available, invoiceIds: source.invoiceIds, invoiceItemIds: source.invoiceItemIds, intercompany: false, qty, unitCost, pricedQty: priced ? qty : 0, costStatus: priced ? 'Complete' : source.invoicedQty > EPS ? 'Partial PI' : 'Pending PI', bucket });
      if (!priced) row.costStatus = 'Incomplete';
      eligibleStockQty += qty; unpricedEligibleQty += priced ? 0 : qty; remaining -= qty;
    }
    // Only stock backed by an eligible external PR contributes to ageing totals.
    // ERP Bin balances may also contain reconciliation, opening, or transfer stock.
    row.totalStockLeft += rawQty - remaining;
    if (remaining > EPS) { row.unallocatedQty += remaining; row.costStatus = 'Incomplete'; unallocatedStockQty += remaining; diagnostics.push({ ...identity, company: 'All companies', warehouse: 'All warehouses', kind: 'insufficient_purchase_history', detail: `${remaining} pooled units have no eligible external PR layer; source cannot be identified from Bin balance`, difference: remaining }); }
  }
  const items = [...itemsByKey.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  const brand = new Map<string, Summary>();
  for (const item of items) { const name = item.brand || 'Unassigned', k = JSON.stringify([name, item.currency, item.stockUom]); let row = brand.get(k); if (!row) { row = { brand: name, currency: item.currency, stockUom: item.stockUom, totalStock: 0, totalCost: 0, unpricedQty: 0, unallocatedQty: 0, costStatus: 'Complete', buckets: buckets() }; brand.set(k, row); } row.totalStock += item.totalStockLeft; row.totalCost += item.totalCost; row.unpricedQty += item.unpricedQty; row.unallocatedQty += item.unallocatedQty; if (item.costStatus === 'Incomplete') row.costStatus = 'Incomplete'; for (const b of AGE_BUCKETS) { row.buckets[b].qty += item.buckets[b].qty; row.buckets[b].cost += item.buckets[b].cost; } }
  const grand = new Map<string, Omit<Summary, 'brand'>>();
  for (const total of brand.values()) { const k = JSON.stringify([total.currency, total.stockUom]); let row = grand.get(k); if (!row) { row = { currency: total.currency, stockUom: total.stockUom, totalStock: 0, totalCost: 0, unpricedQty: 0, unallocatedQty: 0, costStatus: 'Complete', buckets: buckets() }; grand.set(k, row); } row.totalStock += total.totalStock; row.totalCost += total.totalCost; row.unpricedQty += total.unpricedQty; row.unallocatedQty += total.unallocatedQty; if (total.costStatus === 'Incomplete') row.costStatus = 'Incomplete'; for (const b of AGE_BUCKETS) { row.buckets[b].qty += total.buckets[b].qty; row.buckets[b].cost += total.buckets[b].cost; } }
  return { reportDate: input.reportDate, items, brandSummary: [...brand.values()], grandTotal: [...grand.values()], reconciliation: { actualStockQty, eligibleStockQty, excludedIntercompanyQty: 0, unallocatedStockQty, unpricedEligibleQty, discrepancies: diagnostics }, calculationStatus: diagnostics.length || unpricedEligibleQty > EPS ? 'incomplete' : 'complete' };
}
