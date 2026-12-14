import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { completeTrustShopOrderReview } from "@/lib/trustshop-order-completion";

export const dynamic = "force-dynamic";

async function context() {
  const auth = await requirePermission("merchant_reviews.approve_claims");
  if (!auth.ok) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  const user = auth.context!.user!;
  if (!user.companyId) return { error: NextResponse.json({ error: "No company associated with your account." }, { status: 403 }) };
  return { companyId: user.companyId, userId: user.id };
}

export async function GET(request: NextRequest) {
  const ctx = await context(); if ("error" in ctx) return ctx.error;
  const parsed = z.object({ status: z.enum(["pending_approval", "claimed", "rejected"]), page: z.coerce.number().int().min(1).max(100000) })
    .safeParse({ status: request.nextUrl.searchParams.get("status") ?? "pending_approval", page: request.nextUrl.searchParams.get("page") ?? 1 });
  if (!parsed.success) return NextResponse.json({ error: "Invalid approval filters." }, { status: 400 });
  try {
    const { status, page } = parsed.data;
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT c."id", c."orderId", c."orderReference", c."sku", c."productTitle",
      c."reviewId", c."reviewerName", c."cosmoCustomerName", c."reviewTitle", c."reviewContent", c."rating", c."claimReason", c."status", c."createdAt",
      c."decidedAt", c."decisionReason", c."merchantUserId",
      COALESCE(NULLIF(TRIM(u."knownName"), ''), NULLIF(TRIM(u."name"), ''), 'Unknown user') AS "requestedBy",
      COALESCE(NULLIF(TRIM(d."knownName"), ''), NULLIF(TRIM(d."name"), '')) AS "decidedBy"
      FROM "TrustShopReviewClaim" c
      LEFT JOIN "User" u ON u."id" = c."merchantUserId" AND u."companyId" = c."companyId"
      LEFT JOIN "User" d ON d."id" = c."decidedByUserId" AND d."companyId" = c."companyId"
      WHERE c."companyId" = ${ctx.companyId} AND c."status" = ${status}
        AND (c."status" = 'pending_approval' OR c."decidedAt" IS NOT NULL)
      ORDER BY c."createdAt" DESC, c."id" DESC LIMIT 51 OFFSET ${(page - 1) * 50}`;
    return NextResponse.json({ requests: rows.slice(0, 50).map((r) => ({ ...r, canDecide: r.merchantUserId !== ctx.userId && r.status === "pending_approval" })), hasMore: rows.length > 50 }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Could not load claim approvals. Check that the claim approval migration has been applied." }, { status: 503 }); }
}

const decisionSchema = z.object({ id: z.string().uuid(), decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(2000).default("") });
export async function POST(request: NextRequest) {
  const ctx = await context(); if ("error" in ctx) return ctx.error;
  const parsed = decisionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid claim decision." }, { status: 400 });
  const { id, decision, reason } = parsed.data;
  try {
    const existing = await prisma.$queryRaw<{ merchantUserId: string; status: string }[]>`SELECT "merchantUserId", "status" FROM "TrustShopReviewClaim" WHERE "id" = ${id} AND "companyId" = ${ctx.companyId}`;
    if (!existing.length) return NextResponse.json({ error: "Claim request not found." }, { status: 404 });
    if (existing[0].merchantUserId === ctx.userId) return NextResponse.json({ error: "Another approver must decide your claim." }, { status: 403 });
    const rows = await prisma.$queryRaw<{ orderId: string; lineItemId: string | null; merchantUserId: string }[]>`UPDATE "TrustShopReviewClaim" c
      SET "status" = ${decision === "approve" ? "claimed" : "rejected"}, "decidedByUserId" = ${ctx.userId}, "decidedAt" = NOW(),
        "decisionReason" = ${reason || null}, "completedAt" = ${decision === "approve" ? new Date() : null}
      WHERE c."id" = ${id} AND c."companyId" = ${ctx.companyId} AND c."status" = 'pending_approval' AND c."merchantUserId" <> ${ctx.userId}
        AND (${decision} = 'reject' OR EXISTS (SELECT 1 FROM "Order" o WHERE o."id" = c."orderId" AND o."companyId" = c."companyId"
          AND o."deliveryCompleteAt" IS NOT NULL AND o."sourceName" NOT IN ('pos','erpnext-pos') AND o."financialStatus" NOT IN ('voided','refunded')))
      RETURNING c."orderId", c."lineItemId", c."merchantUserId"`;
    if (!rows.length) return NextResponse.json({ error: "This request was already decided or the order is no longer eligible. Refresh the list." }, { status: 409 });
    let orderReview = null;
    let orderReviewWarning: string | undefined;
    if (decision === "approve" && rows[0].lineItemId) {
      try { orderReview = await completeTrustShopOrderReview(ctx.companyId, rows[0].orderId, rows[0].merchantUserId); }
      catch { orderReviewWarning = "Claim approved, but the order status could not be updated. Check the order before marking it Reviewed."; }
    }
    return NextResponse.json({ status: decision === "approve" ? "claimed" : "rejected", orderId: rows[0].orderId, orderReview, orderReviewWarning });
  } catch { return NextResponse.json({ error: "Could not save the claim decision. Refresh the list before trying again." }, { status: 503 }); }
}
