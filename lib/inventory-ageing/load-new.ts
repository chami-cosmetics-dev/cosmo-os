import 'server-only';
import { prisma } from '@/lib/prisma';
import { getAllOsfErpInstances, type OsfErpCredentials } from '@/lib/osf/erp-stock';
import { isIntercompanyPurchaseSupplier } from '@/lib/osf/erp-purchases';
import { allocateAgeing, type StockBalance, type PurchaseSource } from './allocate';
import type { AgeingItem } from './calculate';

type Row = Record<string, unknown>;
const str = (value: unknown) => String(value ?? '').trim();
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const date = (value: unknown) => str(value).slice(0, 10);
const batches = <T,>(values: T[], size = 80) => Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
async function list(cfg: OsfErpCredentials, doctype: string, fields: string[], filters: unknown[] = []): Promise<Row[]> {
  const result: Row[] = [];
  for (let offset = 0; ; offset += 500) {
    const params = new URLSearchParams({ fields: JSON.stringify(fields), filters: JSON.stringify(filters), limit_start: String(offset), limit_page_length: '500', order_by: 'creation asc, name asc' });
    let page: Row[] | undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const response = await fetch(`${cfg.baseUrl}/api/resource/${encodeURIComponent(doctype)}?${params}`, { headers: { Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`${doctype} HTTP ${response.status}: ${(await response.text()).slice(0, 180)}`);
        const data = (await response.json() as { data?: Row[] }).data;
        if (!Array.isArray(data)) throw new Error(`${doctype} response has no data array`);
        page = data; break;
      } catch (error) { if (attempt === 3) throw new Error(`${doctype} ERP page ${offset} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); await new Promise((resolve) => setTimeout(resolve, 350 * 2 ** attempt)); }
    }
    result.push(...page!);
    if (page!.length < 500) return result;
  }
}
async function named(cfg: OsfErpCredentials, doctype: string, fields: string[], names: string[], field = 'name') {
  const rows: Row[] = [];
  for (const batch of batches([...new Set(names)].filter(Boolean))) rows.push(...await list(cfg, doctype, fields, [[field, 'in', batch]]));
  return rows;
}
export type InventoryAgeingProgress = { percent: number; status: string };
export async function loadInventoryAgeing(companyId: string, reportDate: string, progress: (update: InventoryAgeingProgress) => void = () => {}) {
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  if (reportDate !== today) throw new Error('This report uses live ERP stock. Select today; historical stock snapshots are unavailable.');
  const [instances, locations, catalogue] = await Promise.all([
    getAllOsfErpInstances(companyId),
    prisma.companyLocation.findMany({ where: { companyId }, select: { erpnextInstanceId: true, erpnextCompany: true, supplierPrefix: true } }),
    prisma.productItem.findMany({ where: { companyId, sku: { not: null }, barcode: { not: null } }, select: { sku: true, barcode: true }, orderBy: { updatedAt: 'desc' } }),
  ]);
  if (!instances.length) throw new Error('No ERP connection configured');
  // Supplier prefixes identify the source company, which may be on another ERP.
  const intercompanyPrefixes = [...new Set(locations.map((location) => str(location.supplierPrefix)).filter(Boolean))];
  const barcodes = new Map(catalogue.map((row) => [str(row.sku).toUpperCase(), str(row.barcode)]));
  const balances: StockBalance[] = [], receipts: PurchaseSource[] = [];
  const metadata = new Map<string, Pick<AgeingItem, 'stockUom' | 'barcode' | 'description' | 'brand' | 'sellingRate' | 'currency'>>();
  const dataWarnings: string[] = [];
  let scoped = 0;
  for (const [index, instance] of instances.entries()) {
    const companies = [...new Set(locations.filter((location) => !location.erpnextInstanceId || location.erpnextInstanceId === instance.id).map((location) => str(location.erpnextCompany)).filter(Boolean))];
    if (!companies.length) continue;
    scoped += companies.length;
    progress({ percent: 5 + Math.floor(index / instances.length * 70), status: `Loading stock and purchase sources from ${instance.label}` });
    const warehouses = await list(instance.cfg, 'Warehouse', ['name', 'company', 'is_group'], [['company', 'in', companies], ['is_group', '=', 0]]);
    const warehouseCompany = new Map(warehouses.map((row) => [str(row.name), str(row.company)]));
    const companiesByName = new Map((await named(instance.cfg, 'Company', ['name', 'default_currency'], companies)).map((row) => [str(row.name), str(row.default_currency)]));
    const bins: Row[] = [];
    for (const batch of batches([...warehouseCompany.keys()])) bins.push(...await list(instance.cfg, 'Bin', ['name', 'item_code', 'warehouse', 'actual_qty'], [['warehouse', 'in', batch], ['actual_qty', '!=', 0]]));
    const itemCodes = [...new Set(bins.map((row) => str(row.item_code)).filter(Boolean))];
    for (const bin of bins) { const company = warehouseCompany.get(str(bin.warehouse)); if (company) balances.push({ erp: instance.id, company, warehouse: str(bin.warehouse), itemCode: str(bin.item_code), qty: num(bin.actual_qty) }); }
    const itemRows = await named(instance.cfg, 'Item', ['name', 'item_name', 'description', 'brand', 'stock_uom'], itemCodes);
    const itemMap = new Map(itemRows.map((item) => [str(item.name), item]));
    let prices: Row[] = [];
    try { prices = await named(instance.cfg, 'Item Price', ['name', 'item_code', 'price_list', 'uom', 'price_list_rate', 'currency', 'valid_from', 'valid_upto'], itemCodes, 'item_code'); }
    catch (error) { dataWarnings.push(`${instance.label}: selling rates unavailable (${error instanceof Error ? error.message : String(error)})`); }
    for (const company of companies) for (const code of itemCodes) {
      const item = itemMap.get(code), currency = companiesByName.get(company) || null, uom = str(item?.stock_uom);
      if (currency !== 'LKR') throw new Error(`${instance.label}: ${company} uses ${currency || 'unknown'} base currency; LKR conversion is not configured`);
      const valid = prices.filter((p) => str(p.item_code) === code && str(p.price_list) === 'Standard Selling' && (!str(p.uom) || str(p.uom) === uom) && str(p.currency) === currency && (!date(p.valid_from) || date(p.valid_from) <= reportDate) && (!date(p.valid_upto) || date(p.valid_upto) >= reportDate));
      metadata.set(JSON.stringify([instance.id, company, code]), { stockUom: uom, barcode: barcodes.get(code.toUpperCase()) || null, description: str(item?.item_name) || str(item?.description) || null, brand: str(item?.brand) || null, sellingRate: valid.length === 1 ? num(valid[0]!.price_list_rate) : null, currency });
    }
    if (!itemCodes.length) continue;
    const prRows: Row[] = [];
    for (const company of companies) for (const batch of batches(itemCodes)) {
      prRows.push(...await list(instance.cfg, 'Purchase Receipt', [
        'name', 'company', 'supplier', 'supplier_name', 'posting_date', 'posting_time', 'creation', 'docstatus', 'is_return', 'return_against',
        '`tabPurchase Receipt Item`.name as pr_item_name', '`tabPurchase Receipt Item`.item_code', '`tabPurchase Receipt Item`.stock_qty', '`tabPurchase Receipt Item`.stock_uom', '`tabPurchase Receipt Item`.warehouse', '`tabPurchase Receipt Item`.purchase_receipt_item',
      ], [['company', '=', company], ['posting_date', '<=', reportDate], ['docstatus', '=', 1], ['Purchase Receipt Item', 'item_code', 'in', batch]]));
    }
    const originals = prRows.filter((row) => num(row.docstatus) === 1 && !num(row.is_return) && !isIntercompanyPurchaseSupplier(str(row.supplier), str(row.supplier_name), intercompanyPrefixes));
    const originalNames = [...new Set(originals.map((row) => str(row.name)))];
    const piRows: Row[] = [];
    for (const company of companies) for (const batch of batches(originalNames)) piRows.push(...await list(instance.cfg, 'Purchase Invoice', [
      'name', 'company', 'supplier', 'posting_date', 'creation', 'docstatus', 'is_return', 'update_stock',
      '`tabPurchase Invoice Item`.name as pi_item_name', '`tabPurchase Invoice Item`.purchase_receipt', '`tabPurchase Invoice Item`.pr_detail', '`tabPurchase Invoice Item`.item_code', '`tabPurchase Invoice Item`.stock_qty', '`tabPurchase Invoice Item`.base_net_amount',
    ], [['company', '=', company], ['posting_date', '<=', reportDate], ['docstatus', '=', 1], ['Purchase Invoice Item', 'purchase_receipt', 'in', batch]]));
    const piByItem = new Map<string, Row[]>();
    for (const pi of piRows) { if (num(pi.docstatus) !== 1 || num(pi.is_return) || date(pi.creation) > reportDate) continue; const key = JSON.stringify([str(pi.purchase_receipt), str(pi.pr_detail)]); piByItem.set(key, [...(piByItem.get(key) ?? []), pi]); }
    const returnsByItem = new Map<string, number>();
    for (const row of prRows) { if (num(row.docstatus) !== 1 || !num(row.is_return)) continue; const key = JSON.stringify([str(row.return_against), str(row.purchase_receipt_item), str(row.item_code)]); returnsByItem.set(key, (returnsByItem.get(key) ?? 0) + Math.abs(num(row.stock_qty))); }
    const directPiReturns = new Map<string, number>();
    for (const row of piRows) {
      if (num(row.docstatus) !== 1 || !num(row.is_return) || !num(row.update_stock) || !str(row.pr_detail)) continue;
      const key = JSON.stringify([str(row.purchase_receipt), str(row.pr_detail), str(row.item_code)]);
      directPiReturns.set(key, (directPiReturns.get(key) ?? 0) + Math.abs(num(row.stock_qty)));
    }
    for (const row of originals) {
      const receiptKey = JSON.stringify([str(row.name), str(row.pr_item_name)]);
      const linked = [...new Map((piByItem.get(receiptKey) ?? []).filter((pi) => str(pi.company) === str(row.company) && str(pi.supplier) === str(row.supplier) && str(pi.item_code) === str(row.item_code)).map((pi) => [str(pi.pi_item_name), pi])).values()];
      const key = JSON.stringify([str(row.name), str(row.pr_item_name), str(row.item_code)]);
      receipts.push({ erp: instance.id, company: str(row.company), warehouse: str(row.warehouse), itemCode: str(row.item_code), stockUom: str(row.stock_uom), prName: str(row.name), prItemName: str(row.pr_item_name), supplier: str(row.supplier), postingDate: date(row.posting_date), postingTime: str(row.posting_time), creation: str(row.creation), receivedQty: num(row.stock_qty), returnedQty: Math.max(returnsByItem.get(key) ?? 0, directPiReturns.get(key) ?? 0), invoicedQty: linked.reduce((sum, pi) => sum + num(pi.stock_qty), 0), invoiceAmount: linked.reduce((sum, pi) => sum + num(pi.base_net_amount), 0), invoiceIds: [...new Set(linked.map((pi) => str(pi.name)))], invoiceItemIds: linked.map((pi) => str(pi.pi_item_name)), intercompany: false });
    }
  }
  if (!scoped) throw new Error('No ERP company mappings configured for inventory ageing');
  const uomByItem = new Map<string, Set<string>>();
  for (const balance of balances) {
    const uom = metadata.get(JSON.stringify([balance.erp, balance.company, balance.itemCode]))?.stockUom || '';
    balance.stockUom = uom;
    const values = uomByItem.get(balance.itemCode) ?? new Set<string>();
    values.add(uom);
    uomByItem.set(balance.itemCode, values);
  }
  for (const [item, values] of uomByItem) if (values.size > 1) dataWarnings.push(`${item}: different stock UOMs (${[...values].join(', ')}); reported as separate rows`);
  progress({ percent: 95, status: 'Allocating stock from newest external purchases' });
  const report = allocateAgeing({ reportDate, balances, receipts, metadata });
  progress({ percent: 99, status: 'Finalising ageing summary' });
  return { ...report, dataWarnings, historicalState: 'Live stock as of current Asia/Colombo business date' };
}
