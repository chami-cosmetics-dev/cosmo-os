import { NextResponse } from "next/server";

import { hasPermission, requireUserContext } from "@/lib/rbac";
import { loadShopStockStatus } from "@/lib/shop-stock-status/load";
import { buildShopStockStatusWorkbook } from "@/lib/shop-stock-status/workbook";
import { XLSX_CONTENT_TYPE } from "@/lib/stock-health/export-workbooks";

export const dynamic = "force-dynamic";
/** May regenerate the ERP stock report when the cache is cold. */
export const maxDuration = 300;

/**
 * Company Wise breakdown: per Common SKU, stock and ROP at every location (SHOP, ONLINE, NO ROP
 * sheets) — the same file as Shop Stock Status "Export (SHOP + ONLINE)" and the Monday Stock
 * Availability Status mail's attachment.
 */
export async function GET() {
  const auth = await requireUserContext();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!hasPermission(auth.context, "purchasing.stock_health.read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  const companyId = auth.user.companyId;
  if (!companyId) {
    return NextResponse.json({ error: "No company associated with your account" }, { status: 404 });
  }

  try {
    const { fileName, buffer } = await buildShopStockStatusWorkbook(await loadShopStockStatus(companyId));
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    console.error("Stock Health Company Wise export failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to build breakdown" },
      { status: 502 },
    );
  }
}
