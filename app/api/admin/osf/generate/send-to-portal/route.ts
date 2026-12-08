import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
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
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { cuidSchema, trimmedString } from "@/lib/validation";

export const dynamic = "force-dynamic";
/** Snapshot + multi-chunk Portal posts (up to ~3k lines) need generate-class headroom. */
export const maxDuration = 800;

/** Keep in sync with Supplier Portal COSMO_OSF_MAX_ITEMS. */
const PORTAL_MAX_ITEMS = 5000;

const bodySchema = z.object({
  osfVariant: z.enum(["main", "vat", "non_vat"]).optional().default("main"),
  skuPrefix: trimmedString(0, 40).optional(),
  vendorId: cuidSchema.optional(),
  /** ERP Product Priority name (same as Generate workbook dropdown). */
  priority: trimmedString(0, 80).optional(),
  maxStockPctOfRop: z.number().finite().min(1).max(100).optional(),
});

function canSend(context: NonNullable<Awaited<ReturnType<typeof getCurrentUserContext>>>) {
  return (
    hasPermission(context, "purchasing.osf.read") ||
    hasPermission(context, "purchasing.osf.manage") ||
    hasPermission(context, "purchasing.tools.read") ||
    hasPermission(context, "purchasing.tools.manage")
  );
}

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
 * Push the full filtered OSF working set to Supplier Portal (cosmo-osf-push.v1),
 * including zero TOTAL ORDER QTY lines — Portal filters and acts.
 * Discontinued SKUs (ERP Product Priority Discontinue / DISCONTINUE status) are omitted.
 * ERP Item.disabled on every ERP that has the Item are omitted.
 * Does not require supplier allocations — fills Portal OSF board / Draft import.
 * One-shot: does not schedule future automatic sync.
 */
export async function POST(request: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canSend(context)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!context.user.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }
  if (isVaultOsDeployment()) {
    return NextResponse.json(
      { error: "Cosmo OSF send is not available on Vault OS", code: "COSMO_OSF_NOT_ON_VAULT" },
      { status: 409 },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const companyId = context.user.companyId;
  const { osfVariant, skuPrefix, vendorId, priority, maxStockPctOfRop } = parsed.data;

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
    return NextResponse.json(
      { error: "No products match these filters." },
      { status: 400 },
    );
  }

  let snapshot;
  try {
    snapshot = await computeSupplierOrderSnapshot(companyId, skus, true);
  } catch (err) {
    console.error("[osf generate/send-to-portal] snapshot", err);
    return NextResponse.json(
      {
        error:
          "Could not load Cosmo ROP and ERP stock to compute reorder qty. ROP is not taken from ERP — set it in Maintain products / ROP import.",
      },
      { status: 502 },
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
    return NextResponse.json(
      {
        error:
          maxStockPctOfRop != null
            ? `No SKUs with stock below ${maxStockPctOfRop}% of ROP for these filters.`
            : "No products match these filters.",
      },
      { status: 400 },
    );
  }

  if (rows.length > PORTAL_MAX_ITEMS) {
    return NextResponse.json(
      {
        error: `Too many OSF lines (${rows.length}). Portal accepts at most ${PORTAL_MAX_ITEMS}. Narrow brand, priority, SKU prefix, or stock % filter.`,
        count: rows.length,
        max: PORTAL_MAX_ITEMS,
      },
      { status: 400 },
    );
  }

  try {
    const result = await pushOsfRowsToSupplierPortalInChunks({
      companyId,
      actorUserId: context.user.id,
      actorEmail: context.user.email,
      rows,
      brandFilterVendorId: vendorId,
      priorityFilter: priorityTrim || undefined,
    });
    return NextResponse.json(
      {
        ...result,
        note:
          result.chunkCount > 1
            ? `One-time push in ${result.chunkCount} chunks (Vercel body limit). Future OSF changes are not auto-sent until always-on sync is enabled.`
            : "One-time push. Future OSF changes are not auto-sent until always-on sync is enabled.",
      },
      { status: result.replay ? 200 : 201 },
    );
  } catch (err) {
    if (err instanceof SupplierPortalPushError) {
      return NextResponse.json(
        {
          error: err.message,
          detail: typeof err.details === "string" ? err.details : undefined,
          details: err.details,
        },
        { status: err.status },
      );
    }
    console.error("[osf generate/send-to-portal]", err);
    return NextResponse.json({ error: "Supplier Portal transfer failed" }, { status: 500 });
  }
}
