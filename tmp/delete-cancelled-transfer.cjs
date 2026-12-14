/**
 * Delete one cancelled MaterialTransfer row (and its lines) from the shop list.
 *   node scripts/with-env.mjs cosmo-prod node tmp/delete-cancelled-transfer.cjs            (preview)
 *   node scripts/with-env.mjs cosmo-prod node tmp/delete-cancelled-transfer.cjs --apply
 */
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const NAME = "MAT-STE-2026-00415";
(async () => {
  const rows = await prisma.materialTransfer.findMany({
    where: { erpName: NAME, status: "sent", targetWarehouse: "OGF Shop Warehouse - Cosmo" },
    select: { id: true, erpName: true, status: true, targetWarehouse: true, _count: { select: { lines: true } } },
  });
  console.log(rows);
  if (rows.length !== 1) throw new Error(`expected exactly 1 row, found ${rows.length}`);
  if (rows[0].status !== "sent") throw new Error("not in 'sent' status, refusing");
  if (process.argv.includes("--apply")) {
    await prisma.materialTransfer.delete({ where: { id: rows[0].id } });
    console.log("deleted");
  } else console.log("preview only; pass --apply");
})().finally(() => prisma.$disconnect());
