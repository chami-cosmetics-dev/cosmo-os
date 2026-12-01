import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireStoreAllocationAccess } from "@/lib/store-allocation/auth";
import { ITEM_CREATION_PERMISSIONS } from "@/lib/item-creation/workflow";
import { hasPermission } from "@/lib/rbac";

export async function GET() {
  const auth = await requireStoreAllocationAccess();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const rows = await prisma.storeAllocationPurchaseReceipt.findMany({
    where: { companyId: auth.companyId, status: "FAILED" },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return NextResponse.json({ rows });
}

export async function DELETE() {
  const auth = await requireStoreAllocationAccess();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context!, ITEM_CREATION_PERMISSIONS.stores) && !hasPermission(auth.context!, ITEM_CREATION_PERMISSIONS.manageAll)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const deleted = await prisma.storeAllocationPurchaseReceipt.deleteMany({ where: { companyId: auth.companyId, status: "FAILED" } });
  return NextResponse.json({ count: deleted.count });
}
