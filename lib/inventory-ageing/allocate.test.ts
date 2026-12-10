import { describe, expect, it } from 'vitest';
import { allocateAgeing, bucketForPostingDate, type PurchaseSource } from './allocate';

const source = (overrides: Partial<PurchaseSource> = {}): PurchaseSource => ({ erp: 'erp1', company: 'Cosmetics', warehouse: 'Main', itemCode: 'SKU', stockUom: 'Nos', prName: 'PR1', prItemName: 'ROW1', supplier: 'External', postingDate: '2026-11-20', postingTime: '12:00:00', creation: '2026-11-20 12:00:00', receivedQty: 10, returnedQty: 0, invoicedQty: 10, invoiceAmount: 20000, invoiceIds: ['PI1'], invoiceItemIds: ['LINE1'], intercompany: false, ...overrides });
const run = (qty: number, receipts: PurchaseSource[]) => allocateAgeing({ reportDate: '2026-11-29', balances: [{ erp: 'erp1', company: 'Cosmetics', warehouse: 'Main', itemCode: 'SKU', stockUom: 'Nos', qty }], receipts, metadata: new Map([['["erp1","Cosmetics","SKU"]', { stockUom: 'Nos', barcode: null, description: 'Item', brand: 'Brand', sellingRate: null, currency: 'LKR' }]]) });

describe('newest external PR allocation', () => {
  it('allocates only physical stock, ignoring intercompany receipts', () => {
    const report = run(5, [source({ receivedQty: 20, invoicedQty: 20, invoiceAmount: 40000 }), source({ prName: 'IC', prItemName: 'IC1', receivedQty: 10, intercompany: true })]);
    expect(report.items[0]?.buckets['0_30'].qty).toBe(5);
    expect(report.items[0]?.totalCost).toBe(10000);
    expect(report.reconciliation.excludedIntercompanyQty).toBe(0);
  });
  it('uses each exact PR item cost and crosses age buckets', () => {
    const report = run(12, [source({ receivedQty: 6, invoicedQty: 6, invoiceAmount: 15000, postingDate: '2026-11-25' }), source({ prName: 'PR2', prItemName: 'ROW2', receivedQty: 4, invoicedQty: 4, invoiceAmount: 9200, postingDate: '2026-11-15' }), source({ prName: 'PR3', prItemName: 'ROW3', receivedQty: 5, invoicedQty: 5, invoiceAmount: 10000, postingDate: '2026-10-20' })]);
    expect(report.items[0]?.buckets['0_30']).toEqual({ qty: 10, cost: 24200 });
    expect(report.items[0]?.buckets['31_60']).toEqual({ qty: 2, cost: 4000 });
    expect(report.items[0]?.totalCost).toBe(28200);
  });
  it('reduces returned stock and keeps missing PI costs pending', () => {
    const report = run(8, [source({ returnedQty: 3, invoicedQty: 0, invoiceAmount: 0 })]);
    expect(report.items[0]?.buckets['0_30'].qty).toBe(7);
    expect(report.items[0]?.unallocatedQty).toBe(1);
    expect(report.items[0]?.totalStockLeft).toBe(7);
    expect(report.items[0]?.unpricedQty).toBe(7);
    expect(report.items[0]?.totalCost).toBe(0);
  });
  it('does not treat partial PI coverage as complete cost', () => {
    const report = run(5, [source({ invoicedQty: 4, invoiceAmount: 8000 })]);
    expect(report.items[0]?.buckets['0_30'].qty).toBe(5);
    expect(report.items[0]?.unpricedQty).toBe(5);
    expect(report.items[0]?.costStatus).toBe('Incomplete');
  });
  it('costs individual PR items separately within one period', () => {
    const report = run(7, [source({ receivedQty: 4, invoicedQty: 4, invoiceAmount: 8800, postingDate: '2026-11-25' }), source({ prName: 'PR2', prItemName: 'ROW2', receivedQty: 6, invoicedQty: 6, invoiceAmount: 12000, postingDate: '2026-11-10' })]);
    expect(report.items[0]?.buckets['0_30']).toEqual({ qty: 7, cost: 14800 });
  });
  it('does not age zero or negative actual stock', () => {
    expect(run(0, [source()]).items).toHaveLength(0);
    const negative = run(-2, [source()]);
    expect(negative.items).toHaveLength(0);
    expect(negative.reconciliation.discrepancies[0]?.kind).toBe('negative_stock');
  });
  it('keeps stock without an external PR out of item and brand stock totals', () => {
    const report = run(5, []);
    expect(report.items[0]?.totalStockLeft).toBe(0);
    expect(report.items[0]?.unallocatedQty).toBe(5);
    expect(report.brandSummary[0]?.totalStock).toBe(0);
    expect(report.reconciliation.actualStockQty).toBe(5);
    expect(report.reconciliation.unallocatedStockQty).toBe(5);
  });
  it('combines stock between companies without double counting intercompany purchases', () => {
    const report = allocateAgeing({ reportDate: '2026-11-29', balances: [{ erp: 'a', company: 'A', warehouse: 'WA', itemCode: 'SKU', stockUom: 'Nos', qty: 2 }, { erp: 'b', company: 'B', warehouse: 'WB', itemCode: 'SKU', stockUom: 'Nos', qty: 3 }], receipts: [source({ erp: 'a', company: 'A', receivedQty: 10 })], metadata: new Map() });
    expect(report.items[0]?.totalStockLeft).toBe(5);
    expect(report.items[0]?.buckets['0_30'].qty).toBe(5);
  });
  it('assigns boundary days once', () => {
    const dates = ['2026-11-29', '2026-10-30', '2026-10-29', '2026-09-30', '2026-09-29', '2026-08-31', '2026-08-30', '2026-07-02', '2026-07-01'];
    expect(dates.map((date) => bucketForPostingDate(date, '2026-11-29'))).toEqual(['0_30', '0_30', '31_60', '31_60', '61_90', '61_90', '91_150', '91_150', 'above_150']);
  });
});
