import "server-only";
import { prisma } from "@/lib/prisma";
import { buildReviewCouponToMerchantMap, resolveReviewMerchant } from "@/lib/merchant-review-attribution";
import { buildMerchantReviewSummary, filterReviewSummaryMerchants, summaryDateRange, type ReviewSummaryRange, type ReviewSummaryReview } from "@/lib/merchant-review-summary";
import { userHasMerchantRole } from "@/lib/merchant-role";

export async function fetchMerchantReviewSummary(companyId: string, range: ReviewSummaryRange) {
  const { start, end } = summaryDateRange(range.from, range.to);
  const claims = await prisma.$queryRaw<Array<Omit<ReviewSummaryReview, "postedAt" | "completedAt"> & { postedAt: Date | null; completedAt: Date | null }>>`
    SELECT "id", "storeLocationId", "reviewId", "productId", "orderId", "lineItemId", "status", "completedAt",
      "reviewCreatedAt" AS "postedAt", "productTitle", "sku"
    FROM "TrustShopReviewClaim" WHERE "companyId" = ${companyId} AND "status" IN ('submitted', 'claimed')
      AND "reviewId" IS NOT NULL AND "completedAt" IS NOT NULL AND ("reviewCreatedAt" IS NULL OR "reviewCreatedAt" < ${end})
      AND ("reviewCreatedAt" IS NULL OR "reviewCreatedAt" >= ${start} OR "orderId" IN (
        SELECT "id" FROM "Order" WHERE "companyId" = ${companyId} AND "deliveryCompleteAt" >= ${start} AND "deliveryCompleteAt" < ${end}
      ))`;
  const claimOrderIds = [...new Set(claims.map((claim) => claim.orderId))];
  const [users, orders] = await Promise.all([
    prisma.user.findMany({ where: { companyId }, select: { id: true, name: true, knownName: true, email: true, couponCodes: true, userRoles: { select: { role: { select: { name: true } } } } } }),
    prisma.order.findMany({ where: { companyId, OR: [{ deliveryCompleteAt: { gte: start, lt: end } }, { id: { in: claimOrderIds } }] },
      select: { id: true, name: true, orderNumber: true, deliveryCompleteAt: true, financialStatus: true, sourceName: true,
        discountCodes: true, rawPayload: true, assignedMerchantId: true,
        assignedMerchant: { select: { id: true, knownName: true, name: true, email: true, couponCodes: true } },
        lineItems: { select: { id: true } }, merchantReview: { select: { reviewStatus: true } } },
    }),
  ]);
  const couponToMerchant = buildReviewCouponToMerchantMap(users);
  const merchantIds = new Set(users.filter((user) => userHasMerchantRole(user.userRoles.map((r) => r.role.name))).map((user) => user.id));
  const mappedOrders = orders.map((order) => {
    const resolved = resolveReviewMerchant({ ...order, couponToMerchant });
    const assigned = order.assignedMerchantId && order.assignedMerchant
      ? { id: order.assignedMerchantId, name: order.assignedMerchant.knownName || order.assignedMerchant.name || order.assignedMerchant.email || "Unnamed merchant" }
      : resolved;
    const merchant = resolved.id === "__dm_general" || /^dm[\s_-]*general(?:\s*\/.*)?$/i.test(assigned.name.trim())
      ? { id: "__dm_general", name: "DM General" } : assigned;
    return { id: order.id, reference: order.name ?? order.orderNumber ?? order.id,
    deliveredAt: order.deliveryCompleteAt?.toISOString() ?? null,
    eligible: !["pos", "erpnext-pos"].includes(order.sourceName ?? "") && !["voided", "refunded"].includes(order.financialStatus ?? ""),
    merchant, status: order.merchantReview?.reviewStatus ?? "pending", itemIds: order.lineItems.map((item) => item.id) };
  });
  const report = buildMerchantReviewSummary(range, mappedOrders,
  claims.map((claim) => ({ ...claim, postedAt: claim.postedAt?.toISOString() ?? null, completedAt: claim.completedAt?.toISOString() ?? null })));
  return filterReviewSummaryMerchants(report, merchantIds);
}
