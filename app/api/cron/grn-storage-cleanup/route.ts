import { NextRequest, NextResponse } from "next/server";
import { grnStorageCleanupDryRun, runGrnStorageCleanup } from "@/lib/grn-storage/cleanup";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { cleanupGrnStorageOrphans } from "@/lib/grn-storage/orphans";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (isVaultOsDeployment()) return NextResponse.json({ mode: "skipped", reason: "Vault deployment" });
  const dryRun = request.nextUrl.searchParams.get("dryRun") === "1" || process.env.GRN_STORAGE_CLEANUP_ENABLED !== "true";
  if (dryRun) {
    const batches = await grnStorageCleanupDryRun();
    return NextResponse.json({ mode: "dry-run", batches: batches.map((batch) => ({
      companyId: batch.companyId, scheduledDeleteAt: batch.scheduledDeleteAt.toISOString(),
      folderCount: batch.folderIds.length, fileCount: batch.fileCount, bytes: String(batch.bytes),
    })) });
  }
  const results = await runGrnStorageCleanup();
  const orphans = await cleanupGrnStorageOrphans();
  return NextResponse.json({ mode: "cleanup", results, orphans });
}
