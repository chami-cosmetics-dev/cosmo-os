import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/rbac";
import { trustShopConfig, TrustShopRequestError } from "@/lib/trustshop";
import { summaryDateRange } from "@/lib/merchant-review-summary";
import { isReviewCountProduct, reviewCountCatalog, reviewCountPage } from "@/lib/trustshop-review-count-data";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const querySchema = z.object({
  from: z.string(), to: z.string(), productId: z.coerce.number().int().positive().safe().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest) {
  const auth = await requirePermission("merchant_reviews.read");
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const companyId = auth.context?.user?.companyId;
  if (!companyId) return json({ error: "No company associated with your account." }, 403);
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return json({ error: "Invalid review count request." }, 400);
  const { from, to, productId, page } = parsed.data;
  try { summaryDateRange(from, to); }
  catch { return json({ error: "Choose valid report start and end dates." }, 400); }
  let config: Awaited<ReturnType<typeof trustShopConfig>>;
  try { config = await trustShopConfig(companyId); }
  catch { return json({ error: "Configure the TrustShop integration key and a unique store location for this deployment before counting reviews." }, 503); }
  try {
    if (productId === undefined) return json(await reviewCountCatalog(companyId, config.locationId));
    if (!await isReviewCountProduct(companyId, config.locationId, productId)) return json({ error: "Product is not in this company's store catalog or saved reviews." }, 404);
    return json(await reviewCountPage(config.token, productId, page, { from, to }));
  } catch (error) {
    const message = error instanceof TrustShopRequestError
      ? `TrustShop review counting failed (HTTP ${error.status}). The Customer total remains unavailable; try generating the report again.`
      : "Could not complete the TrustShop review count. Check the product sync and provider posting dates, then generate the report again.";
    return json({ error: message }, 503);
  }
}
