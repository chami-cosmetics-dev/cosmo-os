import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), dispatch: vi.fn(), act: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { priceUpdateDispatch: { findFirst: mocks.dispatch } } }));
vi.mock("./access", () => ({ priceUpdateAccess: mocks.access }));
vi.mock("./workflow", () => ({ actOnPriceUpdate: mocks.act }));
import { POST } from "@/app/api/admin/sticker-batches/[id]/printed/route";
const batchId = "cl123456789012345678901234";
const post = (id = batchId) => POST(new Request("http://localhost/printed", { method: "POST" }), { params: Promise.resolve({ id }) });
beforeEach(() => {
    vi.resetAllMocks();
    mocks.access.mockResolvedValue({ companyId: "company", permissions: { stores: true } });
    mocks.dispatch.mockResolvedValue({ id: "dispatch", task: { item: { requestId: "request" } } });
});
it("records printing through the existing workflow using a company-scoped linked batch", async () => {
    expect((await post()).status).toBe(200);
    expect(mocks.dispatch.mock.calls[0][0].where).toEqual({ batchId, task: { item: { request: { companyId: "company" } } } });
    expect(mocks.act).toHaveBeenCalledWith(expect.anything(), "request", { action: "printed", dispatchId: "dispatch", note: "" });
});
it("rejects users without Stores permission", async () => {
    mocks.access.mockResolvedValue({ permissions: { stores: false } });
    expect((await post()).status).toBe(403);
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.act).not.toHaveBeenCalled();
});
it("rejects missing or foreign linked batches", async () => {
    mocks.dispatch.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    expect(mocks.act).not.toHaveBeenCalled();
});
it("rejects invalid batch IDs", async () => {
    expect((await post("bad")).status).toBe(400);
    expect(mocks.dispatch).not.toHaveBeenCalled();
});
it("returns workflow failures instead of reporting success", async () => {
    mocks.act.mockRejectedValue(new Error("Request is not active"));
    expect((await post()).status).toBe(409);
});
