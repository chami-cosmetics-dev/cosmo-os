export type PurchaseInvoiceRef = {
  name: string;
  supplier: string;
  supplierName: string | null;
  purchaseReceiptName: string | null;
  supplierStockReturnName: string | null;
  billNo: string | null;
  erpUrl: string | null;
  postingDate: string | null;
  docstatus: number | null;
  status: string | null;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    rate: number;
    amount: number;
    purchaseReceipt: string | null;
    purchaseReceiptItem: string | null;
    supplierStockReturn: string | null;
    supplierStockReturnItem: string | null;
    stockUom: string | null;
  }[];
};

export type MaterialIssueRef = {
  name: string;
  stockReturnName: string;
  erpUrl: string | null;
  docstatus: number | null;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    stockUom: string | null;
    effectiveRate: number | null;
  }[];
};

type PriceInvoice = Pick<PurchaseInvoiceRef, "name" | "purchaseReceiptName" | "supplierStockReturnName" | "billNo" | "items">;

type PriceReceipt = {
  name: string;
  adjustmentNos: string[];
  purchaseInvoice: PriceInvoice | null;
  purchaseInvoices: PriceInvoice[];
  supplierStockReturnPurchaseInvoice: PriceInvoice | null;
  supplierStockReturnPurchaseInvoices: PriceInvoice[];
};
type PriceReturn = {
  name: string;
  companyId: string;
  materialIssue: MaterialIssueRef | null;
  items: { itemCode: string; qty: number }[];
};

export function buildPriceTallyRows(
  ssr: PriceReturn | PriceReturn[] | null,
  pr: PriceReceipt | PriceReceipt[] | null,
) {
  const epsilon = 0.000001;
  const purchaseReceipts = pr ? (Array.isArray(pr) ? pr : [pr]) : [];
  const stockReturns = ssr ? (Array.isArray(ssr) ? ssr : [ssr]) : [];
  type PriceEntry = {
    sourceName: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    amount: number;
    stockUom: string | null;
    rateOverride?: number | null;
  };
  const purchaseInvoiceItems = purchaseReceipts.flatMap((receipt) => {
    const invoices = receipt.purchaseInvoices.length > 0
      ? receipt.purchaseInvoices
      : receipt.purchaseInvoice
        ? [receipt.purchaseInvoice]
        : [];
    return invoices.flatMap((invoice) =>
      invoice.items
        .filter(
          (item) =>
            item.purchaseReceipt === receipt.name ||
            (!item.purchaseReceipt && invoice.purchaseReceiptName === receipt.name && !item.supplierStockReturn),
        )
        .map((item): PriceEntry => ({
          sourceName: invoice.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: item.qty,
          amount: item.amount,
          stockUom: item.stockUom,
        })),
    );
  });
  const supplierStockReturnPurchaseInvoices = purchaseReceipts
    .flatMap((receipt) =>
      receipt.supplierStockReturnPurchaseInvoices.length > 0
        ? receipt.supplierStockReturnPurchaseInvoices
        : receipt.supplierStockReturnPurchaseInvoice
          ? [receipt.supplierStockReturnPurchaseInvoice]
          : [],
    )
    .filter((invoice, index, invoices) => invoices.findIndex((candidate) => candidate.name === invoice.name) === index);
  const supplierStockReturnNames = new Set(
    (stockReturns.length > 0
      ? stockReturns.map((stockReturn) => stockReturn.name)
      : purchaseReceipts.flatMap((receipt) => receipt.adjustmentNos)
    ).filter(Boolean),
  );
  const stockReturnNamesForInvoice = (invoice: PriceInvoice) => {
    const names = new Set(
      invoice.items
        .map((item) => item.supplierStockReturn)
        .filter((name): name is string => Boolean(name && supplierStockReturnNames.has(name))),
    );
    if (invoice.supplierStockReturnName && supplierStockReturnNames.has(invoice.supplierStockReturnName)) {
      names.add(invoice.supplierStockReturnName);
    }
    if (invoice.billNo?.startsWith("SSR-")) {
      const name = invoice.billNo.slice(4).trim();
      if (supplierStockReturnNames.has(name)) names.add(name);
    }
    if (names.size === 0 && stockReturns.length === 1) names.add(stockReturns[0].name);
    return names;
  };
  const stockReturnsWithPiReturn = new Set<string>();
  const ssrInvoiceItems = supplierStockReturnPurchaseInvoices.flatMap((invoice) => {
    const invoiceStockReturnNames = stockReturnNamesForInvoice(invoice);
    for (const name of invoiceStockReturnNames) stockReturnsWithPiReturn.add(name);
    const hasTaggedItems = invoice.items.some(
      (item) => item.supplierStockReturn != null && supplierStockReturnNames.has(item.supplierStockReturn),
    );
    return invoice.items
      .filter((item) =>
        hasTaggedItems
          ? item.supplierStockReturn != null && invoiceStockReturnNames.has(item.supplierStockReturn)
          : invoiceStockReturnNames.size === 1,
      )
      .map((item): PriceEntry => ({
        sourceName: invoice.name,
        itemCode: item.itemCode,
        itemName: item.itemName,
        qty: item.qty,
        amount: item.amount,
        stockUom: item.stockUom,
      }));
  });

  const materialIssueRemainingQty = new Map<string, number>();
  const legacyMaterialIssueItems: PriceEntry[] = [];
  for (const stockReturn of stockReturns) {
    const materialIssue = stockReturn.materialIssue;
    if (!materialIssue || stockReturnsWithPiReturn.has(stockReturn.name)) continue;
    const stockReturnItemsByCode = new Map<string, number>();
    for (const item of stockReturn.items) {
      stockReturnItemsByCode.set(item.itemCode, (stockReturnItemsByCode.get(item.itemCode) ?? 0) + Math.abs(item.qty));
    }
    for (const [itemCode, requiredQty] of stockReturnItemsByCode) {
      let remainingQty = requiredQty;
      for (const materialIssueItem of materialIssue.items) {
        if (remainingQty <= epsilon || materialIssueItem.itemCode !== itemCode) continue;
        const sourceKey = `${stockReturn.companyId}:${materialIssue.name}:${materialIssueItem.name}`;
        const availableQty = materialIssueRemainingQty.get(sourceKey) ?? Math.abs(materialIssueItem.qty);
        const allocatedQty = Math.min(remainingQty, availableQty);
        if (allocatedQty <= epsilon) continue;
        const rate = materialIssueItem.effectiveRate;
        legacyMaterialIssueItems.push({
          sourceName: `Material Issue ${materialIssue.name}`,
          itemCode,
          itemName: materialIssueItem.itemName,
          qty: allocatedQty,
          amount: rate == null ? 0 : rate * allocatedQty,
          stockUom: materialIssueItem.stockUom,
          rateOverride: rate,
        });
        materialIssueRemainingQty.set(sourceKey, availableQty - allocatedQty);
        remainingQty -= allocatedQty;
      }
    }
  }

  const supplierSideItems = [...ssrInvoiceItems, ...legacyMaterialIssueItems];
  if (!purchaseInvoiceItems.length && !supplierSideItems.length) return [];

  const groupItems = (entries: PriceEntry[]) => {
    const grouped = new Map<
      string,
      {
        itemName: string | null;
        qty: number;
        amount: number;
        uom: string | null;
        prices: Map<string, { qty: number; amount: number; rateOverride?: number | null }>;
      }
    >();
    for (const entry of entries) {
      const current = grouped.get(entry.itemCode);
      const prices = current?.prices ?? new Map<string, { qty: number; amount: number; rateOverride?: number | null }>();
      const sourcePrice = prices.get(entry.sourceName);
      prices.set(entry.sourceName, {
        qty: (sourcePrice?.qty ?? 0) + entry.qty,
        amount: (sourcePrice?.amount ?? 0) + entry.amount,
        ...(entry.rateOverride !== undefined ? { rateOverride: entry.rateOverride } : {}),
      });
      grouped.set(entry.itemCode, {
        itemName: current?.itemName ?? entry.itemName,
        qty: (current?.qty ?? 0) + entry.qty,
        amount: (current?.amount ?? 0) + entry.amount,
        uom: current?.uom ?? entry.stockUom,
        prices,
      });
    }
    return grouped;
  };

  const prByItem = groupItems(purchaseInvoiceItems);
  const ssrByItem = groupItems(supplierSideItems);

  return Array.from(new Set([...prByItem.keys(), ...ssrByItem.keys()]))
    .map((itemCode) => {
      const prItem = prByItem.get(itemCode);
      const ssrItem = ssrByItem.get(itemCode);
      const prPrices = [...(prItem?.prices ?? new Map())].map(([invoiceName, price]) => ({
        invoiceName,
        qty: Math.abs(price.qty),
        rate: price.rateOverride !== undefined
          ? price.rateOverride
          : price.qty ? Math.abs(price.amount / price.qty) : null,
      }));
      const ssrPrices = [...(ssrItem?.prices ?? new Map())].map(([invoiceName, price]) => ({
        invoiceName,
        qty: Math.abs(price.qty),
        rate: price.rateOverride !== undefined
          ? price.rateOverride
          : price.qty ? Math.abs(price.amount / price.qty) : null,
      }));
      const prRate = prPrices.length === 1 ? prPrices[0].rate : prItem?.qty ? prItem.amount / prItem.qty : null;
      const ssrRate = ssrPrices.length === 1 ? ssrPrices[0].rate : ssrItem?.qty ? Math.abs(ssrItem.amount / ssrItem.qty) : null;
      let prIndex = 0;
      let ssrIndex = 0;
      let prRemaining = prPrices[0]?.qty ?? 0;
      let ssrRemaining = ssrPrices[0]?.qty ?? 0;
      let priceMismatch = false;
      while (prIndex < prPrices.length && ssrIndex < ssrPrices.length) {
        const prPrice = prPrices[prIndex];
        const ssrPrice = ssrPrices[ssrIndex];
        if (!prPrice || !ssrPrice) break;
        const prPriceRate = prPrice.rate;
        const ssrPriceRate = ssrPrice.rate;
        const allocatedQty = Math.min(prRemaining, ssrRemaining);
        if (
          allocatedQty > epsilon &&
          (prPriceRate == null ||
            ssrPriceRate == null ||
            Math.abs(prPriceRate - ssrPriceRate) > epsilon)
        ) {
          priceMismatch = true;
        }
        prRemaining -= allocatedQty;
        ssrRemaining -= allocatedQty;
        if (prRemaining <= epsilon) {
          prIndex += 1;
          prRemaining = prPrices[prIndex]?.qty ?? 0;
        }
        if (ssrRemaining <= epsilon) {
          ssrIndex += 1;
          ssrRemaining = ssrPrices[ssrIndex]?.qty ?? 0;
        }
      }
      return {
        itemCode,
        itemName: prItem?.itemName ?? ssrItem?.itemName ?? null,
        prQty: prItem?.qty ?? 0,
        ssrQty: ssrItem?.qty ?? 0,
        prRate,
        ssrRate,
        prAmount: prItem?.amount ?? 0,
        ssrAmount: ssrItem?.amount ?? 0,
        prPrices,
        ssrPrices,
        uom: prItem?.uom ?? ssrItem?.uom ?? null,
        issue: priceMismatch,
      };
    })
    .sort((a, b) => Number(a.issue) - Number(b.issue) || a.itemCode.localeCompare(b.itemCode));
}

