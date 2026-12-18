import "server-only";
import { prisma } from "@/lib/prisma";
import { MetaClient } from "./client";
import { numeric, type ReportData } from "./model";
import { matchCatalogPrice, productLinks } from "./product-prices";
import { resolveProductRedirect } from "./product-redirect";

export async function populateCatalogPrices(data: ReportData, client: MetaClient, companyId?: string | null, signal?: AbortSignal) {
  const ads = data.levels.ad.filter(row => data.categories.get(String(row.campaign_id)) === "Website Purchases" && numeric(row.spend) !== 0);
  if (!ads.length) return;
  if (!companyId) { data.warnings.push("Product prices could not be filled: your company context is unavailable."); return; }
  if (data.account.currency !== "LKR") { data.warnings.push("Shopify LKR prices were not inserted into this non-LKR report; enter prices in the report currency."); return; }
  const locations = await prisma.companyLocation.findMany({ where: { companyId, name: { equals: "Cosmetics.lk", mode: "insensitive" } }, select: { id: true, shopifyShopName: true }, take: 2 });
  if (locations.length !== 1) { data.warnings.push("Product prices could not be filled: expected one Cosmetics.lk Shopify location in your company."); return; }
  const location = locations[0];
  const products = (await prisma.productItem.findMany({ where: { companyId, companyLocationId: location.id }, select: {
    shopifyProductId: true, shopifyVariantId: true, productTitle: true, variantTitle: true, sku: true, handle: true, price: true,
  } })).map(p => ({ ...p, price: Number(p.price) }));
  const hosts = ["cosmetics.lk"];
  if (location.shopifyShopName) {
    const host = location.shopifyShopName.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
    hosts.push(host.includes(".") ? host : `${host}.myshopify.com`);
  }
  const creatives = await client.metadata(ads.map(ad => String(ad.ad_id)), "id,creative{object_url,link_url,object_story_spec,asset_feed_spec}");
  const redirects = new Map<string, string>();
  for (const ad of ads) {
    const creative = creatives.get(String(ad.ad_id))?.creative;
    let match = matchCatalogPrice({ ...ad, creative }, products, hosts);
    if (!match) {
      const links = [...new Set(productLinks(creative))];
      for (const link of links) if (!redirects.has(link)) redirects.set(link, await resolveProductRedirect(link, signal));
      match = matchCatalogPrice({ ...ad, creative: { links: links.map(link => ({ link: redirects.get(link) })) } }, products, hosts);
    }
    if (match) { ad.catalogPrice = match.price; ad.catalogPriceNote = match.note; }
    else data.warnings.push(`Price needs manual entry: ${String(ad.ad_name)} (${ad.ad_id}). A complete set of linked Shopify product prices could not be resolved.`);
  }
}
