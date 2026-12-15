import { NextResponse } from "next/server";

import { hasInsightAdminView } from "@/lib/customer-insight/ownership";
import { requirePermission } from "@/lib/rbac";

/** Same gate as the Merchant Allocation admin cards: contacts.insight.read + Insight admin view. */
export async function requireCallConversionAccess(): Promise<
  { ok: true; companyId: string } | { ok: false; response: NextResponse }
> {
  const auth = await requirePermission("contacts.insight.read");
  if (!auth.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: auth.error }, { status: auth.status }),
    };
  }
  const companyId = auth.context!.user?.companyId ?? null;
  if (!companyId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "No company associated with your account" },
        { status: 404 }
      ),
    };
  }
  const roleNames = (auth.context!.roleNames as string[]) ?? [];
  const permissionKeys = (auth.context!.permissionKeys as string[]) ?? [];
  if (!hasInsightAdminView({ roleNames, permissionKeys })) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return { ok: true, companyId };
}
