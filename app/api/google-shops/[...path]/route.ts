import { NextRequest, NextResponse } from "next/server";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { requireAnyPermission } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { z } from "@/lib/validation";
import { authorize, locations, distinctLocations, ShopError } from "@/lib/google-shops/google";
import { connections, reports, settings } from "@/lib/google-shops/settings";
import { budget } from "@/lib/google-shops/budget";
import { places, scan } from "@/lib/google-shops/scans";
import { changePost, listPosts, performance, publish } from "@/lib/google-shops/business";
import { generatePost, reply } from "@/lib/google-shops/gemini";
import { upload } from "@/lib/google-shops/images";
import { list as reviews } from "@/lib/google-shops/reviews";
import { list as counter } from "@/lib/google-shops/review-counter";

export const runtime = "nodejs";
export const maxDuration = 300;
const read = ["google_shops.read", "google_shops.manage"];
const manage = ["google_shops.manage"];
const connect = ["settings.google_shops"];
const permissions = new Map<string, string[]>();
for (const path of ["auth", "auth/callback", "connections"]) permissions.set("GET " + path, connect);
for (const method of ["POST", "PATCH", "DELETE"]) permissions.set(method + " connections", connect);
for (const path of [
  "connect/saved",
  "reviews",
  "posts",
  "performance",
  "review-counter",
  "review-counter-settings",
  "review-reports",
  "review-reports/:id",
  "posts/prompt",
  "reviews/prompt",
  "scans",
  "scans/:id",
  "budget",
])
  permissions.set("GET " + path, read);
for (const path of [
  "scan",
  "post-images",
  "posts",
  "posts/generate-from-image",
  "reviews/generate",
  "reviews/post",
  "reviews/reply",
  "review-reports",
])
  permissions.set("POST " + path, manage);
for (const path of [
  "posts",
  "review-counter-settings",
  "review-reports/:id",
  "posts/prompt",
  "reviews/prompt",
])
  permissions.set("PATCH " + path, manage);
for (const path of ["posts", "review-reports/:id", "scans", "scans/:id"])
  permissions.set("DELETE " + path, manage);
permissions.set("GET places", manage);
permissions.set("GET connect/cta", [...read, ...connect]);
permissions.set("PATCH connect/cta", [...manage, ...connect]);

// Imported scans and reports retain their original IDs.
const sourceId = z.string().regex(/^[\w-]{1,150}$/);
async function handle(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try {
    if (isVaultOsDeployment()) throw new ShopError("Not found", 404);
    const { path } = await context.params;
    const method = req.method;
    const id =
      path.length === 2 && ["scans", "review-reports"].includes(path[0])
        ? sourceId.parse(path[1])
        : undefined;
    const route = id ? path[0] + "/:id" : path.join("/");
    const permission = permissions.get(method + " " + route);
    if (!permission) throw new ShopError("Not found", 404);
    const auth = await requireAnyPermission(permission);
    if (!auth.ok) throw new ShopError(auth.error, auth.status);
    const query = req.nextUrl.searchParams;
    if (route === "auth" || route === "auth/callback")
      return await authorize(req, auth.context.user!.id, route === "auth/callback");
    if (route === "post-images") return NextResponse.json(await upload(req));
    const limit = route === "posts/generate-from-image" ? 15000000 : 5000000;
    if (Number(req.headers.get("content-length")) > limit) throw new ShopError("Request too large.", 413);
    const body =
      method === "GET" || !req.body
        ? undefined
        : await req.json().catch(() => {
            throw new ShopError("Invalid JSON.");
          });
    const json = NextResponse.json;
    switch (route) {
      case "connections":
        return json(await connections(method, query, body));
      case "connect/saved":
        return json({
          locations: query.get("distinct") === "1" ? await distinctLocations() : await locations(),
        });
      case "connect/cta":
      case "review-counter-settings":
      case "posts/prompt":
      case "reviews/prompt":
        return json(await settings(route, method, body));
      case "review-reports":
      case "review-reports/:id":
        return json(await reports(method, id, body));
      case "reviews":
      case "review-counter": {
        const start = z.iso
          .date()
          .optional()
          .parse(query.get("startDate") || undefined);
        const end = z.iso
          .date()
          .optional()
          .parse(query.get("endDate") || undefined);
        if (start && end && start > end) throw new ShopError("Invalid date range.");
        return await (route === "reviews" ? reviews(req) : counter(req));
      }
      case "reviews/generate":
      case "reviews/post":
      case "reviews/reply":
        return json(await reply(route, body));
      case "posts/generate-from-image":
        return json(await generatePost(body));
      case "posts":
        return json(
          await (method === "GET"
            ? listPosts()
            : method === "POST"
              ? publish(body)
              : changePost(body, method)),
        );
      case "performance":
        return json(await performance(query));
      case "budget":
        return json(await budget());
      case "places":
        return json(await places(query));
      case "scan":
        return json({ scan: await scan(body, req.signal) });
      case "scans/:id":
        return json(
          method === "DELETE"
            ? await prisma.googleShopScan.delete({ where: { id }, select: { id: true } })
            : await prisma.googleShopScan.findUniqueOrThrow({ where: { id } }),
        );
      case "scans": {
        if (method === "GET")
          return json(
            await prisma.googleShopScan.findMany({
              orderBy: { createdAt: "desc" },
              omit: { gridPoints: true, competitors: true },
            }),
          );
        const { ids } = z.object({ ids: z.array(sourceId).min(1).max(1000) }).parse(body);
        return json(await prisma.googleShopScan.deleteMany({ where: { id: { in: ids } } }));
      }
      default:
        throw new ShopError("Not found", 404);
    }
  } catch (e) {
    if (e instanceof z.ZodError)
      return NextResponse.json({ error: e.issues[0]?.message || "Invalid input." }, { status: 400 });
    if (e instanceof ShopError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e && typeof e === "object" && "code" in e && e.code === "P2025")
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    return NextResponse.json(
      { error: "Google shops is unavailable. Check the database and service configuration." },
      { status: 500 },
    );
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
