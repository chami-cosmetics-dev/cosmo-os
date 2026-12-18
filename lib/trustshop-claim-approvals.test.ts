import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), vault: vi.fn(), query: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.auth }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.query } }));
vi.mock("@/lib/trustshop-order-completion", () => ({ completeTrustShopOrderReview: mocks.complete }));
import { GET, POST } from "@/app/api/admin/merchant-reviews/claim-approvals/route";
const id = "11111111-1111-4111-8111-111111111111";
const get = () => new NextRequest("https://cosmo.test/api/admin/merchant-reviews/claim-approvals");
const post = (decision = "approve") => new NextRequest(get().url, { method: "POST", body: JSON.stringify({ id, decision, reason: "Customer confirmed the name difference" }) });
beforeEach(() => {
  vi.resetAllMocks(); mocks.auth.mockResolvedValue({ ok: true, context: { user: { id: "approver", companyId: "company" } } });
  mocks.query.mockResolvedValueOnce([{ merchantUserId: "merchant", status: "pending_approval" }]).mockResolvedValueOnce([{ orderId: "order", lineItemId: "item", merchantUserId: "merchant" }]);
});
describe("Claim approvals", () => {
  it("requires approval permission and rejects unauthorized access before database queries", async () => {
    mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    expect((await POST(post()))?.status).toBe(403); expect((await GET(get()))?.status).toBe(403);
    expect(mocks.auth).toHaveBeenCalledWith("merchant_reviews.approve_claims"); expect(mocks.query).not.toHaveBeenCalled();
  });
  it("allows Vault approvals with the separate approval permission", async () => {
    mocks.vault.mockReturnValue(true);
    expect((await POST(post()))?.status).toBe(200);
    expect(mocks.auth).toHaveBeenCalledWith("merchant_reviews.approve_claims");
    expect(mocks.complete).toHaveBeenCalledWith("company", "order", "merchant");
  });
  it("accepts a pending claim atomically and checks invoice completion", async () => {
    expect((await POST(post()))?.status).toBe(200);
    expect(mocks.complete).toHaveBeenCalledWith("company", "order", "merchant");
    const update = mocks.query.mock.calls[1];
    expect(update).toContain("company"); expect(update).toContain("approver"); expect(update).toContain("claimed");
    expect(update[0].join("")).toContain('c."status" = \'pending_approval\'');
  });
  it("rejects without completing the order and preserves the decision note", async () => {
    const response = await POST(post("reject"));
    expect(await response!.json()).toMatchObject({ status: "rejected" });
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls[1]).toContain("Customer confirmed the name difference");
    expect(mocks.query.mock.calls[1]).toContain(null);
  });
  it("approves a manual SKU without marking invoice items complete", async () => {
    mocks.query.mockReset().mockResolvedValueOnce([{ merchantUserId: "merchant", status: "pending_approval" }])
      .mockResolvedValueOnce([{ orderId: "order", lineItemId: null, merchantUserId: "merchant" }]);
    expect((await POST(post()))?.status).toBe(200);
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("prevents self approval and self rejection", async () => {
    mocks.query.mockReset().mockResolvedValue([{ merchantUserId: "approver", status: "pending_approval" }]);
    expect((await POST(post()))?.status).toBe(403);
    expect((await POST(post("reject")))?.status).toBe(403);
    expect(mocks.complete).not.toHaveBeenCalled(); expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it("does not decide another company's claim", async () => {
    mocks.query.mockReset().mockResolvedValue([]);
    expect((await POST(post()))?.status).toBe(404);
    expect(mocks.query.mock.calls[0]).toContain("company"); expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("does not repeat a concurrent or already decided claim", async () => {
    mocks.query.mockReset().mockResolvedValueOnce([{ merchantUserId: "merchant", status: "pending_approval" }]).mockResolvedValueOnce([]);
    expect((await POST(post()))?.status).toBe(409); expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("keeps confirmed approval successful when the order status update fails", async () => {
    mocks.complete.mockRejectedValue(new Error("offline"));
    const response = await POST(post());
    expect(response?.status).toBe(200); expect((await response!.json()).orderReviewWarning).toContain("Claim approved");
  });
  it("paginates company-scoped pending claims and disables decisions on own claims", async () => {
    mocks.query.mockReset().mockResolvedValue([{ id, merchantUserId: "approver", status: "pending_approval" }]);
    const response = await GET(get());
    expect((await response!.json()).requests[0].canDecide).toBe(false);
    expect(mocks.query.mock.calls[0]).toContain("company");
    expect(mocks.query.mock.calls[0][0].join("")).toContain("LIMIT 51");
  });
});
