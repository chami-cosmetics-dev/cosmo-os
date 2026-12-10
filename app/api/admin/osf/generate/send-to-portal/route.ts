import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { sendOsfToSupplierPortal } from "@/lib/osf/send-to-supplier-portal";
import { SupplierPortalPushError } from "@/lib/osf/supplier-orders-portal-push";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";
import { cuidSchema, trimmedString } from "@/lib/validation";

export const dynamic = "force-dynamic";
/** Snapshot + multi-chunk Portal posts (up to ~3k lines) need generate-class headroom. */
export const maxDuration = 800;

const bodySchema = z.object({
  osfVariant: z.enum(["main", "vat", "non_vat"]).optional().default("main"),
  skuPrefix: trimmedString(0, 40).optional(),
  vendorId: cuidSchema.optional(),
  /** ERP Product Priority name (same as Generate workbook dropdown). */
  priority: trimmedString(0, 80).optional(),
  maxStockPctOfRop: z.number().finite().min(1).max(100).optional(),
});

function canSend(context: NonNullable<Awaited<ReturnType<typeof getCurrentUserContext>>>) {
  return (
    hasPermission(context, "purchasing.osf.read") ||
    hasPermission(context, "purchasing.osf.manage") ||
    hasPermission(context, "purchasing.tools.read") ||
    hasPermission(context, "purchasing.tools.manage")
  );
}

/**
 * Push the full filtered OSF working set to Supplier Portal (cosmo-osf-push.v1),
 * including zero TOTAL ORDER QTY lines — Portal filters and acts.
 * Discontinued SKUs (ERP Product Priority Discontinue / DISCONTINUE status) are omitted.
 * ERP Item.disabled on every ERP that has the Item are omitted.
 * Does not require supplier allocations — fills Portal OSF board / Draft import.
 * One-shot: does not schedule future automatic sync.
 */
export async function POST(request: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canSend(context)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!context.user.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }
  if (isVaultOsDeployment()) {
    return NextResponse.json(
      { error: "Cosmo OSF send is not available on Vault OS", code: "COSMO_OSF_NOT_ON_VAULT" },
      { status: 409 },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const result = await sendOsfToSupplierPortal({
      ...parsed.data,
      companyId: context.user.companyId,
      actorUserId: context.user.id,
      actorEmail: context.user.email,
    });
    return NextResponse.json(
      {
        ...result,
        note:
          result.chunkCount > 1
            ? `One-time push in ${result.chunkCount} chunks (Vercel body limit). Future OSF changes are not auto-sent until always-on sync is enabled.`
            : "One-time push. Future OSF changes are not auto-sent until always-on sync is enabled.",
      },
      { status: result.replay ? 200 : 201 },
    );
  } catch (err) {
    if (err instanceof SupplierPortalPushError) {
      return NextResponse.json(
        {
          error: err.message,
          detail: typeof err.details === "string" ? err.details : undefined,
          details: err.details,
        },
        { status: err.status },
      );
    }
    console.error("[osf generate/send-to-portal]", err);
    return NextResponse.json({ error: "Supplier Portal transfer failed" }, { status: 500 });
  }
}
