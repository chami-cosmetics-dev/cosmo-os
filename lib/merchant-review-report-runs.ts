import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { trustShopConfig, shopifyProductId } from "@/lib/trustshop";
import { reviewCountCatalog } from "@/lib/trustshop-review-count-data";
import { fetchMerchantReviewSummary } from "@/lib/merchant-review-summary-data";
import { countReviewProduct } from "@/lib/merchant-review-product-count";
import type { MerchantReviewSummary, ReviewSummaryRange } from "@/lib/merchant-review-summary";
import type { merchantReviewReportSchedule } from "@/lib/merchant-review-report-schedule";

export type MerchantReviewReportRun = {
  id: string; companyId: string; storeLocationId: string; fromDate: string; toDate: string; kind: string; scheduledDate: string;
  sendAt: Date; status: string; report: MerchantReviewSummary; productIds: number[];
  productCounts: Record<string, { total: number; matched: number }>; checkedAt: Date | null;
  leaseToken: string | null; attempts: number; sendStatus: string; lastError: string | null;
};

export async function createScheduledReviewRun(companyId: string, schedule: NonNullable<ReturnType<typeof merchantReviewReportSchedule>>) {
  const existing = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "MerchantReviewReportRun"
    WHERE "companyId" = ${companyId} AND "fromDate" = ${schedule.range.from} AND "toDate" = ${schedule.range.to}`;
  if (existing.length) return existing[0].id;
  const config = await trustShopConfig(companyId);
  const [report, catalog] = await Promise.all([fetchMerchantReviewSummary(companyId, schedule.range), reviewCountCatalog(companyId, config.locationId)]);
  if (report.missingReviewDates) throw new Error("Saved reviews have missing provider posting dates.");
  if (report.cosmoReviewReferences.some((r) => r.storeLocationId !== config.locationId || shopifyProductId(r.productId) === null)) throw new Error("Saved reviews do not match the configured store/product catalog.");
  const id = randomUUID();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`INSERT INTO "MerchantReviewReportRun"
    ("id","companyId","storeLocationId","fromDate","toDate","kind","scheduledDate","sendAt","report","productIds")
    VALUES (${id},${companyId},${config.locationId},${schedule.range.from},${schedule.range.to},${schedule.kind},${schedule.scheduledDate},${schedule.sendAt},${JSON.stringify(report)}::jsonb,${JSON.stringify(catalog.productIds)}::jsonb)
    ON CONFLICT ("companyId","fromDate","toDate") DO NOTHING RETURNING "id"`;
  return rows[0]?.id ?? null;
}

export function completeReviewRunReport(run: MerchantReviewReportRun, now = new Date()): MerchantReviewSummary {
  const counts = [...new Set(run.productIds)].map((id) => run.productCounts[String(id)]);
  if (!counts.length || counts.some((c) => !c)) throw new Error("Product count is incomplete.");
  const total = counts.reduce((sum, c) => sum + c.total, 0);
  const matched = counts.reduce((sum, c) => sum + c.matched, 0);
  if (matched !== run.report.cosmoReviewCount || total < matched) throw new Error("TrustShop and saved review counts do not reconcile.");
  return { ...run.report, customer: { status: "ready", totalReviews: total, count: total - matched, checkedAt: now.toISOString(), productsChecked: counts.length } };
}

/** A lease prevents overlapping cron invocations from counting the same run concurrently. */
export async function processNextReviewRun(now = new Date()) {
  const token = randomUUID();
  const leaseUntil = new Date(now.getTime() + 10 * 60_000);
  const rows = await prisma.$queryRaw<MerchantReviewReportRun[]>`UPDATE "MerchantReviewReportRun" SET "leaseToken" = ${token}, "leaseUntil" = ${leaseUntil}, "status" = 'counting', "updatedAt" = NOW()
    WHERE "id" = (SELECT "id" FROM "MerchantReviewReportRun" WHERE "status" IN ('pending','counting')
      AND ("retryAt" IS NULL OR "retryAt" <= ${now}) AND ("leaseUntil" IS NULL OR "leaseUntil" < ${now})
      ORDER BY "updatedAt" ASC LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
  const run = rows[0];
  if (!run) return { status: "idle" };
  const controller = new AbortController();
  try {
    const config = await trustShopConfig(run.companyId);
    if (config.locationId !== run.storeLocationId) throw new Error("The report store configuration changed.");
    const pending = run.productIds.filter((id) => !run.productCounts[String(id)]);
    const deadline = Date.now() + 160_000;
    let next = 0;
    let failure: unknown;
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      while (!failure && next < pending.length && Date.now() < deadline) {
        const productId = pending[next++];
        try {
          const cosmoIds = run.report.cosmoReviewReferences.filter((r) => shopifyProductId(r.productId) === productId).map((r) => r.reviewId);
          const count = await countReviewProduct({ token: config.token, productId, range: { from: run.fromDate, to: run.toDate }, cosmoIds,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]) });
          const saved = await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "productCounts" = "productCounts" || ${JSON.stringify({ [productId]: count })}::jsonb, "updatedAt" = NOW()
            WHERE "id" = ${run.id} AND "leaseToken" = ${token}`;
          if (!saved) throw new Error("Counting lease was lost.");
          run.productCounts[String(productId)] = count;
        } catch (error) { failure = error; controller.abort(); }
      }
    }));
    if (failure) throw failure;
    if (run.productIds.every((id) => run.productCounts[String(id)])) {
      const report = completeReviewRunReport(run);
      const saved = await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "report" = ${JSON.stringify(report)}::jsonb, "status" = 'ready', "checkedAt" = NOW(), "lastError" = NULL,
        "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = NOW() WHERE "id" = ${run.id} AND "leaseToken" = ${token}`;
      if (!saved) throw new Error("Counting lease was lost before the report could be saved.");
      return { status: "ready", id: run.id, products: run.productIds.length };
    }
    await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "status" = 'pending', "leaseToken" = NULL, "leaseUntil" = NULL, "lastError" = NULL, "updatedAt" = NOW()
      WHERE "id" = ${run.id} AND "leaseToken" = ${token}`;
    return { status: "counting", id: run.id, completed: Object.keys(run.productCounts).length, total: run.productIds.length };
  } catch (error) {
    const failed = run.attempts + 1 >= 12;
    const message = error instanceof Error ? error.message.slice(0, 500) : "Review counting failed.";
    await prisma.$executeRaw`UPDATE "MerchantReviewReportRun" SET "status" = ${failed ? "failed" : "pending"}, "attempts" = "attempts" + 1,
      "retryAt" = ${new Date(Date.now() + 15 * 60_000)}, "lastError" = ${message}, "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = NOW()
      WHERE "id" = ${run.id} AND "leaseToken" = ${token}`;
    return { status: failed ? "failed" : "retry_pending", id: run.id, error: message };
  }
}

export async function loadSavedReviewRun(companyId: string, range?: ReviewSummaryRange) {
  const rows = range
    ? await prisma.$queryRaw<MerchantReviewReportRun[]>`SELECT * FROM "MerchantReviewReportRun" WHERE "companyId" = ${companyId}
        AND "fromDate" = ${range.from} AND "toDate" = ${range.to} AND "status" = 'ready' ORDER BY "checkedAt" DESC LIMIT 1`
    : await prisma.$queryRaw<MerchantReviewReportRun[]>`SELECT * FROM "MerchantReviewReportRun" WHERE "companyId" = ${companyId}
        AND "status" = 'ready' ORDER BY "toDate" DESC, "checkedAt" DESC LIMIT 1`;
  return rows[0] ?? null;
}
