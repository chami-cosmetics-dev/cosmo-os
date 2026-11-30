/** Dry run by default. Marks empty PI return folders inactive without deleting records. */
import { Prisma, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

type ReturnFolder = { id: string; invoiceId: string; fileCount: bigint };

async function main() {
  const folders = await prisma.$queryRaw<ReturnFolder[]>(Prisma.sql`
    SELECT f."id", f."erpInvoiceId" AS "invoiceId", COUNT(DISTINCT sf."id") AS "fileCount"
    FROM "grn_storage_folders" f
    JOIN "CompanyLocation" l ON l."id" = f."companyId" AND l."erpnextInstanceId" = f."sourceErp"
    JOIN (
      SELECT "companyId", "name", "isReturn", "returnAgainst", "rawPayload" FROM "GrnPurchaseInvoice"
      UNION ALL
      SELECT "companyId", "name", "isReturn", "returnAgainst", "rawPayload" FROM "GrnBackfillPurchaseInvoice"
    ) pi ON pi."companyId" = l."companyId" AND pi."name" = f."erpInvoiceId"
      AND LOWER(TRIM(l."erpnextCompany")) = LOWER(TRIM(COALESCE(
        pi."rawPayload"->>'company', pi."rawPayload"->'data'->>'company'
      )))
    LEFT JOIN "grn_storage_files" sf ON sf."folderId" = f."id"
    WHERE f."type" = 'PI' AND f."status" = 'ACTIVE'
      AND (pi."isReturn" = 1 OR NULLIF(TRIM(pi."returnAgainst"), '') IS NOT NULL)
    GROUP BY f."id", f."erpInvoiceId"
  `);
  const withFiles = folders.filter((folder) => folder.fileCount > BigInt(0));
  const emptyIds = folders.filter((folder) => folder.fileCount === BigInt(0)).map((folder) => folder.id);
  let excluded = 0;
  if (apply) {
    if (withFiles.length) throw new Error(`${withFiles.length} return folders contain files; review them before applying`);
    for (let i = 0; i < emptyIds.length; i += 200) {
      const result = await prisma.grnStorageFolder.updateMany({
        where: { id: { in: emptyIds.slice(i, i + 200) }, type: "PI", status: "ACTIVE", files: { none: {} } },
        data: { status: "RETURN_EXCLUDED" },
      });
      excluded += result.count;
    }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", returnFolders: folders.length,
    withFiles: withFiles.length, empty: emptyIds.length, excluded }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => prisma.$disconnect());
