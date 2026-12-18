import { NextResponse } from "next/server";

import { requirePermission } from "@/lib/rbac";

/** Permission that opens the Customer Map page and its data (grant it per role). */
export const CUSTOMER_MAP_PERMISSION = "contacts.customer_map.read";

export async function requireCustomerMapAccess(): Promise<
  { ok: true; companyId: string } | { ok: false; response: NextResponse }
> {
  const auth = await requirePermission(CUSTOMER_MAP_PERMISSION);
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
  return { ok: true, companyId };
}
