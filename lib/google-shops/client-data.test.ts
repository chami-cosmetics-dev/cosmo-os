import { afterEach, expect, it, vi } from "vitest";
import { loadEnabledLocations, loadPostSetup, loadReviewPrompt, readJsonResponse } from "./client-data";

afterEach(() => vi.unstubAllGlobals());
const location = { id: "fixture", location_name: "locations/1", account_name: "accounts/2", display_name: "Shop",
  google_email: "shop@example.com", is_enabled: true, address: null, cta_url: null };
const payloads: Record<string, unknown> = {
  "connect/saved": { locations: [location] },
  "connect/cta": { commonCtaUrl: "https://example.com", locations: [location] },
  "posts/prompt": { prompt: "Saved instructions" },
};

it.each([401, 403, 503])("does not convert a location %s into an empty list", async (status) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Cannot load locations" }, { status })));
  await expect(loadEnabledLocations()).rejects.toThrow("Cannot load locations");
});

it.each(["connect/saved", "connect/cta", "posts/prompt"])("does not initialize writable defaults when %s fails", async (endpoint) => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.replace("/api/google-shops/", "");
    return path === endpoint ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json(payloads[path]);
  }));
  await expect(loadPostSetup()).rejects.toThrow("Unavailable");
});

it("accepts a successful empty setup, while preserving loaded prompts and button settings", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.replace("/api/google-shops/", "");
    return Response.json(path === "connect/saved" ? { locations: [] } : payloads[path]);
  }));
  await expect(loadPostSetup()).resolves.toMatchObject({ locations: [], prompt: "Saved instructions", cta: { commonCtaUrl: "https://example.com" } });
});

it("rejects malformed success data and HTML errors instead of supplying settings defaults", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  await expect(loadEnabledLocations()).rejects.toThrow("invalid location data");
  await expect(loadReviewPrompt()).rejects.toThrow("invalid review prompt");
  await expect(readJsonResponse(new Response("<html>Error</html>", { status: 502 }), "Please retry")).rejects.toThrow("Please retry");
});

it("keeps a failed review prompt unavailable and accepts an intentionally empty prompt", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: "Prompt unavailable" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ prompt: "" }));
  vi.stubGlobal("fetch", fetcher);
  await expect(loadReviewPrompt()).rejects.toThrow("Prompt unavailable");
  await expect(loadReviewPrompt()).resolves.toBe("");
});
