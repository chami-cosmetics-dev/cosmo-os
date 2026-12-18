import "server-only";
import { isIP } from "node:net";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { trustShopBrand } from "@/lib/trustshop-brand";

const endpoint = "https://integrations.trustshop.io/storefront/product/reviews";
export type TrustShopReview = { id: string; name: string; content: string; title: string; star: number; createdAt: string; page: number;
  email: string | null; emailHash: string | null; displayName: string | null; providerStatus: string | null; buyerVerified: boolean | null };
const providerId = z.union([z.number().int().positive().safe(), z.string().regex(/^\d+$/)]).transform(String);
const providerMetadata = z.object({ id: providerId, created_at: z.string().nullish(), status: z.string().nullish(), buyer_verification: z.boolean().nullish() });
const providerReview = providerMetadata.extend({
  title: z.string().nullish(), content: z.string().nullish(), star: z.coerce.number().int().min(1).max(5),
  customer_display_name: z.string().nullish(),
  customer: z.object({ name: z.string().nullish(), email: z.string().nullish(), md5_email: z.string().nullish() }).nullish(),
});
export class TrustShopRequestError extends Error {
  constructor(public readonly status: number, public readonly providerMessage?: string, public readonly providerCode?: string, public readonly requestId?: string) {
    super(`TrustShop request failed (${status}).${providerCode ? ` [${providerCode}]` : ""}${providerMessage ? ` ${providerMessage}` : ""}${requestId ? ` Reference: ${requestId}` : ""}`);
  }
}
async function providerFailure(response: Response, token: string) {
  // Only expose diagnostic fields, never the raw response, request payload or headers.
  const clean = (value: unknown) => typeof value === "string" ? value
    .split(token).join("[redacted]")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email redacted]")
    .replace(/<[^>]*>/g, "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 500) || undefined : undefined;
  const json = await response.json().catch(() => null);
  const error = json && typeof json.error === "object" && json.error !== null ? json.error : null;
  return new TrustShopRequestError(response.status,
    clean(error?.message ?? json?.message ?? (typeof json?.error === "string" ? json.error : undefined)),
    clean(error?.code ?? json?.code), clean(response.headers.get("x-request-id") ?? response.headers.get("cf-ray")));
}
export async function trustShopConfig(companyId: string) {
  const token = process.env.TRUSTSHOP_INTEGRATION_KEY;
  if (!token) throw new Error("TrustShop integration key is not configured.");
  if (!companyId) throw new Error("A company is required to select the TrustShop store.");
  const { storeName } = trustShopBrand();
  const locations = await prisma.companyLocation.findMany({
    where: { companyId, name: { equals: storeName, mode: "insensitive" } },
    select: { id: true },
    take: 2,
  });
  if (locations.length !== 1) {
    throw new Error(`Expected one ${storeName} location in your company; found ${locations.length ? "multiple matches" : "none"}.`);
  }
  return { token, locationId: locations[0].id };
}
export function shopifyProductId(value: string): number | null {
  const text = value.replace(/^gid:\/\/shopify\/Product\//, "");
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
async function request(token: string, query: string, body?: unknown, signal?: AbortSignal, clientIp?: string): Promise<Record<string, unknown>> {
  const response = await fetch(endpoint + query, {
    method: body ? "POST" : "GET", cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json",
      ...(clientIp ? { "CF-IPCountry": "LK", "CF-Connecting-IP": clientIp } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
  });
  if (!response.ok) throw await providerFailure(response, token);
  const json = await response.json();
  if (!json || typeof json !== "object" || json.success === false) throw new Error("TrustShop returned an unsuccessful response.");
  return json;
}
export async function listTrustShopReviews(token: string, productId: number, page: number) {
  const json = await request(token, `?product_id=${productId}&sort=newest&per_page=50&current_page=${page}`);
  if (!Array.isArray(json.data)) throw new Error("Unexpected TrustShop review list.");
  // Explicit allowlist: do not retain media arrays, URLs, or the raw API payload.
  const reviews: TrustShopReview[] = json.data.map((raw) => {
    const row = providerReview.parse(raw);
    return { id: row.id, name: row.customer?.name ?? "", content: row.content ?? "", title: row.title ?? "",
      star: row.star, createdAt: row.created_at ?? "", page, email: row.customer?.email ?? null,
      emailHash: row.customer?.md5_email ?? null, displayName: row.customer_display_name ?? null,
      providerStatus: row.status ?? null, buyerVerified: row.buyer_verification ?? null };
  });
  // Continue until an empty page: the provider may cap per_page below the requested size.
  return { reviews, hasMore: reviews.length > 0 };
}
/** Counting only needs IDs and provider dates. Never return customer text, email or media. */
export async function listTrustShopReviewDates(token: string, productId: number, page: number, signal?: AbortSignal) {
  const json = await request(token, `?product_id=${productId}&sort=newest&per_page=50&current_page=${page}`, undefined, signal);
  const rows = z.array(z.object({ id: providerId, created_at: z.string().datetime({ offset: true }) })).safeParse(json.data);
  if (!rows.success) throw new Error("TrustShop returned reviews without valid posting dates. The Customer total cannot be calculated accurately.");
  return rows.data.map((row) => ({ id: row.id, createdAt: row.created_at }));
}
export async function postTrustShopReview(token: string, body: unknown, clientIp: string) {
  if (!isIP(clientIp)) throw new Error("A valid submitter IP address is required to write a review.");
  const json = await request(token, "", body, undefined, clientIp);
  const parsed = providerMetadata.safeParse(json.data);
  if (!parsed.success) throw new Error("TrustShop did not return valid review details. Check TrustShop before retrying.");
  const data = parsed.data;
  return { id: data.id, createdAt: data.created_at ?? null, providerStatus: data.status ?? null, buyerVerified: data.buyer_verification ?? null };
}

