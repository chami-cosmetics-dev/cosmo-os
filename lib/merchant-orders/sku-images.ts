import { prisma } from "@/lib/prisma";

function httpsImageUrl(value: string | null | undefined): string | null {
  const url = value?.trim() ?? "";
  return url.startsWith("https://") ? url : null;
}

function catalogScore(shopifyVariantId: string): number {
  if (shopifyVariantId.startsWith("erp-") || shopifyVariantId.startsWith("lineitem-")) return 0;
  return 1;
}

/**
 * ERP-imported order lines often point at synthetic ProductItems with no photo.
 * Same SKU usually exists on a Shopify-synced ProductItem with a CDN image.
 */
export async function loadSkuImageUrls(
  companyId: string,
  skus: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [...new Set(skus.map((sku) => sku?.trim() ?? "").filter(Boolean))];
  const images = new Map<string, string>();
  if (unique.length === 0) return images;

  const rows = await prisma.productItem.findMany({
    where: {
      companyId,
      sku: { in: unique },
      imageUrl: { startsWith: "https://" },
    },
    select: {
      sku: true,
      imageUrl: true,
      shopifyVariantId: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  const best = new Map<string, { imageUrl: string; score: number; updatedAt: number }>();
  for (const row of rows) {
    const sku = row.sku?.trim();
    const imageUrl = httpsImageUrl(row.imageUrl);
    if (!sku || !imageUrl) continue;
    const score = catalogScore(row.shopifyVariantId);
    const updatedAt = row.updatedAt.getTime();
    const current = best.get(sku);
    if (!current || score > current.score || (score === current.score && updatedAt > current.updatedAt)) {
      best.set(sku, { imageUrl, score, updatedAt });
    }
  }

  for (const [sku, value] of best) {
    images.set(sku, value.imageUrl);
  }
  return images;
}

export function applySkuImageFallback<T extends { sku: string | null; imageUrl: string | null }>(
  lines: T[],
  imagesBySku: Map<string, string>,
): T[] {
  return lines.map((line) => {
    if (httpsImageUrl(line.imageUrl)) return line;
    const sku = line.sku?.trim();
    if (!sku) return line;
    const fallback = imagesBySku.get(sku);
    if (!fallback) return line;
    return { ...line, imageUrl: fallback };
  });
}
