import type { Prisma } from "@prisma/client";

import {
  pushOsfRowsToSupplierPortalInChunks,
  SupplierPortalPushError,
} from "@/lib/osf/supplier-orders-portal-push";
import { isDiscontinuedForOsf } from "@/lib/osf/discontinued";
import {
  fetchErpDisabledBySkus,
  isErpDisabledForOsf,
  lookupErpDisabled,
} from "@/lib/osf/erp-disabled";
import { getAllOsfErpInstances } from "@/lib/osf/erp-stock";
import { computeSupplierOrderSnapshot } from "@/lib/osf/supplier-orders-reorder";
import { isBelowReorderThreshold } from "@/lib/osf/threshold";
import { isVatErpPriority, type OsfVariant } from "@/lib/osf/vat-membership";
import { resolveErpSlots } from "@/lib/product-items/erp-priority-sync";
import { prisma } from "@/lib/prisma";

/** Keep in sync with Supplier Portal COSMO_OSF_MAX_ITEMS. */
const PORTAL_MAX_ITEMS = 5000;

function matchesVariant(
  variant: OsfVariant,
  erp1: string | null,
  erp2: string | null,
): boolean {
  if (variant === "main") return true;
  const isVat = isVatErpPriority(erp1) || isVatErpPriority(erp2);
  return variant === "vat" ? isVat : !isVat;
}

/**
 * Compute the filtered OSF set from live ERP stock and push it to Supplier Portal.
 * Used by the Cosmo "Send to Supplier Portal" button and the Portal's "Sync board".
 */
export async function sendOsfToSupplierPortal(args: {
  companyId: string;
  actorUserId: string;
  actorEmail?: string | null;
  osfVariant?: OsfVariant;
  skuPrefix?: string;
  vendorId?: string;
  priority?: string;
  maxStockPctOfRop?: number;
}) {
  const { companyId, osfVariant = "main", skuPrefix, vendorId, priority, maxStockPctOfRop } = args;

  const prefix = skuPrefix?.trim();
  const where: Prisma.ProductItemWhereInput = {
    companyId,
    sku: prefix
      ? { not: null, startsWith: prefix, mode: "insensitive" }
      : { not: null },
    status: { not: "archived" },
  };
  if (vendorId) where.vendorId = vendorId;
  const priorityTrim = priority?.trim();
  if (priorityTrim && osfVariant === "main") {
    where.OR = [
      { erp1ProductPriority: priorityTrim },
      { erp2ProductPriority: priorityTrim },
    ];
  }

  const products = await prisma.productItem.findMany({
    where,
    orderBy: [{ sku: "asc" }],
    select: {
      sku: true,
      productTitle: true,
      erp1ProductPriority: true,
      erp2ProductPriority: true,
      itemStatusCategory: true,
    },
  });
  const filtered = products.filter(
    (row) =>
      matchesVariant(osfVariant, row.erp1ProductPriority, row.erp2ProductPriority) &&
      !isDiscontinuedForOsf({
        erp1ProductPriority: row.erp1ProductPriority,
        erp2ProductPriority: row.erp2ProductPriority,
        itemStatusCategory: row.itemStatusCategory,
      }),
  );
  const candidateSkus = filtered.map((row) => row.sku!).filter(Boolean);

  const emptyDisabled = () => new Map<string, boolean>();
  let erp1DisabledBySku = emptyDisabled();
  let erp2DisabledBySku = emptyDisabled();
  try {
    const erpInstances = await getAllOsfErpInstances(companyId);
    const slots = resolveErpSlots(erpInstances);
    const erp1Inst = slots.erp1
      ? (erpInstances.find((i) => i.id === slots.erp1!.id) ?? null)
      : null;
    const erp2Inst = slots.erp2
      ? (erpInstances.find((i) => i.id === slots.erp2!.id) ?? null)
      : null;
    const [erp1Map, erp2Map] = await Promise.all([
      erp1Inst
        ? fetchErpDisabledBySkus(erp1Inst.cfg, candidateSkus)
        : Promise.resolve(emptyDisabled()),
      erp2Inst
        ? fetchErpDisabledBySkus(erp2Inst.cfg, candidateSkus)
        : Promise.resolve(emptyDisabled()),
    ]);
    erp1DisabledBySku = erp1Map;
    erp2DisabledBySku = erp2Map;
  } catch (err) {
    console.warn(
      "[osf generate/send-to-portal] ERP disabled lookup failed:",
      err instanceof Error ? err.message : err,
    );
  }

  const skus = candidateSkus.filter(
    (sku) =>
      !isErpDisabledForOsf({
        erp1Disabled: lookupErpDisabled(erp1DisabledBySku, sku),
        erp2Disabled: lookupErpDisabled(erp2DisabledBySku, sku),
      }),
  );
  if (skus.length === 0) {
    throw new SupplierPortalPushError("No products match these filters.", 400);
  }

  let snapshot;
  try {
    snapshot = await computeSupplierOrderSnapshot(companyId, skus, true);
  } catch (err) {
    console.error("[osf generate/send-to-portal] snapshot", err);
    throw new SupplierPortalPushError(
      "Could not load Cosmo ROP and ERP stock to compute reorder qty. ROP is not taken from ERP — set it in Maintain products / ROP import.",
      502,
    );
  }

  const rowsBySku = new Map<
    string,
    { sku: string; description: string; reorderQty: number; allocations: [] }
  >();
  for (const product of filtered) {
    const sku = product.sku?.trim();
    if (!sku || rowsBySku.has(sku)) continue;
    const qty = Math.trunc(Number(snapshot.totalOrderQty.get(sku) ?? 0));
    const coverage = snapshot.snapshots.get(sku);
    // Optional Cosmo-side stock% filter only; zero order qty is still sent for Portal filtering.
    if (maxStockPctOfRop != null) {
      const stock = coverage?.totalStock != null ? Number(coverage.totalStock) : null;
      const rop = coverage?.totalRop != null ? Number(coverage.totalRop) : null;
      if (!isBelowReorderThreshold(stock, rop, maxStockPctOfRop)) continue;
    }
    rowsBySku.set(sku, {
      sku,
      description: (product.productTitle ?? sku).slice(0, 2000),
      reorderQty: Number.isFinite(qty) ? Math.max(0, qty) : 0,
      allocations: [],
    });
  }
  const rows = [...rowsBySku.values()];

  if (rows.length === 0) {
    throw new SupplierPortalPushError(
      maxStockPctOfRop != null
        ? `No SKUs with stock below ${maxStockPctOfRop}% of ROP for these filters.`
        : "No products match these filters.",
      400,
    );
  }

  if (rows.length > PORTAL_MAX_ITEMS) {
    throw new SupplierPortalPushError(
      `Too many OSF lines (${rows.length}). Portal accepts at most ${PORTAL_MAX_ITEMS}. Narrow brand, priority, SKU prefix, or stock % filter.`,
      400,
      { count: rows.length, max: PORTAL_MAX_ITEMS },
    );
  }

  return pushOsfRowsToSupplierPortalInChunks({
    companyId,
    actorUserId: args.actorUserId,
    actorEmail: args.actorEmail,
    rows,
    brandFilterVendorId: vendorId,
    priorityFilter: priorityTrim || undefined,
  });
}
