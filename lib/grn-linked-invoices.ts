import { prisma } from "@/lib/prisma";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

type Receipt = { companyId: string; name: string; isBackfill: boolean };
export const grnInvoiceReceiptKey = (row: Receipt) => JSON.stringify([row.companyId, row.name, row.isBackfill]);

/** Resolve real purchase invoices, including links stored on invoice items. */
export async function loadGrnLinkedInvoiceKeys(receipts: Receipt[]): Promise<Set<string>> {
  const keys = new Set<string>();
  if (isVaultOsDeployment() || receipts.length === 0) return keys;
  await Promise.all([false, true].map(async (isBackfill) => {
    const selected = receipts.filter((row) => row.isBackfill === isBackfill);
    if (!selected.length) return;
    const names = [...new Set(selected.map((row) => row.name))];
    const wanted = new Set(selected.map(grnInvoiceReceiptKey));
    const args = {
      where: {
        companyId: { in: [...new Set(selected.map((row) => row.companyId))] },
        deletedAt: null,
        docstatus: { not: 2 },
        AND: [{ OR: [{ isReturn: 0 }, { isReturn: null }] }],
        OR: [{ purchaseReceiptName: { in: names } }, { items: { some: { purchaseReceipt: { in: names } } } }],
      },
      select: { companyId: true, purchaseReceiptName: true, items: { select: { purchaseReceipt: true } } },
    };
    const invoices = isBackfill
      ? await prisma.grnBackfillPurchaseInvoice.findMany(args)
      : await prisma.grnPurchaseInvoice.findMany(args);
    for (const invoice of invoices) {
      for (const name of [invoice.purchaseReceiptName, ...invoice.items.map((item) => item.purchaseReceipt)]) {
        if (!name) continue;
        const key = grnInvoiceReceiptKey({ companyId: invoice.companyId, name, isBackfill });
        if (wanted.has(key)) keys.add(key);
      }
    }
  }));
  return keys;
}
