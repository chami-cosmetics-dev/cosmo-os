import "server-only";
import { prisma } from "@/lib/prisma";
import {
  getAllOsfErpInstances,
  type OsfErpCredentials,
} from "@/lib/osf/erp-stock";
import { resolveOsfColumns } from "@/lib/osf/column-config";
import { buildCatalogRows } from "@/lib/osf/catalog-rows";
import { filterCatalogExcludingErpDisabled } from "@/lib/osf/erp-disabled";
import { baseSku } from "@/lib/osf/base-sku";
import { monthKeyInColombo } from "@/lib/osf/monthly-sales";
import {
  resolveErpSlots,
  normalizeSkuKey,
  resolveProductPriorityFieldName,
} from "@/lib/product-items/erp-priority-sync";
import { stockHealthStatusOf } from "@/lib/stock-health/calc";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { resolveVaultBusinessUnits } from "@/lib/vault-osf/columns";
import { vaultErpGetJson } from "@/lib/vault-osf/erp-client";
import { addSales, RopSalesError, type MonthSales, type SaleLine } from "./live-sales";
import type { InputRow } from "./calculate";

type Filter = [string, string, unknown] | [string, string, string, unknown];
const cosmoWarehouseDefaults: Record<"erp1" | "erp2", Record<string, InputRow["type"]>> = {
  erp1: {
    "Main Warehouse - Cosmo": "Online",
    "GCC Shop Warehouse - Cosmo": "Shop",
    "Pepiliyana Shop Warehouse - Cosmo": "Shop",
    "OGF Shop Warehouse - Cosmo": "Shop",
    "Kiribathgoda Shop Warehouse - Cosmo": "Shop",
    "Maharagama Shop Warehouse - Cosmo": "Shop",
    "Cool Planet Nugegoda Shop Warehouse - Cosmo": "Shop",
    "Negombo Shop Warehouse - Cosmo": "Shop",
    "Nittambuwa Shop Warehouse - Cosmo": "Shop",
  },
  erp2: {
    "Main Warehouse - LMJ": "Excluded",
    "Shop Warehouse - LMJ": "Shop",
    "Main Warehouse - LWK": "Excluded",
    "Shop Warehouse - LWK": "Excluded",
    "Main Warehouse - MNK": "Excluded",
    "Shop Warehouse - MNK": "Shop",
    "Main Warehouse - AJS": "Excluded",
    "Shop Warehouse - AJS": "Shop",
    "Main Warehouse - Chami": "Online",
    "Shop Warehouse - Chami": "Shop",
    "Main Warehouse - DRO": "Excluded",
    "Shop Warehouse - DRO": "Shop",
    "Main Warehouse - SPK": "Excluded",
    "Shop Warehouse - SPK": "Shop",
    "Main Warehouses - Pevi": "Online",
    "Main Warehouse - DTD": "Excluded",
    "Shop Warehouse - DTD": "Excluded",
    "Main Warehouse - KAD": "Online",
    "Main Warehouse - USP": "Online",
    "Shop Warehouse - USP": "Shop",
    "Main Warehouse - Udara": "Online",
  },
};

async function scan<T>(
  cfg: OsfErpCredentials,
  doctype: string,
  fields: string[],
  filters: Filter[],
  order: string,
  consume: (rows: T[]) => void,
) {
  const size = 500;
  for (let offset = 0; ;) {
    const query = new URLSearchParams({
      fields: JSON.stringify(fields),
      filters: JSON.stringify(filters),
      order_by: order,
      limit_start: String(offset),
      limit_page_length: String(size),
    });
    const path = "/api/resource/" + encodeURIComponent(doctype) + "?" + query;
    const readPage = () => vaultErpGetJson<{ data: T[] }>(cfg, path);
    const response = await readPage().catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (message !== "fetch failed" && !/\[(408|429|502|503|504)\]:/.test(message))
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return readPage();
    });
    if (!Array.isArray(response.data))
      throw Error("ERP returned incomplete " + doctype + " data.");
    if (!response.data.length) return;
    consume(response.data);
    offset += response.data.length;
  }
}

export async function assignmentWarehouses() {
  const companies = await prisma.osfColumnConfig.findMany({
    where: {active: true, includeInRop: true},
    distinct: ["companyId"],
    select: {companyId: true},
    orderBy: {companyId: "asc"},
  });
  const scopes = await Promise.all(companies.map(async ({companyId}) => {
    const {warehouses} = await warehouseScope(companyId);
    return warehouses.map(w => ({...w, sourceCompanyId: companyId}));
  }));
  return scopes.flat();
}

async function warehouseScope(companyId: string) {
  const [columns, instances] = await Promise.all([
    resolveOsfColumns(companyId),
    getAllOsfErpInstances(companyId),
  ]);
  const vault = isVaultOsDeployment();
  const slots = resolveErpSlots(instances);
  // The legacy SPK location supplies only Main. Prefer any explicit shop mapping,
  // including an inactive one, so the ROP fallback cannot undo an opt-out.
  const spkShop = "Shop Warehouse - SPK";
  const spkShopMapped = columns.some(
    (c) => c.erpnextInstanceId === slots.erp2?.id && c.warehouses.includes(spkShop),
  );
  const unitKeys = new Set<string>(
    resolveVaultBusinessUnits(columns).map((unit) => unit.key),
  );
  const seen = new Set<string>();
  const warehouses = columns
    .filter(
      (c) => c.active && c.includeInRop && (!vault || unitKeys.has(c.key)),
    )
    .flatMap((c) => {
      const instance = instances.find((i) => i.id === c.erpnextInstanceId);
      if (!instance || !c.warehouses.length)
        throw Error(
          "Check the ERP instance and warehouses for OSF column " +
            c.label +
            ".",
        );
      const type: InputRow["type"] =
        c.warehouseType?.toUpperCase() === "ONLINE"
          ? "Online"
          : ["SHOP", "OUTLET"].includes(c.warehouseType?.toUpperCase() ?? "")
            ? "Shop"
            : "Excluded";
      const includeSpkShop = !vault && instance.id === slots.erp2?.id &&
        c.key === "spk" && !spkShopMapped && c.warehouses.includes("Main Warehouse - SPK");
      const scope = includeSpkShop ? [...c.warehouses, spkShop] : c.warehouses;
      return scope.map((warehouse) => {
        let warehouseType = type;
        if (!vault && instance.id === slots.erp1?.id)
          warehouseType = cosmoWarehouseDefaults.erp1[warehouse] ?? type;
        if (!vault && instance.id === slots.erp2?.id)
          warehouseType = cosmoWarehouseDefaults.erp2[warehouse] ?? type;
        const id = JSON.stringify([instance.id, warehouse]);
        if (seen.has(id))
          throw Error(
            "Warehouse " +
              warehouse +
              " is mapped twice on " +
              (instance.label || "the ERP instance") +
              ".",
          );
        seen.add(id);
        return {
          warehouse,
          warehouseId: id,
          instanceId: instance.id,
          instanceName: instance.label || c.label,
          company: c.erpCompany || null,
          type: warehouseType,
        };
      });
    });
  return { warehouses, instances };
}

type ItemLine = {
  item_name: string;
  brand: string | null;
  [field: string]: string | number | null;
  item_code: string;
  variant_of: string | null;
  modified: string;
  warehouse: string | null;
  warehouse_reorder_level: number | string | null;
};
export async function readProducts(companyId: string, instanceId: string, includeCatalog = true) {
  const { warehouses, instances } = await warehouseScope(companyId);
  const scope = warehouses.filter((w) => w.instanceId === instanceId);
  const instance = instances.find((i) => i.id === instanceId);
  if (!scope.length || !instance) throw Error("Unknown warehouse scope.");
  const cfg = instance.cfg,
    slots = resolveErpSlots(instances);
  const priorityField = await resolveProductPriorityFieldName(cfg);
  const vault = isVaultOsDeployment();
  const disabledFlags = new Map<string, boolean>();
  const erp = new Map<
    string,
    {
      base: string;
      version: string;
      name: string;
      brand: string;
      priority: string | null;
      levels: Map<string, number>;
      invalid: Set<string>;
    }
  >();
  const suppliers = new Map<string, Set<string>>();
  const actualWarehouses = new Map<string, string>();
  const [items, profiles] = await Promise.all([
    buildCatalogRows(companyId, { includeInactive: vault }),
    prisma.productOsfProfile.findMany({
      where: { companyId },
      select: { sku: true, shopAvailability: true },
    }),
    scan<{ name: string; company: string }>(
      cfg,
      "Warehouse",
      ["name", "company"],
      [
        ["name", "in", scope.map((w) => w.warehouse)],
        ["disabled", "=", 0],
        ["is_group", "=", 0],
      ],
      "name asc",
      (rows) => rows.forEach((w) => actualWarehouses.set(w.name, w.company)),
    ),
    scan<ItemLine>(
      cfg,
      "Item",
      [
        "item_code",
        "item_name",
        "brand",
        ...(!vault ? ["disabled"] : []),
        ...(priorityField ? [priorityField] : []),
        "variant_of",
        "modified",
        "`tabItem Reorder`.warehouse",
        "`tabItem Reorder`.warehouse_reorder_level",
      ],
      [],
      "item_code asc, `tabItem Reorder`.idx asc",
      (rows) => {
        for (const r of rows) {
          if (!vault) disabledFlags.set(normalizeSkuKey(r.item_code), Number(r.disabled) === 1);
          const item = erp.get(r.item_code) ?? {
            name: r.item_name || r.item_code,
            brand: r.brand || "",
            priority: priorityField
              ? String(r[priorityField] ?? "").trim() || null
              : null,
            base: r.variant_of || "",
            version: r.modified,
            levels: new Map<string, number>(),
            invalid: new Set<string>(),
          };
          if (r.warehouse) {
            const qty = Number(r.warehouse_reorder_level);
            if (
              r.warehouse_reorder_level == null ||
              !Number.isFinite(qty) ||
              qty < 0 ||
              item.levels.has(r.warehouse)
            )
              item.invalid.add(r.warehouse);
            item.levels.set(r.warehouse, qty);
          }
          erp.set(r.item_code, item);
        }
      },
    ),
    scan<{ item_code: string; supplier: string | null }>(
      cfg,
      "Item",
      ["item_code", "`tabItem Supplier`.supplier"],
      [],
      "item_code asc, `tabItem Supplier`.idx asc",
      (rows) => {
        for (const r of rows)
          if (r.supplier) {
            const names = suppliers.get(r.item_code) ?? new Set<string>();
            names.add(r.supplier);
            suppliers.set(r.item_code, names);
          }
      },
    ),
  ]);
  const allowed = new Map(profiles.map((p) => [p.sku, p.shopAvailability]));
  const catalog = new Map(items.map((i) => [i.sku, i]));
  // Match the site's exact item first. A punctuation or case alias must identify one item and one catalog SKU.
  const alias = (sku: string) =>
    sku
      .trim()
      .replace(/-(\d+)$/, "_$1")
      .toUpperCase();
  const uniquelyIndexed = (keys: Iterable<string>) => {
    const ids = new Map<string, string | null>();
    for (const key of keys) {
      const k = alias(key);
      ids.set(k, ids.has(k) ? null : key);
    }
    return ids;
  };
  const catalogAliases = uniquelyIndexed(catalog.keys());
  const profileAliases = uniquelyIndexed(allowed.keys());
  const erpAliases = uniquelyIndexed(erp.keys());
  const products = Array.from(erp).flatMap(([sku, item]) => {
    const key = alias(sku);
    const unique = erpAliases.get(key) === sku;
    const metadata =
      catalog.get(sku) ??
      (unique ? catalog.get(catalogAliases.get(key) ?? "") : undefined);
    if (!vault && (!metadata || disabledFlags.get(normalizeSkuKey(sku)))) return [];
    const syncedPriority =
      instanceId === slots.erp1?.id
        ? metadata?.erp1ProductPriority
        : instanceId === slots.erp2?.id
          ? metadata?.erp2ProductPriority
          : null;
    const priorityValue = vault
      ? item.priority || syncedPriority
      : syncedPriority || item.priority;
    const status = stockHealthStatusOf(priorityValue || null);
    const priority: InputRow["priority"] =
      status === "Blank" ? "" : status === "Top Priority / WS" ? "Top" : status;
    const availability = allowed.has(sku)
      ? allowed.get(sku)
      : unique
        ? allowed.get(profileAliases.get(key) ?? "")
        : null;
    const eligibility: InputRow["allowed"] =
      availability === "allowed"
        ? "Yes"
        : availability === "not_allowed"
          ? "No"
          : "";
    return [{
      sku: vault ? sku : metadata!.sku,
      erpSku: sku,
      name: (!vault && metadata?.productTitle) || item.name,
      brand: item.brand || metadata?.brand || "",
      supplier: Array.from(suppliers.get(sku) ?? []).join(", "),
      base: item.base || baseSku(sku),
      priority,
      allowed: eligibility,
      version: item.version,
      levels: scope.flatMap((w, index) =>
        item.levels.has(w.warehouse)
          ? [
              {
                index,
                current: item.invalid.has(w.warehouse)
                  ? null
                  : item.levels.get(w.warehouse)!,
              },
            ]
          : [],
      ),
    }];
  });
  // OSF membership depends on both ERP slots, even for a one-site calculation.
  // Reuse the current site's Item scan and read the other slot's flags once per preview.
  let catalogItems = null;
  if (!vault && includeCatalog) {
    const flags = await Promise.all([slots.erp1, slots.erp2].map(async (slot) => {
      if (slot?.id === instanceId) return disabledFlags;
      const other = instances.find((i) => i.id === slot?.id);
      const result = new Map<string, boolean>();
      if (other) await scan<{ item_code: string; disabled: number }>(
        other.cfg, "Item", ["item_code", "disabled"], [], "item_code asc",
        (page) => page.forEach((i) => result.set(normalizeSkuKey(i.item_code), Number(i.disabled) === 1)),
      );
      return result;
    }));
    catalogItems = filterCatalogExcludingErpDisabled(items, flags[0], flags[1]).map((i) => ({
      sku: i.sku, name: i.productTitle, brand: i.brand ?? "", base: baseSku(i.sku),
    }));
  }
  return {
    instanceId,
    catalogItems,
    products,
    warehouses: scope.map((w) => ({
      id: w.warehouseId,
      valid:
        actualWarehouses.has(w.warehouse) &&
        (!w.company || actualWarehouses.get(w.warehouse) === w.company),
    })),
  };
}

export async function readMonth(
  companyId: string,
  instanceId: string,
  month: string,
  selectedWarehouseIds?: string[],
) {
  if (
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
    month >= monthKeyInColombo(new Date())
  )
    throw new RopSalesError("Choose a completed month.");
  const { warehouses, instances } = await warehouseScope(companyId);
  const selection = selectedWarehouseIds && new Set(selectedWarehouseIds);
  const scope = warehouses.filter((w) => w.instanceId === instanceId && (!selection || selection.has(w.warehouseId)));
  const instance = instances.find((i) => i.id === instanceId);
  if (!instance || !scope.length || (selection && selection.size !== scope.length))
    throw new RopSalesError("The selected warehouses no longer match the ERP mapping. Reload the warehouse list.");
  const locations = new Map(scope.map((w) => [w.warehouse, w.company]));
  const totals = new Map<string, MonthSales>();
  const [year, m] = month.split("-").map(Number);
  const through = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
  const fields = [
    "name",
    "posting_date",
    "company",
    "is_return",
    ...["item_code", "warehouse", "stock_qty", "idx"].map(
      (f) => "`tabSales Invoice Item`." + f,
    ),
  ];
  const filters: Filter[] = [
    ["docstatus", "=", 1],
    ["posting_date", "between", [month + "-01", through]],
    ["Sales Invoice Item", "warehouse", "in", [...locations.keys()]],
  ];
  if (scope.every((w) => w.company))
    filters.push([
      "company",
      "in",
      Array.from(new Set(scope.map((w) => w.company))),
    ]);
  await scan<SaleLine>(
    instance.cfg,
    "Sales Invoice",
    fields,
    filters,
    "name asc, `tabSales Invoice Item`.idx asc",
    (rows) => addSales(rows, totals, locations, month),
  );
  return [...totals.values()];
}
