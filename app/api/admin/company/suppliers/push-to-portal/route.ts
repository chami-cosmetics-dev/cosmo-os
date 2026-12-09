import { NextResponse } from "next/server";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import {
  pushCosmoSuppliersToPortal,
  SupplierDirectoryPushError,
} from "@/lib/osf/supplier-directory-portal-push";
import { getCurrentUserContext, hasPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * One-shot: push all Cosmo company suppliers into Portal directory
 * for Admin mapping onto registered Portal suppliers.
 */
export async function POST() {
  const context = await getCurrentUserContext();
  if (!context?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (
    !hasPermission(context, "settings.company") &&
    !hasPermission(context, "settings.suppliers")
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!context.user.companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }
  if (isVaultOsDeployment()) {
    return NextResponse.json(
      { error: "Supplier directory push is not available on Vault OS" },
      { status: 409 },
    );
  }

  try {
    const result = await pushCosmoSuppliersToPortal(context.user.companyId);
    return NextResponse.json({
      ...result,
      note: "Portal Admin can now link registered suppliers to these Cosmo suppliers.",
    });
  } catch (err) {
    if (err instanceof SupplierDirectoryPushError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[company suppliers/push-to-portal]", err);
    return NextResponse.json({ error: "Supplier Portal transfer failed" }, { status: 500 });
  }
}
