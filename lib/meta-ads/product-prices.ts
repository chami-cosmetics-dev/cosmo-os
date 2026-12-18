import type { MetaRow } from "./model";

export type CatalogPrice = { shopifyProductId: string; shopifyVariantId: string; productTitle: string; variantTitle: string | null; sku: string | null; handle: string | null; price: number };
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const id = (s: string) => s.split("/").at(-1);
export function productLinks(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) =>
    ["link", "website_url", "object_url", "link_url"].includes(key) && typeof v === "string" ? [v]
      : ["text", "message"].includes(key) && typeof v === "string" ? (v.match(/https?:\/\/[^\s<>"']+/g) ?? []).map(url => url.replace(/[.,;!)\]]+$/, ""))
      : productLinks(v));
}
export function matchCatalogPrice(ad: MetaRow, products: CatalogPrice[], hosts: string[]) {
  const references: CatalogPrice[][] = [];
  for (const link of productLinks(ad.creative)) {
    let url: URL;
    try { url = new URL(link); } catch { continue; }
    if (!hosts.includes(url.hostname.toLowerCase().replace(/^www\./, ""))) continue;
    const handle = url.pathname.match(/\/products\/([^/]+)/)?.[1];
    if (!handle) continue;
    let decoded: string;
    try { decoded = decodeURIComponent(handle); } catch { continue; }
    const variant = url.searchParams.get("variant");
    references.push(products.filter(p => p.handle === decoded && (!variant || id(p.shopifyVariantId) === variant)));
  }
  let candidates: CatalogPrice[];
  if (references.length) {
    // An unresolved carousel/product link must not be priced as a different card.
    if (references.some(r => !r.length)) return null;
    candidates = references.flat();
  } else {
    const name = String(ad.ad_name ?? "");
    const names = [name, name.split(/\s+[–—-]\s+/).at(-1) ?? ""].map(normalize).filter(Boolean);
    candidates = products.filter(p => p.sku && (` ${normalize(name)} `).includes(` ${normalize(p.sku)} `));
    if (!candidates.length) candidates = products.filter(p => names.includes(normalize(p.productTitle)) ||
      (p.variantTitle && p.variantTitle !== "Default Title" && names.includes(normalize(`${p.productTitle} ${p.variantTitle}`))));
  }
  // Repeated URLs/text versions must not give a product extra weight.
  const productIds = new Set(candidates.map(p => p.shopifyProductId));
  if (references.length && productIds.size > 1) {
    const included = [...productIds].map(productId => {
      const variants = candidates.filter(p => p.shopifyProductId === productId);
      const prices = new Set(variants.map(p => p.price));
      return prices.size === 1 ? variants[0] : null;
    });
    if (included.some(p => !p || !Number.isFinite(p.price) || p.price < 0)) return null;
    const matched = included as CatalogPrice[];
    const price = Math.round(matched.reduce((sum, p) => sum + p.price, 0) / matched.length * 100) / 100;
    return { price, note: `Average of ${matched.length} distinct linked products (including alternate ad text): ${matched.map(p => `${p.productTitle}: ${p.price.toFixed(2)}`).join("; ")}. Each product counts once. Current synced Shopify prices; estimated Total Sales = purchases × this average, not actual attributed revenue. You can edit this price.` };
  }
  const prices = new Set(candidates.map(p => p.price));
  if (productIds.size !== 1 || prices.size !== 1) return null;
  const price = candidates[0].price;
  if (!Number.isFinite(price) || price < 0) return null;
  return { price, note: `Current synced Shopify selling price: ${candidates[0].productTitle}${candidates.length === 1 && candidates[0].sku ? ` (${candidates[0].sku})` : ""}. Not a historical price or Meta-attributed revenue. You can edit this price.` };
}
