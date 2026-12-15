import { NextResponse } from "next/server";

import { resolveItemDraftingAccess } from "@/lib/discontinued-items/config";
import { closeExcludedDraftItemsSafely } from "@/lib/discontinued-items/excluded-close.server";
import { countDiscontinuedReminders } from "@/lib/discontinued-items/notifications";
import { matchesPurchasingApprovalFilter } from "@/lib/discontinued-items/purchasing-approval";
import { loadPurchasingApproval } from "@/lib/discontinued-items/purchasing-approval.server";
import { hasPermission, requireUserContext } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/**
 * Purchasing Approval badge: Waiting + Pending, exactly the rows that tab lists as "To approve"
 * (lines on hold or no longer qualifying are not counted). Null if the ERP data can't be read.
 */
async function countToApprove(companyId: string): Promise<number | null> {
  try {
    const { rows } = await loadPurchasingApproval(companyId, { readOnly: true });
    return rows.filter((row) => matchesPurchasingApprovalFilter(row, "open")).length;
  } catch (error) {
    console.error("[discontinued-items] Purchasing Approval badge count failed:", error);
    return null;
  }
}

/** Tab badge counts: Waiting + Pending for Purchasing Approval, approved for Shopify Draft. */
export async function GET() {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const access = resolveItemDraftingAccess((key) => hasPermission(auth.context, key));
  if (!access.canPurchasingApproval && !access.canShopifyDraft) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  // Badge counts never include items on the Excluded SKUs list.
  await closeExcludedDraftItemsSafely({ companyId: auth.user.companyId });
  const companyId = auth.user.companyId;
  const [reminders, toApprove] = await Promise.all([
    countDiscontinuedReminders(),
    access.canPurchasingApproval && companyId ? countToApprove(companyId) : null,
  ]);
  // Reminder bubbles and bell notifications still count Pending only.
  return NextResponse.json({
    purchasing: toApprove ?? reminders.pending,
    shopifyDraft: reminders.shopifyDraft,
  });
}
