import { NextRequest, NextResponse } from "next/server";

import { buildOsfWorkbookBuffer, type OsfProfileData } from "@/lib/osf/build-workbook";
import { listOsfBuyers } from "@/lib/osf/buyer-config";
import { buildCatalogRows } from "@/lib/osf/catalog-rows";
import { resolveEffectiveOsfColumnKeys } from "@/lib/osf/column-visibility";
import { resolveOsfColumns } from "@/lib/osf/column-config";
import {
  fetchItemCountries,
  fetchLatestCostAndSupplier,
  OsfErpError,
} from "@/lib/osf/erp-cost-supplier";
import { mergeInstanceErpData, type InstanceErpData } from "@/lib/osf/erp-merge";
import { aggregateSalesBySkuByMonthInRange } from "@/lib/osf/assist-sales";
import {
  fetchLastPurchaseByItem,
  fetchMonthlyPurchasesInRange,
  mergeBestPurchaseMaps,
  mergeMonthlyPurchaseMaps,
  mergeSupplierMinMaps,
  rankedSuppliersFromMins,
} from "@/lib/osf/erp-purchases";
import {
  fetchWarehouseBins,
  fetchWarehouseLedgerQtyAfter,
  getAllOsfErpInstances,
  observedStockForColumns,
} from "@/lib/osf/erp-stock";
import { isOsfHistoricalAsOf, stockAsOfFromLaterMovements } from "@/lib/osf/historical-snapshot";
import {
  aggregateMonthlySalesBySku,
  isoDateMonthsBefore,
  osfBestPurchaseBounds,
  osfPurchaseGridBounds,
  osfSalesGridBounds,
} from "@/lib/osf/monthly-sales";
import { syncOgfPricesFromErp } from "@/lib/osf/sync-ogf-prices-from-erp";
import { isBelowReorderThreshold } from "@/lib/osf/threshold";
import { filterCatalogExcludingErpDisabled } from "@/lib/osf/erp-disabled";
import { fetchErpTaxAndDisabledBySkus } from "@/lib/osf/erp-tax-status";
import {
  applyTaxStatusToCatalog,
  filterCatalogByOsfVariant,
  type OsfVariant,
} from "@/lib/osf/vat-membership";
import { mapGetBySku } from "@/lib/osf/base-sku";
import { normalizeSkuKey, resolveErpSlots } from "@/lib/product-items/erp-priority-sync";
import {
  findCosmeticsLkRopColumn,
  selectVatRopColumns,
  selectVatStockColumns,
  totalRopForColumns,
  totalRopForVat,
} from "@/lib/osf/vat-rop-columns";
import { applyShopifyPricesToCatalog } from "@/lib/osf/shopify-catalog-prices";
import { loadShopifyCatalogPricesForCompany } from "@/lib/osf/shopify-catalog-prices-load";
import { ensureCosmeticsShopOsfColumns } from "@/lib/osf/shop-column-sync";
import { syncShopifySiteStatusFromStorefront } from "@/lib/osf/sync-shopify-site-status";
import { prisma } from "@/lib/prisma";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { getCurrentUserContext, hasPermission, requirePermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { osfGenerateBodySchema } from "@/lib/validation/osf";

function todayColombo(): string {
  return formatAppIsoDate(new Date());
}

/** Last-purchase scan lookback. Older receipts stay blank instead of paging all ERP history. */
const LAST_PURCHASE_LOOKBACK_MONTHS = 24;

/** Full catalog + April-to-date grids. Default 300s runs out of time and memory. */
export const maxDuration = 800;

function osfDownloadFilename(variant: OsfVariant, asOfDate: string, belowThresholdOnly: boolean): string {
  if (belowThresholdOnly) {
    if (variant === "vat") return `OSF-reorder-vat-items-${asOfDate}.xlsx`;
    if (variant === "non_vat") return `OSF-reorder-non-vat-${asOfDate}.xlsx`;
    return `OSF-reorder-${asOfDate}.xlsx`;
  }
  if (variant === "vat") return `OSF-vat-items-${asOfDate}.xlsx`;
  if (variant === "non_vat") return `OSF-non-vat-${asOfDate}.xlsx`;
  return `OSF-${asOfDate}.xlsx`;
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const parsed = osfGenerateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const belowThresholdOnly = parsed.data.belowThresholdOnly === true;
  const osfVariant = parsed.data.osfVariant ?? "main";

  if (belowThresholdOnly) {
    const context = await getCurrentUserContext();
    if (!context?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const canTools =
      hasPermission(context, "purchasing.tools.read") ||
      hasPermission(context, "purchasing.tools.manage");
    if (!canTools) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  } else {
    const auth = await requirePermission("purchasing.osf.read");
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
  }

  if (isVaultOsDeployment()) {
    return NextResponse.json(
      {
        error: "Cosmo OSF is not available on Vault OS",
        code: "COSMO_OSF_NOT_ON_VAULT",
      },
      { status: 409 },
    );
  }

  const context = await getCurrentUserContext();
  const companyId = context?.user?.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  const today = todayColombo();
  const asOfDate = parsed.data.asOfDate ?? today;
  const historicalAsOf = isOsfHistoricalAsOf(asOfDate, today);
  const {
    salesMonth,
    includeInactive,
    vendorIds,
    itemStatusCategories,
    skuPrefix,
    maxStockPctOfRop,
  } = parsed.data;

  if (historicalAsOf && (belowThresholdOnly || maxStockPctOfRop != null)) {
    return NextResponse.json(
      {
        error:
          "ROP history is not stored, so a past as-of date cannot filter by stock % of ROP.",
        code: "HISTORICAL_ROP_UNAVAILABLE",
      },
      { status: 400 },
    );
  }

  const RECENT_PURCHASE_WINDOW_DAYS = 30;
  const recentSinceDate = new Date(
    Date.parse(`${asOfDate}T00:00:00Z`) - RECENT_PURCHASE_WINDOW_DAYS * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);

  const erpInstances = await getAllOsfErpInstances(companyId);
  if (erpInstances.length === 0) {
    return NextResponse.json(
      {
        error: "ERP credentials missing",
        code: "ERP_UNAVAILABLE",
        detail: "Configure an ERPNext instance for this company before generating OSF stock/cost.",
      },
      { status: 502 },
    );
  }

  // OGF price refresh writes profiles. Stock, sales, and catalog do not wait on it.
  // A past as-of date does not use OGF, so skip the write.
  const ogfSync = historicalAsOf ? null : syncOgfPricesFromErp(companyId);

  try {
    // Ensure Cosmetics shop warehouses from ERP1 exist as OSF columns before resolve.
    try {
      await ensureCosmeticsShopOsfColumns(companyId);
    } catch (err) {
      if (!(err instanceof OsfErpError)) throw err;
      // Shop sync failure should not block generate if columns already exist; surface only if no columns later.
      console.warn("[OSF] shop column sync failed:", err.message);
    }

    const salesGridBounds = osfSalesGridBounds(asOfDate);
    const purchaseGridBounds = osfPurchaseGridBounds(asOfDate);
    const bestPurchaseBounds = osfBestPurchaseBounds(asOfDate);

    if (!historicalAsOf) {
      try {
        const siteStatusSync = await syncShopifySiteStatusFromStorefront(companyId);
        if (siteStatusSync.updated > 0) {
          console.info("[OSF] shopify site status sync", siteStatusSync);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "site status sync failed";
        console.warn("[OSF] shopify site status sync failed:", message.slice(0, 300));
      }
    }

    const [
      catalogRaw,
      columns,
      ropRows,
      monthlySales,
      salesByMonthNested,
      buyers,
      allowedSuppliers,
      shopifyPrices,
    ] =
      await Promise.all([
        buildCatalogRows(companyId, {
          includeInactive,
          vendorIds,
          // Variant membership is authoritative for vat / non_vat.
          itemStatusCategories: osfVariant === "main" ? itemStatusCategories : undefined,
          skuPrefix,
        }),
        resolveOsfColumns(companyId),
        historicalAsOf
          ? Promise.resolve([])
          : prisma.productOsfRop.findMany({ where: { companyId } }),
        aggregateMonthlySalesBySku(companyId, salesMonth),
        aggregateSalesBySkuByMonthInRange(
          companyId,
          salesGridBounds.start,
          salesGridBounds.endExclusive,
        ),
        listOsfBuyers(companyId),
        prisma.supplier.findMany({
          where: { companyId },
          select: { name: true, code: true },
        }),
        historicalAsOf
          ? Promise.resolve({ prices: new Map(), warning: null })
          : loadShopifyCatalogPricesForCompany(companyId),
      ]);
    const profilesPromise = ogfSync
      ? ogfSync.then(() => prisma.productOsfProfile.findMany({ where: { companyId } }))
      : Promise.resolve([]);
    if (shopifyPrices.warning) {
      console.warn("[OSF] Shopify catalog prices:", shopifyPrices.warning);
    }
    const catalogPriced = applyShopifyPricesToCatalog(catalogRaw, shopifyPrices.prices);

    const salesByMonth = new Map<string, Record<string, number>>();
    for (const [sku, months] of salesByMonthNested) {
      salesByMonth.set(sku, Object.fromEntries(months));
    }

    const catalogSkus = catalogPriced.map((c) => c.sku);
    const slots = resolveErpSlots(erpInstances);
    const erp1Inst = slots.erp1
      ? (erpInstances.find((i) => i.id === slots.erp1!.id) ?? null)
      : null;
    const erp2Inst = slots.erp2
      ? (erpInstances.find((i) => i.id === slots.erp2!.id) ?? null)
      : null;
    const emptyTaxAndDisabled = () => ({
      taxBySku: new Map<string, string | null>(),
      disabledBySku: new Map<string, boolean>(),
    });
    const [erp1Flags, erp2Flags] = await Promise.all([
      erp1Inst
        ? fetchErpTaxAndDisabledBySkus(erp1Inst.cfg, catalogSkus)
        : Promise.resolve(emptyTaxAndDisabled()),
      erp2Inst
        ? fetchErpTaxAndDisabledBySkus(erp2Inst.cfg, catalogSkus)
        : Promise.resolve(emptyTaxAndDisabled()),
    ]);
    const catalogWithTax = applyTaxStatusToCatalog(
      catalogPriced,
      erp1Flags.taxBySku,
      erp2Flags.taxBySku,
      normalizeSkuKey,
    );
    const catalogEnabled = filterCatalogExcludingErpDisabled(
      catalogWithTax,
      erp1Flags.disabledBySku,
      erp2Flags.disabledBySku,
    );

    let catalog = filterCatalogByOsfVariant(catalogEnabled, osfVariant);
    let skus = catalog.map((c) => c.sku);

    const warehousesByInstance = new Map<string, Set<string>>();
    for (const col of columns) {
      if (!col.active || !col.includeInStock || !col.erpnextInstanceId) continue;
      const set = warehousesByInstance.get(col.erpnextInstanceId) ?? new Set<string>();
      for (const wh of col.warehouses) set.add(wh);
      warehousesByInstance.set(col.erpnextInstanceId, set);
    }

    const perInstanceResults = await Promise.all(
      erpInstances.map(async (inst) => {
        const whs = [...(warehousesByInstance.get(inst.id) ?? [])];
        const [currentBins, ledgerAfter, costs, purchases, monthlyPurchases] = await Promise.all([
          whs.length
            ? fetchWarehouseBins({ cfg: inst.cfg, warehouses: whs })
            : Promise.resolve(new Map<string, number>()),
          historicalAsOf && whs.length
            ? fetchWarehouseLedgerQtyAfter({
                cfg: inst.cfg,
                warehouses: whs,
                afterDate: asOfDate,
              })
            : Promise.resolve(new Map<string, number>()),
          historicalAsOf
            ? Promise.resolve(new Map())
            : fetchLatestCostAndSupplier({ cfg: inst.cfg, itemCodes: skus }),
          fetchLastPurchaseByItem({
            cfg: inst.cfg,
            itemCodes: skus,
            recentSinceDate,
            postingDateFrom: isoDateMonthsBefore(asOfDate, LAST_PURCHASE_LOOKBACK_MONTHS),
            postingDateTo: historicalAsOf ? asOfDate : undefined,
            allowedSuppliers,
          }),
          fetchMonthlyPurchasesInRange({
            cfg: inst.cfg,
            bounds: purchaseGridBounds,
            itemCodes: skus,
            allowedSuppliers,
            source: "invoice",
            bestWindow: bestPurchaseBounds,
          }),
        ]);
        const bins = historicalAsOf
          ? stockAsOfFromLaterMovements(currentBins, ledgerAfter)
          : currentBins;
        return { instanceId: inst.id, bins, costs, purchases, monthlyPurchases };
      }),
    );

    const binMap = new Map<string, number>();
    for (const { bins } of perInstanceResults) {
      for (const [key, qty] of bins) binMap.set(key, qty);
    }

    const profiles = await profilesPromise;
    const profileMap = new Map<string, OsfProfileData>();
    for (const p of profiles) {
      profileMap.set(p.sku, {
        shopAvailability: p.shopAvailability,
        ogfPrice: p.ogfPrice != null ? Number(p.ogfPrice) : null,
        targetPurchaseRate:
          p.targetPurchaseRate != null ? Number(p.targetPurchaseRate) : null,
        reorderThresholdPercent: p.reorderThresholdPercent,
        rops: {},
      });
    }
    for (const r of ropRows) {
      const entry = profileMap.get(r.sku) ?? {
        shopAvailability: null,
        ogfPrice: null,
        targetPurchaseRate: null,
        reorderThresholdPercent: null,
        rops: {},
      };
      entry.rops[r.columnKey] = r.ropQty;
      profileMap.set(r.sku, entry);
    }

    if (belowThresholdOnly || maxStockPctOfRop != null) {
      const stockCols =
        osfVariant === "vat"
          ? selectVatStockColumns(columns)
          : columns.filter((c) => c.active && c.includeInStock);
      const mainRopCols = columns.filter((c) => c.active && c.includeInRop);
      const vatRopCols = selectVatRopColumns(columns);
      const cosmeticsLkKey = findCosmeticsLkRopColumn(vatRopCols)?.key ?? null;
      const binsByInstance = new Map(perInstanceResults.map(({ instanceId, bins }) => [instanceId, bins]));
      catalog = catalog.filter((row) => {
        const totalStock = observedStockForColumns(stockCols, binsByInstance, row.sku);
        const profile = mapGetBySku(profileMap, row.sku);
        const totalRop =
          osfVariant === "vat"
            ? totalRopForVat(profile?.rops, cosmeticsLkKey)
            : totalRopForColumns(profile?.rops, mainRopCols);
        const belowSkuThreshold = isBelowReorderThreshold(
          totalStock,
          totalRop,
          profile?.reorderThresholdPercent ?? null,
        );
        const belowMaxPct =
          maxStockPctOfRop == null ||
          isBelowReorderThreshold(totalStock, totalRop, maxStockPctOfRop);
        if (belowThresholdOnly && maxStockPctOfRop != null) {
          return belowSkuThreshold && belowMaxPct;
        }
        if (belowThresholdOnly) return belowSkuThreshold;
        return belowMaxPct;
      });
      skus = catalog.map((c) => c.sku);
    }

    const perInstanceErp: InstanceErpData[] = perInstanceResults.map((r) => ({
      costs: r.costs,
      purchases: r.purchases,
    }));
    const { costMap, purchaseMap } = mergeInstanceErpData(skus, perInstanceErp);
    const purchasesByMonth = mergeMonthlyPurchaseMaps(
      perInstanceResults.map((r) => r.monthlyPurchases.monthly),
    );
    const bestPurchaseBySku = mergeBestPurchaseMaps(
      perInstanceResults.map((r) => r.monthlyPurchases.best),
    );
    const rankedSuppliersBySku = rankedSuppliersFromMins(
      mergeSupplierMinMaps(perInstanceResults.map((r) => r.monthlyPurchases.supplierMins)),
    );

    const countryInstances = [erp1Inst, erp2Inst, ...erpInstances].filter(
      (inst, idx, all): inst is NonNullable<typeof inst> => {
        if (!inst) return false;
        return all.findIndex((x) => x?.id === inst.id) === idx;
      },
    );
    const countryBySku = await fetchItemCountries({
      instances: countryInstances,
      itemCodes: skus,
    });
    catalog = catalog.map((row) => ({
      ...row,
      country:
        countryBySku.get(row.sku) ??
        countryBySku.get(normalizeSkuKey(row.sku)) ??
        row.country,
    }));

    const effectiveColumnKeys = context?.user
      ? await resolveEffectiveOsfColumnKeys(context, companyId, osfVariant)
      : new Set<string>();

    const buffer = await buildOsfWorkbookBuffer({
      catalog,
      columns,
      profiles: profileMap,
      binMap,
      costMap,
      purchaseMap,
      monthlySales,
      salesMonth,
      asOfDate,
      historicalAsOf,
      salesByMonth,
      purchasesByMonth,
      bestPurchaseBySku,
      rankedSuppliersBySku,
      belowThresholdOnly,
      stockPctCutoff: maxStockPctOfRop ?? undefined,
      effectiveColumnKeys,
      osfVariant,
      buyers: buyers
        .filter((b) => b.active)
        .map((b) => ({ name: b.name, brands: b.brands })),
    });

    const filename = osfDownloadFilename(osfVariant, asOfDate, belowThresholdOnly);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-OSF-Row-Count": String(catalog.length),
        "X-OSF-Variant": osfVariant,
      },
    });
  } catch (err) {
    if (err instanceof OsfErpError) {
      return NextResponse.json(
        {
          error: "ERP unreachable",
          code: "ERP_UNAVAILABLE",
          detail: err.message,
        },
        { status: 502 },
      );
    }
    console.error("[OSF generate]", err);
    return NextResponse.json({ error: "Failed to generate OSF" }, { status: 500 });
  }
}
