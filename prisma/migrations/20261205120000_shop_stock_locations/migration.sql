-- Shop Stock Status locations move from the fixed list in lib/shop-stock-status/config.ts to the
-- database (so they can later be edited from a settings screen).

-- CreateEnum
CREATE TYPE "ShopStockLocationType" AS ENUM ('shop', 'online');

-- CreateEnum
CREATE TYPE "ShopStockWarehouseRole" AS ENUM ('own', 'online_only');

-- CreateTable
CREATE TABLE "ShopStockLocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ShopStockLocationType" NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ropColumnKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopStockLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopStockLocationWarehouse" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "erpnextInstanceId" TEXT,
    "warehouse" TEXT NOT NULL,
    "role" "ShopStockWarehouseRole" NOT NULL DEFAULT 'own',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ShopStockLocationWarehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShopStockLocation_companyId_sortOrder_idx" ON "ShopStockLocation"("companyId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ShopStockLocation_companyId_key_key" ON "ShopStockLocation"("companyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ShopStockLocationWarehouse_locationId_warehouse_key" ON "ShopStockLocationWarehouse"("locationId", "warehouse");

-- AddForeignKey
ALTER TABLE "ShopStockLocation" ADD CONSTRAINT "ShopStockLocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopStockLocationWarehouse" ADD CONSTRAINT "ShopStockLocationWarehouse_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ShopStockLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopStockLocationWarehouse" ADD CONSTRAINT "ShopStockLocationWarehouse_erpnextInstanceId_fkey" FOREIGN KEY ("erpnextInstanceId") REFERENCES "ErpnextInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed: today's fixed list, for every company that has the Cosmo shop OSF columns (the company
-- the list was written for). Safe to run again: existing rows are left as they are.
INSERT INTO "ShopStockLocation" ("id", "companyId", "key", "name", "type", "sortOrder", "ropColumnKeys", "updatedAt")
SELECT md5(c."id" || ':shop-stock-location:' || v.key), c."id", v.key, v.name,
       v.type::"ShopStockLocationType", v.sort, v.rop, CURRENT_TIMESTAMP
FROM "Company" c
CROSS JOIN (VALUES
    ('ogf',          'OGF',          'shop',    1, ARRAY['cosmo_shop_ogf', 'lwk']),
    ('cool_planet',  'Cool Planet',  'shop',    2, ARRAY['cosmo_shop_coolplanet', 'mnk']),
    ('kiribathgoda', 'Kiribathgoda', 'shop',    3, ARRAY['cosmo_shop_kiribathgoda', 'ajs']),
    ('maharagama',   'Maharagama',   'shop',    4, ARRAY['cosmo_shop_maharagama', 'dro']),
    ('galle',        'Galle',        'shop',    5, ARRAY['cosmo_shop_gcc', 'chami_shop_gcc']),
    ('negombo',      'Negombo',      'shop',    6, ARRAY['cosmo_shop_negombo', 'thewan']),
    ('pepiliyana',   'Pepiliyana',   'shop',    7, ARRAY['cosmo_shop_pepiliyana', 'lmj']),
    ('cosmo',        'Cosmetics.lk', 'online',  8, ARRAY['cosmetics_lk']),
    ('chami',        'Chami',        'online',  9, ARRAY['chami']),
    ('kad',          'KAD',          'online', 10, ARRAY['kad']),
    ('spk',          'SPK',          'online', 11, ARRAY['spk']),
    ('pevi',         'Pevi',         'online', 12, ARRAY['pevi']),
    ('udara',        'Udara',        'online', 13, ARRAY['udara']),
    ('usp',          'USP',          'online', 14, ARRAY['usp'])
) AS v(key, name, type, sort, rop)
WHERE EXISTS (
    SELECT 1 FROM "OsfColumnConfig" o WHERE o."companyId" = c."id" AND o."key" = 'cosmo_shop_ogf'
)
ON CONFLICT ("companyId", "key") DO NOTHING;

-- Each warehouse's ERP instance comes from the OSF column of the same company (`osf`): the
-- column's own ERP instance, else its Cosmo location's.
INSERT INTO "ShopStockLocationWarehouse" ("id", "locationId", "erpnextInstanceId", "warehouse", "role", "sortOrder")
SELECT md5(l."id" || ':' || v.warehouse), l."id",
       (
           SELECT COALESCE(o."erpnextInstanceId", cl."erpnextInstanceId")
           FROM "OsfColumnConfig" o
           LEFT JOIN "CompanyLocation" cl ON cl."id" = o."companyLocationId"
           WHERE o."companyId" = l."companyId" AND o."key" = v.osf
       ),
       v.warehouse, v.role::"ShopStockWarehouseRole", v.sort
FROM "ShopStockLocation" l
JOIN (VALUES
    ('ogf',          'OGF Shop Warehouse - Cosmo',                  'own',         1, 'cosmo_shop_ogf'),
    ('ogf',          'Shop Warehouse - LWK',                        'own',         2, 'lwk'),
    ('ogf',          'Main Warehouse - LWK',                        'online_only', 3, 'lwk'),
    ('cool_planet',  'Cool Planet Nugegoda Shop Warehouse - Cosmo', 'own',         1, 'cosmo_shop_coolplanet'),
    ('cool_planet',  'Shop Warehouse - MNK',                        'own',         2, 'mnk'),
    ('cool_planet',  'Main Warehouse - MNK',                        'online_only', 3, 'mnk'),
    ('kiribathgoda', 'Kiribathgoda Shop Warehouse - Cosmo',         'own',         1, 'cosmo_shop_kiribathgoda'),
    ('kiribathgoda', 'Shop Warehouse - AJS',                        'own',         2, 'ajs'),
    ('kiribathgoda', 'Main Warehouse - AJS',                        'online_only', 3, 'ajs'),
    ('maharagama',   'Maharagama Shop Warehouse - Cosmo',           'own',         1, 'cosmo_shop_maharagama'),
    ('maharagama',   'Shop Warehouse - DRO',                        'own',         2, 'dro'),
    ('maharagama',   'Main Warehouse - DRO',                        'online_only', 3, 'dro'),
    ('galle',        'GCC Shop Warehouse - Cosmo',                  'own',         1, 'cosmo_shop_gcc'),
    ('galle',        'Shop Warehouse - Chami',                      'own',         2, 'chami_shop_gcc'),
    ('negombo',      'Negombo Shop Warehouse - Cosmo',              'own',         1, 'cosmo_shop_negombo'),
    ('negombo',      'Shop Warehouse - DTD',                        'own',         2, 'thewan'),
    ('negombo',      'Main Warehouse - DTD',                        'online_only', 3, 'thewan'),
    ('pepiliyana',   'Pepiliyana Shop Warehouse - Cosmo',           'own',         1, 'cosmo_shop_pepiliyana'),
    ('pepiliyana',   'Shop Warehouse - LMJ',                        'own',         2, 'lmj'),
    ('pepiliyana',   'Main Warehouse - LMJ',                        'online_only', 3, 'lmj'),
    ('cosmo',        'Main Warehouse - Cosmo',                      'own',         1, 'cosmetics_lk'),
    ('chami',        'Main Warehouse - Chami',                      'own',         1, 'chami'),
    ('kad',          'Main Warehouse - KAD',                        'own',         1, 'kad'),
    ('spk',          'Main Warehouse - SPK',                        'own',         1, 'spk'),
    ('pevi',         'Main Warehouses - Pevi',                      'own',         1, 'pevi'),
    ('udara',        'Main Warehouse - Udara',                      'own',         1, 'udara'),
    ('usp',          'Main Warehouse - USP',                        'own',         1, 'usp')
) AS v(loc, warehouse, role, sort, osf) ON v.loc = l."key"
ON CONFLICT ("locationId", "warehouse") DO NOTHING;
