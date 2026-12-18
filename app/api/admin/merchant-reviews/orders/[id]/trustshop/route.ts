import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { cuidSchema } from "@/lib/validation";
import { claimCustomerName } from "@/lib/trustshop-claim-names";
import { shopifyProductId, trustShopConfig } from "@/lib/trustshop";
import { availableTrustShopReviews, savedTrustShopReview, saveTrustShopReview, trustShopFailure, trustShopSubmission, type TrustShopClaim } from "@/lib/trustshop-merchant-reviews";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

async function context(params: Params, permission: "merchant_reviews.read" | "merchant_reviews.manage") {
  const auth = await requirePermission(permission);
  if (!auth.ok) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  const user = auth.context!.user!;
  const companyId = user.companyId;
  const orderId = cuidSchema.parse((await params.params).id);
  if (!companyId) throw new Error("Invalid company.");
  const order = await prisma.order.findFirst({
    where: { id: orderId, companyId, deliveryCompleteAt: { not: null }, sourceName: { notIn: ["pos", "erpnext-pos"] }, financialStatus: { notIn: ["voided", "refunded"] } },
    select: { id: true, name: true, orderNumber: true, assignedMerchantId: true, shippingAddress: true, customer: { select: { firstName: true, lastName: true } } },
  });
  if (!order) throw new Error("Order not found.");
  const config = await trustShopConfig(companyId);
  return { companyId, orderId: order.id, merchantUserId: user.id, config,
    orderReference: order.name ?? order.orderNumber, assignedMerchantUserId: order.assignedMerchantId, customerName: claimCustomerName(order) };
}
type Context = Exclude<Awaited<ReturnType<typeof context>>, { error: unknown }>;

async function selectedProduct(request: NextRequest, ctx: Context) {
  const id = cuidSchema.parse(request.nextUrl.searchParams.get("productItemId"));
  const product = await prisma.productItem.findFirst({
    where: { id, companyId: ctx.companyId, companyLocationId: ctx.config.locationId },
    select: { shopifyProductId: true, sku: true, productTitle: true, variantTitle: true },
  });
  const productId = product ? shopifyProductId(product.shopifyProductId) : null;
  if (!productId || !product?.sku?.trim()) throw new Error("Choose a valid SKU from this store.");
  return { productId, sku: product.sku, productTitle: product.productTitle, variantTitle: product.variantTitle,
    manualProductKey: `${ctx.orderId}:${ctx.config.locationId}:${productId}` };
}

export async function GET(request: NextRequest, params: Params) {
  try {
    const ctx = await context(params, "merchant_reviews.read");
    if ("error" in ctx) return ctx.error;
    if (request.nextUrl.searchParams.get("action") === "products") {
      const search = z.string().trim().min(1).max(200).parse(request.nextUrl.searchParams.get("search"));
      const products = await prisma.productItem.findMany({
        where: { companyId: ctx.companyId, companyLocationId: ctx.config.locationId, sku: { not: null },
          OR: [{ sku: { contains: search, mode: "insensitive" } }, { productTitle: { contains: search, mode: "insensitive" } }] },
        select: { id: true, sku: true, productTitle: true, variantTitle: true, shopifyProductId: true },
        orderBy: [{ sku: "asc" }, { id: "asc" }], take: 51,
      });
      return NextResponse.json({ products: products.slice(0, 50).filter((p) => p.sku?.trim() && shopifyProductId(p.shopifyProductId) !== null)
        .map(({ id, sku, productTitle, variantTitle }) => ({ id, sku, title: productTitle, variant: variantTitle })), truncated: products.length > 50 });
    }
    const selected = await selectedProduct(request, ctx);
    const records = await prisma.$queryRaw<TrustShopClaim[]>`
      SELECT c."reviewId", c."status", COALESCE(NULLIF(TRIM(u."knownName"), ''), NULLIF(TRIM(u."name"), '')) AS "claimedBy"
      FROM "TrustShopReviewClaim" c LEFT JOIN "User" u ON u."id" = c."merchantUserId" AND u."companyId" = c."companyId"
      WHERE c."companyId"=${ctx.companyId} AND c."orderId"=${ctx.orderId} AND c."manualProductKey"=${selected.manualProductKey} AND c."status" <> 'rejected'`;
    if (records[0] || request.nextUrl.searchParams.get("statusOnly") === "1") return savedTrustShopReview(records[0]);
    return await availableTrustShopReviews(request, ctx.config, selected.productId);
  } catch (error) { return trustShopFailure(error); }
}

export async function POST(request: NextRequest, params: Params) {
  try {
    const ctx = await context(params, "merchant_reviews.manage");
    if ("error" in ctx) return ctx.error;
    const body = trustShopSubmission.parse(await request.json());
    const selected = await selectedProduct(request, ctx);
    return await saveTrustShopReview({ ...ctx, ...selected, lineItemId: null }, body, request.headers);
  } catch (error) { return trustShopFailure(error); }
}
