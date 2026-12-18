import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), order: vi.fn(), review: vi.fn(), query: vi.fn(), vault: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/prisma", () => ({ prisma: { order: { findFirst: mocks.order }, $queryRaw: mocks.query } }));
vi.mock("@/lib/audit-log", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@/lib/merchant-order-reviews", () => ({ getMerchantOrderReview: mocks.review, saveMerchantOrderReview: vi.fn() }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
import { GET } from "@/app/api/admin/merchant-reviews/orders/[id]/route";

const orderId = "cl123456789012345678901234";
const get = () => GET(new NextRequest("https://cosmo.test/order"), { params: Promise.resolve({ id: orderId }) });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue({ ok: true, context: { user: { id: "actor", companyId: "company" } } });
  mocks.order.mockResolvedValue({ id: orderId, totalPrice: 100, createdAt: new Date("2026-12-14T00:00:00Z"),
    lineItems: ["a", "b", "c"].map((id) => ({ id, productItem: { productTitle: id, sku: id, variantTitle: null }, quantity: 1, price: 10 })) });
  mocks.review.mockResolvedValue(null);
  mocks.query.mockResolvedValue([{ lineItemId: "a", status: "submitted", reviewId: "10", claimedBy: "Semini" },
    { lineItemId: "b", status: "claimed", reviewId: "11", claimedBy: "Naduni" }]);
});

describe("Persisted item review statuses in order details", () => {
  it("attaches each saved status to its own invoice item in a single scoped query", async () => {
    const data = await (await get()).json();
    expect(data.order.lineItems.map((item: { trustShopReview: unknown }) => item.trustShopReview)).toEqual([
      { status: "submitted", reviewId: "10", claimedBy: "Semini" },
      { status: "claimed", reviewId: "11", claimedBy: "Naduni" }, null,
    ]);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls[0]).toContain("company");
    expect(mocks.query.mock.calls[0]).toContain(orderId);
    expect(mocks.query.mock.calls[0][0].join("")).toContain('c."lineItemId" IS NOT NULL');
  });

  it("loads saved TrustShop records in Vault", async () => {
    mocks.vault.mockReturnValue(true);
    const data = await (await get()).json();
    expect(mocks.query).toHaveBeenCalled();
    expect(data.order.lineItems.some((item: { trustShopReview: unknown }) => item.trustShopReview !== null)).toBe(true);
  });

  it("does not expose review statuses for an inaccessible order", async () => {
    mocks.order.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("requires review permission before querying statuses", async () => {
    mocks.permission.mockResolvedValue({ ok: false, error: "Forbidden", status: 403 });
    expect((await get()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
