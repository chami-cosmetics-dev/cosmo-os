import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { listTrustShopReviewDates, shopifyProductId } from "@/lib/trustshop";
import { summaryDateRange, type ReviewSummaryRange } from "@/lib/merchant-review-summary";

export async function reviewCountCatalog(companyId: string, locationId: string) {
  const [products, saved] = await Promise.all([
    // No status filter: archived and draft products can still have reviews.
    prisma.productItem.findMany({ where: { companyId, companyLocationId: locationId }, select: { shopifyProductId: true }, distinct: ["shopifyProductId"] }),
    prisma.$queryRaw<Array<{ productId: string }>>`SELECT DISTINCT "productId" FROM "TrustShopReviewClaim" WHERE "companyId" = ${companyId} AND "storeLocationId" = ${locationId}`,
  ]);
  const productIds = [...new Set([...products.map((p) => p.shopifyProductId), ...saved.map((p) => p.productId)]
    .map(shopifyProductId).filter((id): id is number => id !== null))].sort((a, b) => a - b);
  if (!productIds.length) throw new Error("No synced Shopify products were found for this store. Sync the product catalog before counting reviews.");
  return { productIds, storeLocationId: locationId };
}

export async function isReviewCountProduct(companyId: string, locationId: string, productId: number) {
  const ids = [String(productId), `gid://shopify/Product/${productId}`];
  const product = await prisma.productItem.findFirst({ where: { companyId, companyLocationId: locationId, shopifyProductId: { in: ids } }, select: { id: true } });
  if (product) return true;
  const saved = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TrustShopReviewClaim"
    WHERE "companyId" = ${companyId} AND "storeLocationId" = ${locationId} AND "productId" IN (${ids[0]}, ${ids[1]}) LIMIT 1`;
  return saved.length > 0;
}

export async function reviewCountPage(token: string, productId: number, page: number, range: ReviewSummaryRange) {
  const { start, end } = summaryDateRange(range.from, range.to);
  const reviews = await listTrustShopReviewDates(token, productId, page);
  return {
    reviewIds: reviews.filter((r) => { const date = new Date(r.createdAt); return date >= start && date < end; }).map((r) => r.id),
    hasMore: reviews.length > 0,
    // Detect a provider that repeats a page without exposing out-of-period review IDs.
    fingerprint: createHash("sha256").update(JSON.stringify(reviews.map((r) => r.id).sort())).digest("hex"),
  };
}
