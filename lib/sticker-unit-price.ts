import { CHAMI_LOCATION_REFERENCE } from "@/lib/sticker-lwk-erp-price-list";

export type StickerPriceChannel = "shop" | "online";

export type StickerPriceInputs = {
  /** Cosmo ERP "OGF Price List" rate for the OGF shop (USP / LWK). */
  lwkErpPrice?: string | number | null | undefined;
  /** Cosmo ERP "Standard Selling" rate for non-LWK stickers. */
  standardSellingErpPrice?: string | number | null | undefined;
  /** Cosmo ERP "GCC PRICE LIST" rate for Chami shop (location 005). */
  gccErpPrice?: string | number | null | undefined;
  /**
   * OS catalog / ProductItem.price (Shopify or last synced sell).
   * Non-LWK only: used when Standard Selling is missing or ≤ 0.
   */
  catalogPrice?: string | number | null | undefined;
  isLwk: boolean;
  /** Location 005. Shop uses GCC PRICE LIST; online uses Standard Selling. */
  isChami?: boolean;
  channel?: StickerPriceChannel;
};

function toMoney(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
}

/**
 * OGF shop price detection (kept as isLwkLocation for existing callers):
 * - LWK: locationReference "LWK", or location name contains "LWK"
 * - USP: locationReference "USP" or "013", or location name contains "USP"
 *   (OGF shop moved from LWK to USP Trading Lanka)
 */
export function isLwkLocation(
  locationReference: string | null | undefined,
  locationName?: string | null | undefined
): boolean {
  const ref = (locationReference ?? "").trim().toUpperCase();
  if (ref === "LWK" || ref === "USP" || ref === "013") return true;
  const name = (locationName ?? "").trim().toUpperCase();
  return name.includes("LWK") || name.includes("USP");
}

/** Chami shop/online: location reference 005, or a location name that contains Chami. */
export function isChamiLocation(
  locationReference: string | null | undefined,
  locationName?: string | null | undefined
): boolean {
  const ref = (locationReference ?? "").trim();
  if (ref === CHAMI_LOCATION_REFERENCE) return true;
  const name = (locationName ?? "").trim().toUpperCase();
  return name.includes("CHAMI");
}

/** Case-insensitive lookup into sku → price map. */
export function lookupErpPriceBySku(
  priceBySku: Record<string, string>,
  sku: string | null | undefined
): string | undefined {
  const key = (sku ?? "").trim();
  if (!key) return undefined;
  if (priceBySku[key] != null) return priceBySku[key];
  const upper = key.toUpperCase();
  if (priceBySku[upper] != null) return priceBySku[upper];
  const hit = Object.entries(priceBySku).find(([k]) => k.toUpperCase() === upper);
  return hit?.[1];
}

/** @deprecated Use lookupErpPriceBySku */
export const lookupLwkErpPrice = lookupErpPriceBySku;

/**
 * Prefer primary ERP rates; fill SKUs still missing (or ≤ 0) from fallback map.
 * Case-insensitive SKU match via lookupErpPriceBySku.
 */
export function mergeErpPriceMapsPreferPrimary(
  primary: Record<string, string>,
  fallback: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = { ...primary };
  for (const [rawSku, price] of Object.entries(fallback)) {
    const sku = rawSku.trim();
    if (!sku || !toMoney(price)) continue;
    if (lookupErpPriceBySku(out, sku)) continue;
    out[sku] = toMoney(price)!;
  }
  return out;
}

/**
 * Resolve sticker unit price:
 * - OGF shop (USP / LWK) → Cosmo ERP OGF Price List only (no Cosmo/Shopify fallback)
 * - Chami location 005 + shop → GCC PRICE LIST only
 * - Chami location 005 + online, and every other location → Standard Selling, else catalog
 */
export function resolveStickerUnitPrice(input: StickerPriceInputs): string {
  if (input.isLwk) {
    return toMoney(input.lwkErpPrice) ?? "";
  }
  if (input.isChami && input.channel === "shop") {
    return toMoney(input.gccErpPrice) ?? "";
  }
  return (
    toMoney(input.standardSellingErpPrice) ??
    toMoney(input.catalogPrice) ??
    ""
  );
}
