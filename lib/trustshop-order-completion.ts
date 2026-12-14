import "server-only";
import { prisma } from "@/lib/prisma";

/** Called only after an invoice item's review has been successfully persisted. */
export async function completeTrustShopOrderReview(companyId: string, orderId: string, actorUserId: string) {
  return prisma.$transaction(async (tx) => {
    // Serialize concurrent completions for the same order. Review submissions have
    // already committed, so the last completion sees every successful item review.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Order" WHERE "id" = ${orderId} AND "companyId" = ${companyId} FOR UPDATE`;
    if (!locked.length) return null;
    const order = await tx.order.findFirst({
      where: { id: orderId, companyId },
      select: { assignedMerchantId: true, lineItems: { select: { id: true } } },
    });
    if (!order?.lineItems.length) return null;
    const records = await tx.$queryRaw<{
      lineItemId: string | null; status: string; reviewId: string | null; completedAt: Date | null;
    }[]>`SELECT "lineItemId", "status", "reviewId", "completedAt" FROM "TrustShopReviewClaim"
      WHERE "companyId" = ${companyId} AND "orderId" = ${orderId}`;
    const completed = new Set(records.filter((record) => record.lineItemId && record.reviewId && record.completedAt
      && (record.status === "submitted" || record.status === "claimed")).map((record) => record.lineItemId));
    if (!order.lineItems.every((item) => completed.has(item.id))) return null;

    const existing = await tx.merchantOrderReview.findUnique({ where: { orderId } });
    if (existing && existing.companyId !== companyId) throw new Error("Order review company mismatch.");
    const review = existing?.reviewStatus === "reviewed" && existing.reviewMarkedAt ? existing
      : await tx.merchantOrderReview.upsert({
        where: { orderId },
        create: { companyId, orderId, merchantUserId: order.assignedMerchantId ?? actorUserId,
          reviewStatus: "reviewed", reviewMarkedAt: new Date() },
        // Preserve call details, notes, callback dates, and merchant attribution.
        update: { reviewStatus: "reviewed", reviewMarkedAt: new Date() },
      });
    return { reviewStatus: "reviewed" as const, reviewMarkedAt: review.reviewMarkedAt!.toISOString(), updatedAt: review.updatedAt.toISOString() };
  });
}
