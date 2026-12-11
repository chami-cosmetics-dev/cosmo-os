import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSavedDump } from "./dump-download";

afterEach(() => vi.unstubAllGlobals());

describe("fetchSavedDump", () => {
  it("returns the saved copy when the server has one", async () => {
    const res = new Response("a,b\n");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    expect(await fetchSavedDump("/x?source=saved")).toBe(res);
  });

  it("falls back to live on an error status or a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 409 })));
    expect(await fetchSavedDump("/x?source=saved")).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await fetchSavedDump("/x?source=saved")).toBeNull();
  });
});
