import { after } from "next/server";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { sendOsfToSupplierPortal } from "@/lib/osf/send-to-supplier-portal";
import { createOsfRefreshHandler } from "@/lib/osf/supplier-portal-refresh";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

const handle = createOsfRefreshHandler({
  config: () => process.env.SUPPLIER_PORTAL_OSF_REFRESH_BINDINGS_JSON,
  run: (companyId) => sendOsfToSupplierPortal({ companyId, actorUserId: "supplier-portal-sync" }),
  defer: after,
});

export async function POST(request: Request) {
  if (isVaultOsDeployment()) return Response.json({ code: "NOT_AVAILABLE" }, { status: 409 });
  return handle(request);
}
