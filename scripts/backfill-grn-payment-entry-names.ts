import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const apply = process.argv.includes("--apply");
if ((process.env.NEXT_PUBLIC_APP_NAME ?? "").toLowerCase().includes("vault")) throw new Error("Cosmo only");

async function main() {
  const approvals = await db.grnPaymentApproval.findMany({ where: { paidAt: { not: null }, paymentEntryName: null },
    select: { id: true, companyId: true, purchaseReceiptName: true, purchaseReceiptIsBackfill: true } });
  const [live, backfill] = await Promise.all([
    db.grnPurchaseReceipt.findMany({ where: { name: { in: approvals.filter((a) => !a.purchaseReceiptIsBackfill).map((a) => a.purchaseReceiptName) } },
      select: { name: true, companyId: true, companyLocation: { select: { erpnextCompany: true,
        erpnextInstance: { select: { baseUrl: true, apiKey: true, apiSecret: true } } } } } }),
    db.grnBackfillPurchaseReceipt.findMany({ where: { name: { in: approvals.filter((a) => a.purchaseReceiptIsBackfill).map((a) => a.purchaseReceiptName) } },
      select: { name: true, companyId: true, companyLocation: { select: { erpnextCompany: true,
        erpnextInstance: { select: { baseUrl: true, apiKey: true, apiSecret: true } } } } } }),
  ]);
  const [invoices, oldInvoices] = await Promise.all([
    db.grnPurchaseInvoice.findMany({ where: { purchaseReceiptName: { in: approvals.map((a) => a.purchaseReceiptName) },
      docstatus: 1, deletedAt: null, isReturn: { not: 1 } }, select: { companyId: true, purchaseReceiptName: true, name: true } }),
    db.grnBackfillPurchaseInvoice.findMany({ where: { purchaseReceiptName: { in: approvals.map((a) => a.purchaseReceiptName) },
      docstatus: 1, deletedAt: null, isReturn: { not: 1 } }, select: { companyId: true, purchaseReceiptName: true, name: true } }),
  ]);
  const receiptMap = new Map([...live.map((r) => [`${r.companyId}:${r.name}:false`, r] as const),
    ...backfill.map((r) => [`${r.companyId}:${r.name}:true`, r] as const)]);
  const invoiceMap = new Map<string, string[]>();
  for (const invoice of [...invoices, ...oldInvoices]) {
    const key = `${invoice.companyId}:${invoice.purchaseReceiptName}`;
    invoiceMap.set(key, [...new Set([...(invoiceMap.get(key) ?? []), invoice.name])]);
  }
  const stats = { candidates: approvals.length, matched: 0, ambiguous: 0, missing: 0, errors: 0, updated: 0 };
  for (const approval of approvals) {
    const receipt = receiptMap.get(`${approval.companyId}:${approval.purchaseReceiptName}:${approval.purchaseReceiptIsBackfill}`);
    const instance = receipt?.companyLocation?.erpnextInstance;
    const names = invoiceMap.get(`${approval.companyId}:${approval.purchaseReceiptName}`) ?? [];
    if (!instance?.baseUrl || !instance.apiKey || !instance.apiSecret || !receipt?.companyLocation?.erpnextCompany || !names.length) { stats.missing++; continue; }
    try {
      const found = new Map<string, { name: string; company?: string; docstatus?: number; payment_type?: string; party_type?: string }>();
      for (const name of names) {
        const query = new URLSearchParams({ fields: JSON.stringify(["name"]),
          filters: JSON.stringify([["Payment Entry Reference", "reference_name", "=", name]]), limit_page_length: "500" });
        const response = await fetch(`${instance.baseUrl.replace(/\/$/, "")}/api/resource/Payment%20Entry?${query}`,
          { headers: { Authorization: `token ${instance.apiKey}:${instance.apiSecret}` }, signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error(`Payment Entry lookup HTTP ${response.status}`);
        const rows = (await response.json() as { data?: Array<{ name: string }> }).data ?? [];
        for (const row of rows) {
          if (found.has(row.name)) continue;
          const details = await fetch(`${instance.baseUrl.replace(/\/$/, "")}/api/resource/Payment%20Entry/${encodeURIComponent(row.name)}`,
            { headers: { Authorization: `token ${instance.apiKey}:${instance.apiSecret}` }, signal: AbortSignal.timeout(20000) });
          if (!details.ok) throw new Error(`Payment Entry HTTP ${details.status}`);
          const entry = (await details.json() as { data: { name: string; company?: string; docstatus?: number; payment_type?: string; party_type?: string;
            references?: Array<{ reference_doctype?: string; reference_name?: string; allocated_amount?: number }> } }).data;
          if (entry.docstatus === 1 && entry.company === receipt.companyLocation.erpnextCompany && entry.payment_type === "Pay" && entry.party_type === "Supplier" &&
            entry.references?.some((ref) => ref.reference_doctype === "Purchase Invoice" && ref.reference_name === name && Number(ref.allocated_amount) > 0)) found.set(entry.name, entry);
        }
      }
      if (found.size !== 1) { stats[found.size ? "ambiguous" : "missing"]++; continue; }
      const entry = [...found.keys()][0];
      stats.matched++;
      console.log(`${approval.purchaseReceiptName}: ${entry}`);
      if (apply) {
        const result = await db.grnPaymentApproval.updateMany({ where: { id: approval.id, paidAt: { not: null }, paymentEntryName: null }, data: { paymentEntryName: entry } });
        stats.updated += result.count;
      }
    } catch (error) { stats.errors++; console.error(`${approval.purchaseReceiptName}: ${String(error)}`); }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...stats }));
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
