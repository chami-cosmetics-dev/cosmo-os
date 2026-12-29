import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  vault: false,
  heads: vi.fn(),
  users: vi.fn(),
  returns: vi.fn(),
}));

vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => mocks.vault }));
vi.mock("@/lib/merchant-intern", () => ({ getHeadMerchantUserIds: mocks.heads }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: mocks.users },
    orderReturn: { findMany: mocks.returns },
  },
}));

import {
  buildMerchantOrderScope,
  isMerchantScopedViewer,
  loadMerchantOrderScope,
  merchantScopeOwnsOrder,
  scopeOrderReturnWhere,
} from "@/lib/merchant-order-scope";

const coupons = (...codes: string[]) => codes.map((code) => ({ code, amount: "0" }));
const sandali = buildMerchantOrderScope(["MER91-Sandali", "MER115"]);
const imandi = buildMerchantOrderScope(["MER116-Imandi", "WH-5"]);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.vault = false;
});

describe("merchantScopeOwnsOrder", () => {
  it("gives MER and WH orders only to the code owner", () => {
    expect(merchantScopeOwnsOrder(imandi, coupons("MER116 - Imandi"))).toBe(true);
    expect(merchantScopeOwnsOrder(imandi, coupons("WH5"))).toBe(true);
    expect(merchantScopeOwnsOrder(sandali, coupons("MER116"))).toBe(false);
    expect(merchantScopeOwnsOrder(sandali, coupons("MER91"))).toBe(true);
  });

  it("gives DM General and no-MER orders to the DM holder", () => {
    for (const order of [coupons("MER115"), coupons("DM_General"), coupons("FREESP"), [], null]) {
      expect(merchantScopeOwnsOrder(sandali, order)).toBe(true);
      expect(merchantScopeOwnsOrder(imandi, order)).toBe(false);
    }
  });

  it("lets a personal MER code win over a DM code", () => {
    expect(merchantScopeOwnsOrder(sandali, coupons("MER115", "MER116"))).toBe(false);
  });
});

describe("isMerchantScopedViewer", () => {
  it("scopes merchants only", () => {
    expect(isMerchantScopedViewer(["Merchant 01"])).toBe(true);
    expect(isMerchantScopedViewer(["admin", "merchant-level-01"])).toBe(false);
    expect(isMerchantScopedViewer(["store"])).toBe(false);
    mocks.vault = true;
    expect(isMerchantScopedViewer(["merchant-level-01"])).toBe(false);
  });
});

describe("loadMerchantOrderScope", () => {
  it("includes head merchant codes for interns", async () => {
    mocks.heads.mockResolvedValue(["head"]);
    mocks.users.mockResolvedValue([
      { couponCodes: [], wholesaleCouponCodes: [] },
      { couponCodes: ["MER115"], wholesaleCouponCodes: ["WH2"] },
    ]);
    const scope = await loadMerchantOrderScope("c1", "intern", ["merchant-level-01"]);
    expect(mocks.users.mock.calls[0][0].where).toEqual({
      companyId: "c1",
      id: { in: ["intern", "head"] },
    });
    expect(scope).toEqual({ codes: new Set(["WH2"]), hasDm: true });
  });
});

describe("scopeOrderReturnWhere", () => {
  it("keeps only owned returns up to the limit", async () => {
    mocks.returns.mockResolvedValue([
      { id: "a", order: { discountCodes: coupons("MER91") } },
      { id: "b", order: { discountCodes: coupons("MER116") } },
      { id: "c", order: { discountCodes: coupons("MER116") } },
    ]);
    expect(await scopeOrderReturnWhere({ companyId: "c1" }, imandi, 1)).toEqual({
      AND: [{ companyId: "c1" }, { id: { in: ["b"] } }],
    });
    expect(await scopeOrderReturnWhere({ companyId: "c1" }, null)).toEqual({ companyId: "c1" });
  });
});
