-- Shop Stock Status: ERP warehouses the "not on any card" warning ignores. Edited on the
-- Locations screen. Needs 20261205120000_shop_stock_locations first.

-- CreateTable
CREATE TABLE "ShopStockExcludedWarehouse" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopStockExcludedWarehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopStockExcludedWarehouse_companyId_pattern_key" ON "ShopStockExcludedWarehouse"("companyId", "pattern");

-- AddForeignKey
ALTER TABLE "ShopStockExcludedWarehouse" ADD CONSTRAINT "ShopStockExcludedWarehouse_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopStockExcludedWarehouse" ADD CONSTRAINT "ShopStockExcludedWarehouse_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed: ERPNext's standard non-selling warehouses, for every company that has Shop Stock Status
-- locations. Safe to run again: existing rows are left as they are.
INSERT INTO "ShopStockExcludedWarehouse" ("id", "companyId", "pattern")
SELECT md5(c."id" || ':shop-stock-excluded:' || v.pattern), c."id", v.pattern
FROM "Company" c
CROSS JOIN (VALUES
    ('Stores - *'),
    ('Goods In Transit - *'),
    ('Work In Progress - *'),
    ('Finished Goods - *')
) AS v(pattern)
WHERE EXISTS (SELECT 1 FROM "ShopStockLocation" l WHERE l."companyId" = c."id")
ON CONFLICT ("companyId", "pattern") DO NOTHING;
