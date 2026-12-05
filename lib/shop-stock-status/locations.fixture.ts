/**
 * Tests only: the locations the 20261205120000_shop_stock_locations migration seeds (the former
 * fixed list in config.ts), as `loadShopStockLocations` returns them. Keep in step with the seed.
 */

import { buildShopStockTabColumns, type ShopStockLocation } from "@/lib/shop-stock-status/config";

const wh = (warehouse: string, role: "own" | "online_only" = "own") => ({
  erpnextInstanceId: null,
  warehouse,
  role,
});

export const SEEDED_SHOP_STOCK_LOCATIONS: ShopStockLocation[] = [
  {
    key: "ogf",
    name: "OGF",
    type: "shop",
    warehouses: [wh("OGF Shop Warehouse - Cosmo"), wh("Shop Warehouse - LWK"), wh("Main Warehouse - LWK", "online_only")],
    ropColumnKeys: ["cosmo_shop_ogf", "lwk"],
  },
  {
    key: "cool_planet",
    name: "Cool Planet",
    type: "shop",
    warehouses: [
      wh("Cool Planet Nugegoda Shop Warehouse - Cosmo"),
      wh("Shop Warehouse - MNK"),
      wh("Main Warehouse - MNK", "online_only"),
    ],
    ropColumnKeys: ["cosmo_shop_coolplanet", "mnk"],
  },
  {
    key: "kiribathgoda",
    name: "Kiribathgoda",
    type: "shop",
    warehouses: [
      wh("Kiribathgoda Shop Warehouse - Cosmo"),
      wh("Shop Warehouse - AJS"),
      wh("Main Warehouse - AJS", "online_only"),
    ],
    ropColumnKeys: ["cosmo_shop_kiribathgoda", "ajs"],
  },
  {
    key: "maharagama",
    name: "Maharagama",
    type: "shop",
    warehouses: [
      wh("Maharagama Shop Warehouse - Cosmo"),
      wh("Shop Warehouse - DRO"),
      wh("Main Warehouse - DRO", "online_only"),
    ],
    ropColumnKeys: ["cosmo_shop_maharagama", "dro"],
  },
  {
    key: "galle",
    name: "Galle",
    type: "shop",
    warehouses: [wh("GCC Shop Warehouse - Cosmo"), wh("Shop Warehouse - Chami")],
    ropColumnKeys: ["cosmo_shop_gcc", "chami_shop_gcc"],
  },
  {
    key: "negombo",
    name: "Negombo",
    type: "shop",
    warehouses: [
      wh("Negombo Shop Warehouse - Cosmo"),
      wh("Shop Warehouse - DTD"),
      wh("Main Warehouse - DTD", "online_only"),
    ],
    ropColumnKeys: ["cosmo_shop_negombo", "thewan"],
  },
  {
    key: "pepiliyana",
    name: "Pepiliyana",
    type: "shop",
    warehouses: [
      wh("Pepiliyana Shop Warehouse - Cosmo"),
      wh("Shop Warehouse - LMJ"),
      wh("Main Warehouse - LMJ", "online_only"),
    ],
    ropColumnKeys: ["cosmo_shop_pepiliyana", "lmj"],
  },
  { key: "cosmo", name: "Cosmetics.lk", type: "online", warehouses: [wh("Main Warehouse - Cosmo")], ropColumnKeys: ["cosmetics_lk"] },
  { key: "chami", name: "Chami", type: "online", warehouses: [wh("Main Warehouse - Chami")], ropColumnKeys: ["chami"] },
  { key: "kad", name: "KAD", type: "online", warehouses: [wh("Main Warehouse - KAD")], ropColumnKeys: ["kad"] },
  { key: "spk", name: "SPK", type: "online", warehouses: [wh("Main Warehouse - SPK")], ropColumnKeys: ["spk"] },
  { key: "pevi", name: "Pevi", type: "online", warehouses: [wh("Main Warehouses - Pevi")], ropColumnKeys: ["pevi"] },
  { key: "udara", name: "Udara", type: "online", warehouses: [wh("Main Warehouse - Udara")], ropColumnKeys: ["udara"] },
  { key: "usp", name: "USP", type: "online", warehouses: [wh("Main Warehouse - USP")], ropColumnKeys: ["usp"] },
];

export const SEEDED_SHOP_STOCK_COLUMNS = buildShopStockTabColumns(SEEDED_SHOP_STOCK_LOCATIONS);
