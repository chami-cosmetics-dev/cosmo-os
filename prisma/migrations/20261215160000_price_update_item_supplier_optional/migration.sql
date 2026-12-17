-- Suppliers are selected on each actual sticker batch. Keep historical values.
ALTER TABLE "PriceUpdateItem" ALTER COLUMN "supplierId" DROP NOT NULL;
