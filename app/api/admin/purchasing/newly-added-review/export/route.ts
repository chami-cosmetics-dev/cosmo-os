import { NextResponse } from "next/server";

import { formatAppIsoDate } from "@/lib/format-datetime";
import { buildNewlyAddedReviewExcel } from "@/lib/newly-added-review/send";
import { hasPermission, requireUserContext } from "@/lib/rbac";

export const dynamic = "force-dynamic";
/** Reads every Newly Added SKU's stock ledger live from the ERPs. */
export const maxDuration = 300;

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Stock Health → "Download Newly Added Review": the same Excel the monthly review mail attaches
 * (same logic, this month), built from live data at the time of the click. Sends nothing and is
 * never logged as the month's mail.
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
    const built = await buildNewlyAddedReviewExcel(companyId);
    const { buffer } = built;
    // Downloaded on any day, so the file name carries the full date (the mail's attachment keeps the month).
    const fileName = built.fileName.replace(/-(\d{4}-\d{2})\.xlsx$/, `-${formatAppIsoDate(new Date())}.xlsx`);
    const body = new Uint8Array(buffer);
    return new NextResponse(body, {
      headers: {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(body.byteLength),
      },
    });
  } catch (error) {
    console.error("Newly Added Review export failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to build the export" },
      { status: 502 },
    );
  }
}
