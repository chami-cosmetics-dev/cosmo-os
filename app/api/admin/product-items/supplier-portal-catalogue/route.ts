import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { normalizeShopifyStoreHandle } from "@/lib/shopify-admin";
import { cuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const version = "cosmo-company-catalogue.v1";
const batchSize = 50;
const shopifyId = /^[1-9][0-9]{0,29}$/;
const params = z.object({
  after: z.string().min(1).max(200).optional(),
  preferredLocation: cuidSchema.optional(),
});
const noStore = { "Cache-Control": "no-store" };

function safePhotoUrl(value: string | null) {
  if (!value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "cdn.shopify.com" &&
        !url.username && !url.password && !url.port && !url.hash) return url.href;
  } catch {}
  return null;
}

export async function GET(request: NextRequest) {
  const auth = await requirePermission("products.read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });
  const companyId = auth.context.user?.companyId;
  if (!companyId || !auth.context.roleNames.some((role) => role === "admin" || role === "super_admin")) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 403, headers: noStore });
  }
  const query = params.safeParse({
    after: request.nextUrl.searchParams.get("after") ?? undefined,
    preferredLocation: request.nextUrl.searchParams.get("preferredLocation") ?? undefined,
  });
  if (!query.success) return NextResponse.json({ error: "Invalid catalogue cursor or location." }, { status: 400, headers: noStore });
  const { after, preferredLocation } = query.data;

  const snapshot = await prisma.$transaction(async (tx) => {
    if (preferredLocation && !await tx.companyLocation.findFirst({
      where: { id: preferredLocation, companyId }, select: { id: true },
    })) return null;
    const observedAt = new Date().toISOString();
    const where = { companyId, status: "active", sku: { not: null, ...(after ? { gt: after } : {}) } };
    const keys = await tx.productItem.groupBy({
      by: ["sku"], where, orderBy: { sku: "asc" }, take: batchSize + 1,
    });
    const skus = keys.slice(0, batchSize).flatMap(({ sku }) => sku === null ? [] : [sku]);
    const [products, profiles] = await Promise.all([
      tx.productItem.findMany({
        where: { companyId, status: "active", sku: { in: skus } },
        orderBy: { id: "asc" },
        select: {
          id: true, sku: true, productTitle: true, price: true, compareAtPrice: true,
          inventoryQuantity: true,
          imageUrl: true, companyLocationId: true, shopifyLocationId: true, shopifyProductId: true, shopifyVariantId: true,
          companyLocation: { select: { companyId: true, shopifyLocationId: true, shopifyAdminStoreHandle: true } },
          vendor: { select: { companyId: true, name: true } },
        },
      }),
      tx.productOsfProfile.findMany({
        where: { companyId, sku: { in: skus } }, select: { sku: true, ogfPrice: true, gccPrice: true },
      }),
    ]);
    const bySku = new Map<string, typeof products>();
    for (const product of products) {
      const records = bySku.get(product.sku!) ?? [];
      records.push(product);
      bySku.set(product.sku!, records);
    }
    const profileBySku = new Map(profiles.map((profile) => [profile.sku, profile]));
    const skipped: { sku: string; reason: "AMBIGUOUS_SKU" | "MISSING_BRAND_OR_TITLE" }[] = [];
    const items = skus.flatMap((sku) => {
      const candidates = bySku.get(sku) ?? [];
      const preferred = candidates.filter((row) => row.companyLocationId === preferredLocation);
      const selection = preferred.length ? preferred : candidates;
      const product = selection[0];
      const identifiers = new Set(selection.map((row) => JSON.stringify([
        row.shopifyProductId, row.shopifyVariantId, row.vendor?.name.trim().toLowerCase(),
        row.price.toString(), row.compareAtPrice?.toString() ?? null,
      ])));
      if (!product || identifiers.size !== 1) {
        skipped.push({ sku, reason: "AMBIGUOUS_SKU" });
        return [];
      }
      const brand = product.vendor?.companyId === companyId ? product.vendor.name.trim() : "";
      const name = product.productTitle.trim();
      if (!sku || sku !== sku.trim() || sku.length > 200 || !brand || brand.length > 200 || !name || name.length > 200) {
        skipped.push({ sku, reason: "MISSING_BRAND_OR_TITLE" });
        return [];
      }
      const profile = profileBySku.get(sku);
      const current = product.price.isPositive() ? product.price : null;
      const compareAt = product.compareAtPrice?.isPositive() ? product.compareAtPrice : null;
      const discount = current && compareAt && current.lessThan(compareAt) ? current.toFixed(2) : null;
      const image = safePhotoUrl(product.imageUrl);
      const handle = product.companyLocation.shopifyAdminStoreHandle;
      const storeHostname = handle ? normalizeShopifyStoreHandle(handle) + ".myshopify.com" : null;
      const photo = image && storeHostname && /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(storeHostname) &&
        product.companyLocation.companyId === companyId &&
        product.companyLocation.shopifyLocationId === product.shopifyLocationId &&
        shopifyId.test(product.shopifyProductId) && shopifyId.test(product.shopifyVariantId)
        ? {
            locationId: product.companyLocationId, storeHostname,
            shopifyProductId: product.shopifyProductId, shopifyVariantId: product.shopifyVariantId, imageUrl: image,
          }
        : undefined;
      const onHand = Number.isFinite(product.inventoryQuantity) && product.inventoryQuantity >= 0
        ? String(product.inventoryQuantity)
        : null;
      return [{
        cosmoProductItemId: product.id, sku, name, brand,
        prices: {
          standard: current?.toFixed(2) ?? null,
          ogf: profile?.ogfPrice?.toFixed(2) ?? null, gcc: profile?.gccPrice?.toFixed(2) ?? null,
          discount, compareAt: compareAt?.toFixed(2) ?? null,
        },
        ...(onHand !== null ? { stock: { onHand, observedAt } } : {}),
        ...(photo ? { photo } : {}),
      }];
    });
    return {
      payload: { contractVersion: version, cosmoCompanyId: companyId, observedAt, items },
      next: keys.length > batchSize ? skus.at(-1) ?? null : null,
      skipped,
    };
  }, { isolationLevel: "RepeatableRead" });

  return snapshot
    ? NextResponse.json(snapshot, { headers: noStore })
    : NextResponse.json({ error: "Location not found." }, { status: 404, headers: noStore });
}
