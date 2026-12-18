import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { metaConfig } from "@/lib/meta-ads/config";
import { MetaClient } from "@/lib/meta-ads/client";
import { reportInput } from "@/lib/meta-ads/validation";
import { retrieveReport } from "@/lib/meta-ads/report";
import { buildMetaWorkbook } from "@/lib/meta-ads/workbook";
import { populateCatalogPrices } from "@/lib/meta-ads/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
async function authorize(generate: boolean) {
  if (isVaultOsDeployment()) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const auth = await requirePermission(generate ? "reports.meta_ads.generate" : "reports.meta_ads.read");
  if (!auth.ok) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  try { return { config: metaConfig(), companyId: auth.context.user.companyId }; }
  catch (e) { return { error: NextResponse.json({ error: e instanceof Error ? e.message : "Meta configuration is unavailable" }, { status: 400 }) }; }
}
export async function GET() {
  const auth = await authorize(false);
  if (auth.error) return auth.error;
  return NextResponse.json({ accounts: auth.config!.accounts }, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  const auth = await authorize(true);
  if (auth.error) return auth.error;
  const parsed = reportInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid report options" }, { status: 400 });
  if (!auth.config!.accounts.includes(parsed.data.account)) return NextResponse.json({ error: "Advertising account is not authorised" }, { status: 403 });
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(270000)]);
  const encoder = new TextEncoder();
  let stopped = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(output) {
      const send = (event: object) => { if (!stopped && !request.signal.aborted) output.enqueue(encoder.encode(JSON.stringify(event) + "\n")); };
      const heartbeat = setInterval(() => send({ type: "heartbeat" }), 10000);
      try {
        const client = new MetaClient(auth.config!, signal);
        const data = await retrieveReport(client, parsed.data, (percent, message) => send({ type: "progress", percent, message }));
        send({ type: "progress", percent: 90, message: "Matching Shopify product prices" });
        await populateCatalogPrices(data, client, auth.companyId, signal);
        send({ type: "progress", percent: 92, message: "Building the Excel workbook" });
        const buffer = await buildMetaWorkbook(data);
        signal.throwIfAborted();
        send({ type: "complete", filename: `Meta Ads Report ${parsed.data.from} to ${parsed.data.to}.xlsx`, file: Buffer.from(buffer).toString("base64"), warnings: data.warnings });
      } catch (e) {
        const message = signal.aborted ? "Report generation timed out or was cancelled. Try a smaller reporting period." : e instanceof Error ? e.message : "Could not generate the Meta Ads report.";
        const safe = message.split(auth.config!.token).join("[redacted]").split(process.env.META_APP_SECRET || "\u0000").join("[redacted]");
        send({ type: "error", message: safe });
      } finally { clearInterval(heartbeat); if (!stopped) { stopped = true; output.close(); } }
    },
    cancel() { stopped = true; controller.abort(); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
