/** Dry run by default. Apply only after the additive migration is deployed. */
import { PrismaClient } from "@prisma/client";
import { isPurchaseInvoiceRetained } from "@/lib/grn-storage/retention";
import { syncGrnStorageInvoiceCore } from "@/lib/grn-storage/sync-core";
import { backfillGrnStorageSuppliers } from "@/lib/grn-storage/bootstrap-suppliers";

const prisma = new PrismaClient();

const apply = process.argv.includes("--apply");
const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" }).formatToParts(new Date());
const year = Number(parts.find((part) => part.type === "year")?.value);
const month = Number(parts.find((part) => part.type === "month")?.value);
const from = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
const parseCreation = (value: string) => new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value.replace(" ", "T")}+05:30`);
let found = 0;
let eligible = 0;
let processed = 0;

async function main() {
  console.log(JSON.stringify({ supplierBackfill: await backfillGrnStorageSuppliers(prisma, apply) }));
  const instances = await prisma.erpnextInstance.findMany({ select: {
    id: true, label: true, baseUrl: true, apiKey: true, apiSecret: true,
    locations: { where: { erpnextCompany: { not: null } }, select: { erpnextCompany: true } },
  } });
  for (const instance of instances) {
    for (const location of instance.locations) {
      const company = location.erpnextCompany;
      if (!company) continue;
      for (let offset = 0; ; offset += 100) {
        const query = new URLSearchParams({
          fields: JSON.stringify(["name", "company", "supplier", "supplier_name", "creation", "posting_date", "is_return", "return_against"]),
          filters: JSON.stringify([["company", "=", company], ["creation", ">=", `${from} 00:00:00`]]),
          limit_start: String(offset), limit_page_length: "100", order_by: "creation asc, name asc",
        });
        const response = await fetch(`${instance.baseUrl.replace(/\/$/, "")}/api/resource/Purchase%20Invoice?${query}`, {
          headers: { Authorization: `token ${instance.apiKey}:${instance.apiSecret}`, Accept: "application/json" },
          signal: AbortSignal.timeout(30000), cache: "no-store",
        });
        if (!response.ok) throw new Error(`ERP ${instance.label} ${company}: ${response.status}`);
        const rows = (await response.json() as { data?: Array<{ name: string; company: string; supplier: string;
          supplier_name?: string; creation: string; posting_date?: string; is_return?: number; return_against?: string | null }> }).data;
        if (!Array.isArray(rows)) throw new Error(`Invalid ERP response from ${instance.label}`);
        found += rows.length;
        for (const row of rows) {
          if (!row.creation || !isPurchaseInvoiceRetained(parseCreation(row.creation)) ||
            row.is_return === 1 || row.return_against?.trim()) continue;
          eligible++;
          if (apply) {
            await syncGrnStorageInvoiceCore(prisma, { erpCompany: row.company, sourceErpId: instance.id,
              invoiceId: row.name, supplierId: row.supplier, supplierName: row.supplier_name,
              creation: parseCreation(row.creation), postingDate: row.posting_date,
              isReturn: row.is_return, returnAgainst: row.return_against });
            processed++;
          }
        }
        if (rows.length < 100) break;
      }
    }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", from, found, eligible, processed }));
}

main().catch((cause) => { console.error(cause); process.exitCode = 1; }).finally(async () => prisma.$disconnect());
