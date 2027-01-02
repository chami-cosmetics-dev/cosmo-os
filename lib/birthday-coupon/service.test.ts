import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    companyLocation: {
      findMany: async () => [
        {
          name: "Cosmetics.lk - New Web",
          isMainCompany: true,
          locationReference: null,
          shopifyAdminStoreHandle: "shop",
          erpnextInstance: { baseUrl: "https://cosmetics-lk-01.test", apiKey: "k1", apiSecret: "s1" },
        },
      ],
    },
    erpnextInstance: {
      findMany: async () => [
        { baseUrl: "https://cosmetics-lk-01.test", apiKey: "k1", apiSecret: "s1" },
        { baseUrl: "https://cosmetics-lk-02.test", apiKey: "k2", apiSecret: "s2" },
      ],
    },
    birthdayCoupon: {
      findUnique: async () => db.row,
      findMany: async () => (db.row ? [db.row] : []),
      create: async ({ data }: { data: Record<string, unknown> }) =>
        (db.row = { id: "c1", createdAt: new Date(), sentAt: null, claimedAt: null, shopifyRemovedAt: null, ...data }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        if (db.row?.claimedAt) return { count: 0 };
        Object.assign(db.row!, data);
        return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(db.row!, data),
    },
  },
}));

import { claimBirthdayCoupon, expireBirthdayCoupons, getBirthdayCouponConfig, releaseBirthdayCoupon } from "@/lib/birthday-coupon/service";

const input = { companyId: "co", merchantId: "m1", merchantCode: "MER107", contactId: "ct", phoneTail: "702001342" };

function stubApis(usageLimit: number | null = 1) {
  const state = {
    erp1: [] as Array<Record<string, unknown>>,
    erp2: [] as Array<Record<string, unknown>>,
    shopify: new Set<string>(),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const erp = url.startsWith("https://cosmetics-lk-01.test")
      ? state.erp1
      : url.startsWith("https://cosmetics-lk-02.test")
        ? state.erp2
        : null;
    if (erp) {
      if (url.includes("Pricing%20Rule")) {
        return Response.json({ data: { disable: 0, coupon_code_based: 1, discount_percentage: 20 } });
      }
      if (body) {
        erp.push(body);
        return Response.json({ data: body });
      }
      return new Response("{}", { status: erp.length ? 200 : 404 });
    }
    const { query, variables } = body;
    if (query.includes("discountRedeemCodeBulkAdd")) {
      state.shopify.add(variables.codes[0].code);
      return Response.json({ data: { discountRedeemCodeBulkAdd: { bulkCreation: { id: "b", done: true, failedCount: 0 }, userErrors: [] } } });
    }
    if (query.includes("discountCodeRedeemCodeBulkDelete")) {
      state.shopify.delete(variables.ids[0]);
      return Response.json({ data: { discountCodeRedeemCodeBulkDelete: { userErrors: [] } } });
    }
    const nodes = state.shopify.has(variables.code) ? [{ id: variables.code, code: variables.code }] : [];
    return Response.json({
      data: { codeDiscountNode: { codeDiscount: { status: "ACTIVE", usageLimit, endsAt: null, codes: { nodes } } } },
    });
  });
  return state;
}

describe("birthday coupon service", () => {
  beforeEach(() => {
    db.row = null;
    vi.stubEnv("BIRTHDAY_COUPON_SHOPIFY_DISCOUNT_ID", "123");
    vi.stubEnv("BIRTHDAY_COUPON_ERP_PRICING_RULE", "PRLE-0083");
    vi.stubEnv("BIRTHDAY_COUPON_ERP2_PRICING_RULE", "PRLE-0066");
    vi.stubEnv("SHOPIFY_ADMIN_ACCESS_TOKEN", "t");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("creates one coupon in both ERPs and Shopify and reuses it on retry", async () => {
    const api = stubApis();
    const first = await claimBirthdayCoupon(input);
    expect(api.erp1[0]).toMatchObject({ coupon_name: first.code, coupon_code: first.code, pricing_rule: "PRLE-0083" });
    expect(api.erp2[0]).toMatchObject({ coupon_name: first.code, coupon_code: first.code, pricing_rule: "PRLE-0066" });
    expect(api.shopify.has(first.code)).toBe(true);

    await expect(claimBirthdayCoupon(input)).rejects.toThrow(/already being sent/);

    await releaseBirthdayCoupon(first.id, false);
    const retry = await claimBirthdayCoupon(input);
    expect(retry.code).toBe(first.code);
    expect(api.erp1).toHaveLength(1);
    expect(api.erp2).toHaveLength(1);

    await releaseBirthdayCoupon(first.id, true);
    await expect(claimBirthdayCoupon(input)).rejects.toThrow(/already sent/);

    expect(await expireBirthdayCoupons()).toEqual({ removed: 1, failed: 0 });
    expect(api.shopify.size).toBe(0);
  });

  it("refuses a campaign whose codes can be reused", async () => {
    stubApis(null);
    await expect(claimBirthdayCoupon(input)).rejects.toThrow(/1 use/);
    expect(db.row?.claimedAt).toBeNull();
  });

  it("stays off until both ERP pricing rules are set", () => {
    vi.stubEnv("BIRTHDAY_COUPON_ERP2_PRICING_RULE", "");
    expect(getBirthdayCouponConfig()).toBeNull();
  });
});
