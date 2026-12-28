import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/google-shops/[...path]/route";
import { checkAge, verifyImage, validateImage, upload } from "./images";
import { reserve } from "./budget";
import { scan } from "./scans";
import { google, resolveLocation } from "./google";
import { publish } from "./business";

const f = vi.hoisted(() => ({
  vault: vi.fn(() => false),
  auth: vi.fn(),
  create: vi.fn(),
  updated: vi.fn(),
  refund: vi.fn(),
  find: vi.fn(),
  save: vi.fn(),
  shops: vi.fn(),
  image: vi.fn(),
  track: vi.fn(),
  oldImages: vi.fn(),
  destroy: vi.fn(),
  remove: vi.fn(),
  stream: vi.fn(),
}));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: f.vault }));
vi.mock("cloudinary", () => ({ v2: { uploader: { destroy: f.destroy, upload_stream: f.stream } } }));
vi.mock("@/lib/rbac", () => ({ requireAnyPermission: f.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    googleShopBudget: { upsert: vi.fn(), updateMany: f.updated, update: f.refund },
    googleShopScan: { create: f.create },
    googleShopLocation: { findMany: f.shops },
    googleShopConnection: { findUniqueOrThrow: f.find, updateMany: f.save },
    googleShopImage: { findUnique: f.image, create: f.track, findMany: f.oldImages, deleteMany: f.remove },
  },
}));
const http = vi.fn();
const email = "shop@example.com";
const shop = {
  id: "x",
  connection: { googleEmail: email },
  locationName: "locations/23",
  accountName: "accounts/12",
  isEnabled: true,
};
beforeEach(() => {
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "fixture");
  vi.stubEnv("GOOGLE_CLIENT_ID", "client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("GOOGLE_REDIRECT_URI", "https://example.org/api/google-shops/auth/callback");
  vi.stubGlobal("fetch", http);
  f.shops.mockResolvedValue([shop]);
  f.updated.mockResolvedValue({ count: 1 });
  f.find.mockResolvedValue({
    id: "1",
    oauthClientId: "client",
    status: "CONNECTED",
    refreshToken: "refresh",
    updatedAt: new Date(0),
  });
  f.save.mockResolvedValue({ count: 1 });
  f.auth.mockResolvedValue({ ok: true, context: { user: { id: "user" } } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const route = (path: string) => ({ params: Promise.resolve({ path: path.split("/") }) });
const url = "https://example.org/api/google-shops/";
describe("Google shops access", () => {
  it("rejects Vault and unauthorized writes before provider calls", async () => {
    f.vault.mockReturnValueOnce(true);
    expect((await GET(new NextRequest(url + "reviews"), route("reviews"))).status).toBe(404);
    expect(f.auth).not.toHaveBeenCalled();
    f.auth.mockResolvedValueOnce({ ok: false, status: 403, error: "Permission denied" });
    const res = await POST(new NextRequest(url + "posts", { method: "POST" }), route("posts"));
    expect(res.status).toBe(403);
    expect(f.auth).toHaveBeenCalledWith(["google_shops.manage"]);
    expect(http).not.toHaveBeenCalled();
  });
  it("rejects a callback with another user's state", async () => {
    const req = new NextRequest(url + "auth/callback?state=abc&code=test", {
      headers: { cookie: "cosmo-shop-state=other.abc" },
    });
    expect((await GET(req, route("auth/callback"))).status).toBe(403);
    expect(http).not.toHaveBeenCalled();
  });
  it("returns a cancelled OAuth flow to Google shops Connect", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.org");
    const req = new NextRequest(url + "auth/callback?state=abc&error=access_denied", {
      headers: { cookie: "cosmo-shop-state=user.abc" },
    });
    const res = await GET(req, route("auth/callback"));
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/dashboard/google-shops/connect");
    expect(location.searchParams.get("error")).toBe("Google sign-in was cancelled.");
    expect(http).not.toHaveBeenCalled();
  });
  it("refuses unrelated account paths and forged emails", async () => {
    await expect(resolveLocation("accounts/1/locations/23/reviews/r", email)).rejects.toMatchObject({
      status: 403,
    });
    await expect(resolveLocation("locations/23", "other@example.com")).rejects.toMatchObject({ status: 403 });
  });
  it("refreshes the saved connection before publishing an offer", async () => {
    http
      .mockResolvedValueOnce(Response.json({ access_token: "fresh", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ name: "created" }));
    const date = { year: 2030, month: 1, day: 1 };
    const result = await publish({
      email,
      locationName: "locations/23",
      topicType: "OFFER",
      summaryText: "An offer",
      ctaActionType: "NONE",
      eventData: { title: "Offer", startDate: date, endDate: date },
    });
    expect(result.apiResponse.name).toBe("created");
    expect(f.save.mock.calls[0][0].data.accessToken).toBe("fresh");
    expect(http.mock.calls[1][0]).toMatch(/accounts\/12\/locations\/23\/localPosts$/);
    expect(http.mock.calls[1][1].headers.Authorization).toBe("Bearer fresh");
  });
  it("invalidates revoked connections without deleting saved locations", async () => {
    http.mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }));
    await expect(google(email, "https://example.org")).rejects.toMatchObject({ status: 401 });
    expect(f.save.mock.calls[0][0].data).toMatchObject({ status: "RECONNECT_REQUIRED", refreshToken: null });
  });
});
describe("scans and limits", () => {
  it.each(["interrupted body", "invalid JSON", "invalid payload"])("preserves completed points and counts every request after %s", async (failure) => {
    const center = { lat: 6.9, lng: 79.8 };
    http.mockResolvedValueOnce(Response.json({ places: [{ id: "target" }] }));
    if (failure === "interrupted body") {
      http.mockResolvedValueOnce({ ok: true, json: async () => { throw new DOMException("Body interrupted", "AbortError"); } });
    } else {
      http.mockResolvedValueOnce(failure === "invalid JSON" ? new Response("{broken") : Response.json({ places: [null] }));
    }
    http.mockResolvedValueOnce(Response.json({ places: [{ id: "other" }] }));
    f.create.mockResolvedValueOnce({ id: "partial" });
    const result = await scan({
      targetPlaceId: "target", businessName: "Cosmetics", keyword: "makeup", center,
      gridSize: 3, spacingKm: 1, customGrid: [center, center, center], rankOnly: false,
    }, new AbortController().signal);
    expect(result).toMatchObject({ id: "partial", warning: expect.stringContaining("saved") });
    const points = f.create.mock.calls[0][0].data.gridPoints;
    expect(points[0]).toMatchObject({ rank: 1, status: "ok", apiAttempts: 1 });
    expect(points[1]).toMatchObject({ rank: null, status: "api_error", errorType: "invalid_response", apiAttempts: 1 });
    expect(points[2]).toMatchObject({ rank: 21, status: "ok", apiAttempts: 1 });
    expect(http).toHaveBeenCalledTimes(3);
    expect(f.refund).not.toHaveBeenCalled();
  });

  it("refunds only unrequested points when cancellation follows a body-read failure", async () => {
    const controller = new AbortController();
    const center = { lat: 6.9, lng: 79.8 };
    http.mockResolvedValueOnce(Response.json({ places: [{ id: "target" }] }));
    http.mockResolvedValueOnce({ ok: true, json: async () => {
      controller.abort();
      throw new DOMException("Body interrupted", "AbortError");
    } });
    f.create.mockResolvedValueOnce({ id: "partial" });
    await scan({ targetPlaceId: "target", businessName: "Shop", keyword: "shop", center,
      gridSize: 3, spacingKm: 1, customGrid: [center, center, center], rankOnly: false }, controller.signal);
    const points = f.create.mock.calls[0][0].data.gridPoints;
    expect(points[0].rank).toBe(1);
    expect(points[1]).toMatchObject({ errorType: "invalid_response", apiAttempts: 1 });
    expect(points[2]).toMatchObject({ errorType: "not_requested", apiAttempts: 0 });
    expect(http).toHaveBeenCalledTimes(2);
    expect(f.refund).toHaveBeenCalledWith(expect.objectContaining({ data: { textSearchCalls: { decrement: 1 } } }));
  });

  it.each(["rate limit", "cancellation"])("saves completed points after %s and refunds only unrequested calls", async (stop) => {
    const controller = new AbortController();
    const center = { lat: 6.9, lng: 79.8 };
    const points = [center, { lat: 6.91, lng: 79.8 }, { lat: 6.92, lng: 79.8 }];
    http.mockImplementationOnce(async () => {
      if (stop === "cancellation") controller.abort();
      return Response.json({ places: [{ id: "target" }] });
    });
    if (stop === "rate limit")
      http.mockResolvedValueOnce(Response.json({ error: { message: "Quota exceeded" } }, { status: 429 }));
    f.create.mockResolvedValueOnce({ id: "partial-scan" });
    const saved = await scan({
      targetPlaceId: "target", businessName: "Cosmetics", keyword: "makeup", center,
      gridSize: 3, spacingKm: 1, customGrid: points, rankOnly: false,
    }, controller.signal);
    expect(saved).toMatchObject({ id: "partial-scan", warning: expect.stringContaining("saved") });
    const data = f.create.mock.calls[0][0].data;
    expect(data.gridPoints).toHaveLength(3);
    expect(data.gridPoints[0]).toMatchObject({ ...center, rank: 1, status: "ok" });
    expect(data.gridPoints[2]).toMatchObject({ rank: null, errorType: "not_requested", apiAttempts: 0 });
    expect(data.avgRank).toBe(1);
    expect(data.top3Pct).toBe(100);
    expect(http).toHaveBeenCalledTimes(stop === "rate limit" ? 2 : 1);
    expect(f.refund).toHaveBeenCalledWith(expect.objectContaining({
      data: { textSearchCalls: { decrement: stop === "rate limit" ? 1 : 2 } },
    }));
    if (stop === "rate limit") expect(data.gridPoints[1].errorType).toBe("rate_limited");
  });
  it("admits only one contender for the final monthly call", async () => {
    let used = 4999;
    f.updated.mockImplementation(({ where, data }) => {
      if (used > where.textSearchCalls.lte) return { count: 0 };
      used += data.textSearchCalls.increment;
      return { count: 1 };
    });
    const results = await Promise.allSettled([reserve("textSearchCalls", 1), reserve("textSearchCalls", 1)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(used).toBe(5000);
  });
  it.each([
    [[{ id: "other", displayName: { text: "Cosmetics" } }, { id: "target" }], 2],
    [[{ id: "alt", displayName: { text: "Cosmetics" } }], 1],
    [[{ id: "other" }], 21],
    [[], null],
  ] as const)("ranks Places results %j", async (places, rank) => {
    http.mockResolvedValueOnce(Response.json({ places }));
    const center = { lat: 6.9, lng: 79.8 };
    await scan(
      {
        targetPlaceId: "target",
        businessName: "Cosmetics",
        keyword: "makeup",
        center,
        gridSize: 3,
        spacingKm: 1,
        customGrid: [center],
        rankOnly: false,
      },
      new AbortController().signal,
    );
    expect(f.create.mock.calls[0][0].data.avgRank).toBe(rank);
  });
});
it("enforces image origin, actual content, age and the six-day publication window", async () => {
  const uploaded = new Date("2026-01-01T00:00:00Z");
  expect(() => checkAge(uploaded, "2026-01-07T00:00:00Z", +uploaded)).not.toThrow();
  expect(() => checkAge(uploaded, "2026-01-07T00:00:01Z", +uploaded)).toThrow();
  expect(() => checkAge(uploaded, null, +uploaded + 7 * 86400000)).toThrow();
  await expect(verifyImage("https://example.org/x.jpg")).rejects.toThrow();
  await expect(validateImage(Buffer.from("bogus"), "image/jpeg")).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});

it("paginates enabled reviews and returns only the selected Colombo day", async () => {
  f.find.mockResolvedValue({
    status: "CONNECTED",
    accessToken: "fixture",
    tokenExpiryAt: new Date(Date.now() + 600000),
    refreshToken: "refresh",
    oauthClientId: "client",
  });
  http.mockResolvedValueOnce(
    Response.json({ reviews: [{ name: "old", createTime: "2026-01-01T18:29:59Z" }], nextPageToken: "two" }),
  );
  http.mockResolvedValueOnce(
    Response.json({ reviews: [{ name: "included", createTime: "2026-01-01T18:30:00Z" }] }),
  );
  const res = await GET(
    new NextRequest(url + "reviews?startDate=2026-01-02&endDate=2026-01-02"),
    route("reviews"),
  );
  expect((await res.json()).reviews.map((r: { name: string }) => r.name)).toEqual(["included"]);
  expect(http.mock.calls[1][0]).toContain("pageToken=two");
});

it("tracks new images, retains failed deletions, and removes orphans after a failed write", async () => {
  vi.stubEnv("CLOUDINARY_URL", "fixture");
  const prefix = "cosmo-os/google-shops/posts/";
  const bytes = await (
    await import("sharp")
  )
    .default({ create: { width: 1, height: 1, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "test.png");
  const req = () => new Request(url + "post-images", { method: "POST", body: form });
  f.stream.mockImplementation((options, done) => ({
    end: () => done(null, { secure_url: "https://res.cloudinary.com/test", public_id: prefix + "new" }),
  }));
  f.oldImages.mockResolvedValue([
    { id: "old", cloudinaryPublicId: prefix + "old" },
    { id: "retry", cloudinaryPublicId: prefix + "retry" },
    { id: "other", cloudinaryPublicId: "unrelated" },
  ]);
  f.destroy.mockResolvedValueOnce({ result: "not found" }).mockRejectedValueOnce(new Error("retry"));
  await upload(req());
  expect(f.oldImages.mock.calls[0][0]).toMatchObject({
    take: 100,
    where: { cloudinaryPublicId: { startsWith: prefix } },
  });
  expect(f.destroy).toHaveBeenCalledTimes(2);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith({ where: { id: "old" } });
  f.track.mockRejectedValueOnce(new Error("write failed"));
  await expect(upload(req())).rejects.toThrow("write failed");
  expect(f.destroy).toHaveBeenLastCalledWith(prefix + "new", { invalidate: true });
});
