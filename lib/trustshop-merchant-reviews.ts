import "server-only";
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { listTrustShopReviews, postTrustShopReview, TrustShopRequestError } from "@/lib/trustshop";
import { completeTrustShopOrderReview } from "@/lib/trustshop-order-completion";
import { claimFirstNamesMatch } from "@/lib/trustshop-claim-names";
import { trustShopClientIp } from "@/lib/trustshop-client-ip";

export type TrustShopClaim = { reviewId: string | null; status: string; claimedBy: string | null };
export const trustShopSubmission = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), reviewId: z.string().regex(/^\d+$/).max(30), page: z.number().int().min(1).max(100000), reason: z.string().trim().min(1, "Enter a reason for this claim.").max(2000) }),
  z.object({ action: z.literal("review"), name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(255),
    content: z.string().trim().min(1).max(4000), title: z.string().trim().max(100), star: z.number().int().min(1).max(5),
    customer_display_name: z.enum(["first_name", "first_name_last_name"]).default("first_name_last_name") }),
]);

export function trustShopFailure(error: unknown) {
  if (error instanceof TrustShopRequestError) return NextResponse.json({
    error: error.message, provider: "TrustShop", providerStatus: error.status,
    providerCode: error.providerCode, requestId: error.requestId,
  }, { status: error.status });
  if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message || "Invalid review details." }, { status: 400 });
  return NextResponse.json({ error: error instanceof Error && !("code" in error) ? error.message : "Unable to save the review. Confirm the TrustShop migrations have been deployed." }, { status: 400 });
}

export function savedTrustShopReview(saved: TrustShopClaim | undefined) {
  return NextResponse.json({ current: saved ? { status: saved.status, reviewId: saved.reviewId, claimedBy: saved.claimedBy || "Unknown user" } : null, reviews: [], nextPage: null });
}

export async function availableTrustShopReviews(request: NextRequest, config: { token: string; locationId: string }, productId: number) {
  const page = z.coerce.number().int().min(1).max(100000).parse(request.nextUrl.searchParams.get("page") ?? 1);
  const query = z.string().trim().max(200).parse(request.nextUrl.searchParams.get("search") ?? "").toLowerCase();
  const listing = await listTrustShopReviews(config.token, productId, page);
  // Both invoice-item and manually selected SKU claims share this registry.
  const claimed = await prisma.$queryRaw<{ reviewId: string; claimedBy: string | null; status: string }[]>`
    SELECT c."reviewId", c."status", COALESCE(NULLIF(TRIM(u."knownName"), ''), NULLIF(TRIM(u."name"), '')) AS "claimedBy"
    FROM "TrustShopReviewClaim" c LEFT JOIN "User" u ON u."id" = c."merchantUserId" AND u."companyId" = c."companyId"
    WHERE c."storeLocationId" = ${config.locationId} AND c."productId" = ${String(productId)} AND c."reviewId" IS NOT NULL AND c."status" <> 'rejected'`;
  const claims = new Map(claimed.map((claim) => [claim.reviewId, claim]));
  return NextResponse.json({ current: null, reviews: listing.reviews.filter((review) => review.name.toLowerCase().includes(query))
    .map((review) => ({ ...review, claimedBy: claims.has(review.id) ? claims.get(review.id)!.claimedBy || "Unknown user" : null, claimStatus: claims.get(review.id)?.status ?? null })), nextPage: listing.hasMore ? page + 1 : null });
}

type ReviewScope = {
  companyId: string;
  orderId: string;
  merchantUserId: string;
  config: { token: string; locationId: string };
  productId: number;
  sku: string | null;
  productTitle: string;
  variantTitle: string | null;
  orderReference: string | null;
  assignedMerchantUserId: string | null;
  customerName: string;
} & ({ lineItemId: string; manualProductKey?: never } | { lineItemId: null; manualProductKey: string });

function optionalDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function saveTrustShopReview(scope: ReviewScope, body: z.infer<typeof trustShopSubmission>, headers: Headers) {
  const { companyId, orderId, merchantUserId, config, productId } = scope;
  // Resolve before reserving an item; claiming an existing review needs no IP or provider POST.
  const clientIp = body.action === "review" ? trustShopClientIp(headers) : null;
  let reviewId: string | null = null;
  let snapshot = body.action === "review" ? {
    title: body.title, content: body.content, rating: body.star, name: body.name, email: body.email as string | null,
    emailHash: null as string | null, displayName: body.customer_display_name as string | null,
    reviewedAt: null as Date | null, providerStatus: null as string | null, buyerVerified: null as boolean | null,
  } : null;
  if (body.action === "claim") {
    const listing = await listTrustShopReviews(config.token, productId, body.page);
    const review = listing.reviews.find((r) => r.id === body.reviewId);
    if (!review) throw new Error("Review moved or is unavailable for this product. Refresh and try again.");
    snapshot = { title: review.title, content: review.content, rating: review.star, name: review.name,
      email: review.email ?? null, emailHash: review.emailHash ?? null, displayName: review.displayName ?? null,
      reviewedAt: optionalDate(review.createdAt), providerStatus: review.providerStatus ?? null, buyerVerified: review.buyerVerified ?? null };
    reviewId = body.reviewId;
  }
  if (!snapshot) throw new Error("Review details are missing.");
  const id = randomUUID();
  const needsApproval = body.action === "claim" && !claimFirstNamesMatch(scope.customerName, snapshot.name);
  const status = body.action === "claim" ? needsApproval ? "pending_approval" : "claimed" : "submitting";
  const action = body.action === "claim" ? "claimed" : "created";
  const completedAt = body.action === "claim" && !needsApproval ? new Date() : null;
  // Database uniqueness is the atomic guard, including concurrent item/manual claims.
  const inserted = await prisma.$executeRaw`INSERT INTO "TrustShopReviewClaim"
    ("id","companyId","storeLocationId","orderId","lineItemId","productId","reviewId","merchantUserId","status","manualProductKey","sku",
     "action","productTitle","variantTitle","orderReference","assignedMerchantUserId","reviewTitle","reviewContent","rating","reviewerName","reviewerEmail","reviewerEmailHash","customerDisplayName","reviewCreatedAt","providerStatus","buyerVerified","completedAt","claimReason","cosmoCustomerName")
    VALUES (${id},${companyId},${config.locationId},${orderId},${scope.lineItemId},${String(productId)},${reviewId},${merchantUserId},${status},${scope.manualProductKey ?? null},${scope.sku},
      ${action},${scope.productTitle},${scope.variantTitle},${scope.orderReference},${scope.assignedMerchantUserId},${snapshot.title},${snapshot.content},${snapshot.rating},${snapshot.name},${snapshot.email},${snapshot.emailHash},${snapshot.displayName},${snapshot.reviewedAt},${snapshot.providerStatus},${snapshot.buyerVerified},${completedAt},${body.action === "claim" ? body.reason : null},${scope.customerName}) ON CONFLICT DO NOTHING`;
  if (!inserted) return NextResponse.json({ error: "This review or selected item/product has already been claimed or submitted." }, { status: 409 });
  if (needsApproval) return NextResponse.json({ reviewId, status: "pending_approval" }, { status: 202 });
  if (body.action === "review") {
    try {
      const posted = await postTrustShopReview(config.token, {
        product_id: productId, name: body.name, email: body.email, content: body.content,
        title: body.title, star: body.star, customer_display_name: body.customer_display_name,
      }, clientIp!);
      reviewId = posted.id;
      await prisma.$executeRaw`UPDATE "TrustShopReviewClaim" SET "reviewId"=${reviewId}, "status"='submitted',
        "reviewCreatedAt"=${optionalDate(posted.createdAt)}, "providerStatus"=${posted.providerStatus}, "buyerVerified"=${posted.buyerVerified}, "completedAt"=${new Date()} WHERE "id"=${id}`;
    } catch (error) {
      if (error instanceof TrustShopRequestError && [400, 401, 403, 404, 422].includes(error.status)) {
        await prisma.$executeRaw`DELETE FROM "TrustShopReviewClaim" WHERE "id"=${id} AND "status"='submitting'`;
        throw error;
      }
      await prisma.$executeRaw`UPDATE "TrustShopReviewClaim" SET "status"='uncertain' WHERE "id"=${id}`;
      throw new Error("Submission could not be confirmed. Check TrustShop before submitting again; this item/product is reserved to prevent duplicate reviews.");
    }
  }
  let orderReview: Awaited<ReturnType<typeof completeTrustShopOrderReview>> = null;
  let orderReviewWarning: string | undefined;
  if (scope.lineItemId) {
    try {
      orderReview = await completeTrustShopOrderReview(companyId, orderId, merchantUserId);
    } catch {
      // The review is already saved. Never retry a public POST or turn a confirmed
      // submission into an uncertain one because the order-status update failed.
      orderReviewWarning = "Review saved, but the order status could not be updated. Check the order and mark it Reviewed once all items are complete.";
    }
  }
  return NextResponse.json({ reviewId, status: body.action === "claim" ? "claimed" : "submitted",
    ...(orderReview ? { orderReview } : {}), ...(orderReviewWarning ? { orderReviewWarning } : {}) });
}
