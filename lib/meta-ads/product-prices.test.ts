import { expect, it, vi } from "vitest";
import { matchCatalogPrice, type CatalogPrice } from "./product-prices";
import { resolveProductRedirect } from "./product-redirect";
const product: CatalogPrice = { shopifyProductId: "1", shopifyVariantId: "10", productTitle: "Cerave Eye Repair Cream", variantTitle: "14ml", sku: "CER32_1", handle: "cerave-eye-repair", price: 4200 };
const ad = (url: string) => ({ creative: { object_story_spec: { link_data: { link: url } } } });
it("uses the exact Shopify variant and selling price, not a cheaper other variant", () => {
  const products = [product, { ...product, shopifyVariantId: "11", price: 3000 }];
  expect(matchCatalogPrice(ad("https://cosmetics.lk/products/cerave-eye-repair?variant=10&utm_source=facebook"), products, ["cosmetics.lk"])?.price).toBe(4200);
  expect(matchCatalogPrice(ad("https://cosmetics.lk/products/cerave-eye-repair"), products, ["cosmetics.lk"])).toBeNull();
});
it("matches exact SKU or exact product title but does not guess abbreviated names", () => {
  expect(matchCatalogPrice({ ad_name: "Web Sales Dec 26 - CER32_1" }, [product], [])?.price).toBe(4200);
  expect(matchCatalogPrice({ ad_name: "Web Sales Dec 26 – Cerave Eye Repair Cream" }, [product], [])?.price).toBe(4200);
  expect(matchCatalogPrice({ ad_name: "Web Sales - Cerave Eye" }, [product], [])).toBeNull();
});
it("averages multi-product carousels but does not guess unresolved variants", () => {
  const other = { ...product, shopifyProductId: "2", handle: "other", shopifyVariantId: "20", price: 3000 };
  expect(matchCatalogPrice({ creative: { asset_feed_spec: { link_urls: [{ website_url: "https://cosmetics.lk/products/cerave-eye-repair" }, { website_url: "https://cosmetics.lk/products/other" }] } } }, [product, other], ["cosmetics.lk"])?.price).toBe(3600);
  expect(matchCatalogPrice({ ...ad("https://cosmetics.lk/products/cerave-eye-repair?variant=99"), ad_name: product.productTitle }, [product], ["cosmetics.lk"])).toBeNull();
  expect(matchCatalogPrice(ad("https://another-store.com/products/cerave-eye-repair"), [product], ["cosmetics.lk"])).toBeNull();
});
it("extracts product links from alternate ad text and averages each product only once", () => {
  const other = { ...product, shopifyProductId: "2", handle: "other", shopifyVariantId: "20", price: 3000 };
  const creative = { object_url: "https://cosmetics.lk/collections/skin-care", asset_feed_spec: { bodies: [
    { text: "Shop https://cosmetics.lk/products/cerave-eye-repair and https://cosmetics.lk/products/other" },
    { text: "Shop https://cosmetics.lk/products/other?utm_source=fb" },
  ] } };
  expect(matchCatalogPrice({ creative }, [product, other], ["cosmetics.lk"])).toMatchObject({ price: 3600, note: expect.stringContaining("Average of 2 distinct linked products") });
  expect(matchCatalogPrice({ creative }, [product], ["cosmetics.lk"])).toBeNull();
});
it("resolves retired product handles without following redirects to other hosts", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "/products/current" } })).mockResolvedValueOnce(new Response(null, { status: 200 }));
  expect(await resolveProductRedirect("https://cosmetics.lk/products/old?variant=10&utm_source=facebook", undefined, fetcher)).toBe("https://cosmetics.lk/products/current?variant=10");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "HEAD", redirect: "manual" });
  const blocked = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://other.example/products/current" } }));
  expect(await resolveProductRedirect("https://cosmetics.lk/products/old", undefined, blocked)).toBe("https://cosmetics.lk/products/old");
  expect(blocked).toHaveBeenCalledTimes(1);
  await resolveProductRedirect("http://localhost/products/old", undefined, blocked);
  expect(blocked).toHaveBeenCalledTimes(1);
});
