import { prisma } from "@/lib/prisma";

const CLEARED_FOLLOW_UP = {
  remark: null,
  abandonmentReason: null,
  lastFollowUpById: null,
  lastFollowUpAt: null,
};

/**
 * Shopify can resend the same checkout ID with a later creation time.
 * A follow-up saved before that time belongs to the earlier cart, so clear it.
 */
export function staleFollowUpReset(
  lastFollowUpAt: Date | null | undefined,
  abandonedAt: Date,
  recovered: boolean
) {
  if (!lastFollowUpAt || abandonedAt.getTime() <= lastFollowUpAt.getTime()) return {};
  return {
    ...CLEARED_FOLLOW_UP,
    followUpStatus: recovered ? "closed" : "pending",
    customerResponse: recovered ? "recovered_sale" : null,
    shopifyRecoveredAt: recovered ? new Date() : null,
  };
}

/** Clear stale follow-ups on rows already stored, including ones outside the sync window. */
export async function resetStaleAbandonedCheckoutFollowUps(companyId: string): Promise<void> {
  const stale = {
    companyId,
    lastFollowUpAt: { lt: prisma.shopifyAbandonedCheckout.fields.abandonedAt },
  };

  await prisma.shopifyAbandonedCheckout.updateMany({
    where: {
      ...stale,
      OR: [{ shopifyCompletedAt: { not: null } }, { customerResponse: "recovered_sale" }],
    },
    data: { ...CLEARED_FOLLOW_UP, followUpStatus: "closed", customerResponse: "recovered_sale" },
  });
  await prisma.shopifyAbandonedCheckout.updateMany({
    where: stale,
    data: {
      ...CLEARED_FOLLOW_UP,
      followUpStatus: "pending",
      customerResponse: null,
      shopifyRecoveredAt: null,
    },
  });
}
