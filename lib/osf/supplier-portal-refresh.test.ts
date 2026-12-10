import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createOsfRefreshHandler } from "./supplier-portal-refresh";

const token = "a".repeat(40);
const config = JSON.stringify({
  portal_1: {
    purpose: "osf:refresh",
    companyId: "cosmo_1",
    tokenHash: createHash("sha256").update(token).digest("hex"),
    expiresAt: "2027-01-01T00:00:00.000Z",
  },
});

function call(headers: Record<string, string>, now = Date.parse("2026-12-10T00:00:00Z")) {
  const run = vi.fn(async () => {});
  const tasks: Array<() => Promise<void>> = [];
  const handle = createOsfRefreshHandler({
    config: () => config,
    run,
    defer: (task) => tasks.push(task),
    now: () => now,
  });
  return { run, tasks, response: handle(new Request("https://cosmo.test", { method: "POST", headers })) };
}

const good = { authorization: `Bearer ${token}`, "x-portal-company-id": "portal_1" };

describe("createOsfRefreshHandler", () => {
  it("starts the send for the bound Cosmo company only", async () => {
    const { response, tasks, run } = call(good);
    expect((await response).status).toBe(202);
    await tasks[0]!();
    expect(run).toHaveBeenCalledWith("cosmo_1");
  });

  it.each([
    ["wrong token", { ...good, authorization: `Bearer ${"b".repeat(40)}` }, undefined],
    ["unknown company", { ...good, "x-portal-company-id": "portal_2" }, undefined],
    ["expired binding", good, Date.parse("2027-02-01T00:00:00Z")],
  ])("rejects %s without running", async (_name, headers, now) => {
    const { response, tasks } = call(headers, now);
    expect((await response).status).toBe(401);
    expect(tasks).toHaveLength(0);
  });
});
