import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { cuidSchema } from "@/lib/validation";
import { claimCustomerName } from "@/lib/trustshop-claim-names";
import { shopifyProductId, trustShopConfig } from "@/lib/trustshop";
import { availableTrustShopReviews, savedTrustShopReview, saveTrustShopReview, trustShopFailure, trustShopSubmission, type TrustShopClaim } from "@/lib/trustshop-merchant-reviews";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; itemId: string }> };
async function context(params: Params, permission: "merchant_reviews.read" | "merchant_reviews.manage") {
  const auth = await requirePermission(permission);
  if (!auth.ok) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  const user = auth.context!.user!;
  const { id, itemId } = await params.params;
  if (!user.companyId || !cuidSchema.safeParse(id).success || !cuidSchema.safeParse(itemId).success) throw new Error("Invalid company or order item.");
  const item = await prisma.orderLineItem.findFirst({
    where: { id: itemId, orderId: id, order: { companyId: user.companyId, deliveryCompleteAt: { not: null },
      sourceName: { notIn: ["pos", "erpnext-pos"] }, financialStatus: { notIn: ["voided", "refunded"] } } },
    include: { productItem: true, order: { select: { name: true, orderNumber: true, assignedMerchantId: true, shippingAddress: true, customer: { select: { firstName: true, lastName: true } } } } },
  });
  if (!item) throw new Error("Order item not found.");
  return { user, item };
}
async function productContext(ctx: Exclude<Awaited<ReturnType<typeof context>>, { error: unknown }>) {
  const { user, item } = ctx;
  const companyId = user.companyId;
  if (!companyId) throw new Error("Invalid company.");
  const config = await trustShopConfig(companyId);
  let productId = item.productItem.companyId === user.companyId && item.productItem.companyLocationId === config.locationId ? shopifyProductId(item.productItem.shopifyProductId) : null;
  if (!productId && item.productItem.sku) {
    const candidates = await prisma.productItem.findMany({ where: { companyId, companyLocationId: config.locationId, sku: item.productItem.sku }, select: { shopifyProductId: true } });
    const ids = [...new Set(candidates.map((p) => shopifyProductId(p.shopifyProductId)).filter((id): id is number => id !== null))];
    if (ids.length === 1) productId = ids[0];
  }
  if (!productId) throw new Error("This SKU does not have a unique Shopify product mapping for the TrustShop store.");
  return { config, productId };
}
export async function GET(request: NextRequest, params: Params) {
  try {
    const ctx = await context(params, "merchant_reviews.read"); if ("error" in ctx) return ctx.error;
    const { user, item } = ctx;
    const records = await prisma.$queryRaw<TrustShopClaim[]>`
      SELECT c."reviewId", c."status", COALESCE(NULLIF(TRIM(u."knownName"), ''), NULLIF(TRIM(u."name"), '')) AS "claimedBy"
      FROM "TrustShopReviewClaim" c LEFT JOIN "User" u ON u."id" = c."merchantUserId" AND u."companyId" = c."companyId"
      WHERE c."companyId" = ${user.companyId} AND c."lineItemId" = ${item.id} AND c."status" <> 'rejected'`;
    const saved = records[0];
    if (saved || request.nextUrl.searchParams.get("statusOnly") === "1") {
      return savedTrustShopReview(saved);
    }
    const { config, productId } = await productContext(ctx);
    return await availableTrustShopReviews(request, config, productId);
  } catch (error) { return trustShopFailure(error); }
}
export async function POST(request: NextRequest, params: Params) {
  try {
    const ctx = await context(params, "merchant_reviews.manage"); if ("error" in ctx) return ctx.error;
    const { user, item } = ctx;
    const { config, productId } = await productContext(ctx);
    const body = trustShopSubmission.parse(await request.json());
    return await saveTrustShopReview({ companyId: user.companyId!, orderId: item.orderId, lineItemId: item.id, merchantUserId: user.id, config, productId,
      sku: item.productItem.sku, productTitle: item.productItem.productTitle, variantTitle: item.productItem.variantTitle,
      orderReference: item.order.name ?? item.order.orderNumber, assignedMerchantUserId: item.order.assignedMerchantId, customerName: claimCustomerName(item.order) }, body, request.headers);
  } catch (error) { return trustShopFailure(error); }
}

