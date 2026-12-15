/**
 * Split the LMJ OSF column like Chami: "LMJ" = main warehouse, plus a new LMJ shop column.
 * Existing LMJ ROP values stay on "lmj"; the shop column starts with blank ROPs.
 * Previews by default; --apply writes.
 *
 * Usage:
 *   node scripts/with-env.mjs cosmo-prod node scripts/add-lmj-shop-osf-column.mjs <companyId> [--apply]
 */

import { PrismaClient } from "@prisma/client";

const MAIN = "Main Warehouse - LMJ";
const SHOP = "Shop Warehouse - LMJ";

const companyId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!companyId) {
  console.error("Usage: node scripts/add-lmj-shop-osf-column.mjs <companyId> [--apply]");
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  const lmj = await prisma.osfColumnConfig.findUnique({
    where: { companyId_key: { companyId, key: "lmj" } },
    include: {
      companyLocation: {
        select: { erpnextWarehouse: true, erpWarehouses: { select: { warehouse: true } } },
      },
    },
  });
  if (!lmj?.companyLocation) throw new Error('No "lmj" column with a location for this company');

  const current = lmj.directWarehouses.length
    ? lmj.directWarehouses
    : [
        ...new Set(
          [
            lmj.companyLocation.erpnextWarehouse,
            ...lmj.companyLocation.erpWarehouses.map((w) => w.warehouse),
          ].filter(Boolean),
        ),
      ];
  console.log("LMJ column reads now:", current);
  console.log(`After: "LMJ" reads ${MAIN}; "LMJ ShopWarehouse Pepiliyana" reads ${SHOP}`);
  const dropped = current.filter((w) => w !== MAIN && w !== SHOP);
  if (dropped.length) console.log("WARNING, these would no longer be counted:", dropped);

  if (!apply) {
    console.log("Preview only. Re-run with --apply to write.");
    return;
  }

  const shop = {
    label: "LMJ ShopWarehouse Pepiliyana",
    companyLocationId: lmj.companyLocationId,
    erpnextInstanceId: lmj.erpnextInstanceId,
    directWarehouses: [SHOP],
    includeInStock: true,
    includeInRop: true,
    sortOrder: lmj.sortOrder + 5,
    active: true,
  };
  await prisma.$transaction([
    prisma.osfColumnConfig.update({ where: { id: lmj.id }, data: { directWarehouses: [MAIN] } }),
    prisma.osfColumnConfig.upsert({
      where: { companyId_key: { companyId, key: "lmj_shop" } },
      create: { companyId, key: "lmj_shop", ...shop },
      update: shop,
    }),
  ]);
  console.log("Done.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
