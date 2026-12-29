import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    shopifyAbandonedCheckout: {
      findUnique: mocks.findUnique,
      update: mocks.update,
      updateMany: mocks.updateMany,
      fields: { abandonedAt: "abandonedAt-ref" },
    },
    companyAbandonedCheckoutSync: { upsert: vi.fn() },
  },
}));
vi.mock("@/lib/abandoned-checkout-dedupe", () => ({ refreshCheckoutDedupeFields: vi.fn() }));
vi.mock("@/lib/abandoned-checkout-staff-block", () => ({
  loadCompanyStaffEmails: vi.fn(async () => new Set<string>()),
  isBlockedAbandonedCheckoutEmail: vi.fn(() => false),
}));

import {
  resetStaleAbandonedCheckoutFollowUps,
  staleFollowUpReset,
} from "@/lib/abandoned-checkout-stale-follow-up";
import { upsertAbandonedCheckoutFromWebhook } from "@/lib/shopify-abandoned-checkout-webhook";
import { shopifyCheckoutWebhookSchema } from "@/lib/validation/shopify-checkout";

const followedUpAt = new Date("2026-08-13T03:56:44Z");
const existing = {
  followUpStatus: "follow_up",
  customerResponse: null,
  remark: "call later",
  abandonedAt: new Date("2026-08-12T00:00:00Z"),
  lastFollowUpAt: followedUpAt,
  shopifyRecoveredAt: null,
  customerName: "Buyer",
  customerEmail: "buyer@example.com",
  customerPhone: "0771234567",
  billingAddressText: null,
  shippingAddressText: null,
};

const sendWebhook = (createdAt?: string) =>
  upsertAbandonedCheckoutFromWebhook({
    companyId: "c1",
    companyLocationId: "l1",
    shopifyAdminStoreHandle: "store",
    shopifyShopName: null,
    topic: "checkouts/update",
    data: shopifyCheckoutWebhookSchema.parse({
      token: "tok",
      email: "buyer@example.com",
      phone: "0771234567",
      created_at: createdAt,
    }),
  });

describe("stale abandoned checkout follow-up", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockReset();
    mocks.findUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce(null);
  });

  it("keeps follow-ups saved after the abandoned time", () => {
    expect(staleFollowUpReset(followedUpAt, existing.abandonedAt, false)).toEqual({});
    expect(staleFollowUpReset(null, existing.abandonedAt, false)).toEqual({});
  });

  it("keeps a recovered checkout closed while clearing the old follow-up", () => {
    expect(staleFollowUpReset(followedUpAt, new Date("2026-12-20T00:00:00Z"), true)).toMatchObject({
      followUpStatus: "closed",
      customerResponse: "recovered_sale",
      remark: null,
      lastFollowUpAt: null,
      lastFollowUpById: null,
    });
  });

  it("resets to pending when a webhook brings a newer abandoned time", async () => {
    await sendWebhook("2026-12-19T19:24:01Z");
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      followUpStatus: "pending",
      customerResponse: null,
      remark: null,
      abandonmentReason: null,
      lastFollowUpAt: null,
      lastFollowUpById: null,
    });
  });

  it("keeps the stored abandoned time and follow-up when created_at is missing", async () => {
    await sendWebhook();
    const data = mocks.update.mock.calls[0][0].data;
    expect(data.abandonedAt).toEqual(existing.abandonedAt);
    expect(data.followUpStatus).toBe("follow_up");
    expect(data).not.toHaveProperty("lastFollowUpAt");
  });

  it("scopes the stored-row cleanup to the company", async () => {
    await resetStaleAbandonedCheckoutFollowUps("c1");
    expect(mocks.updateMany).toHaveBeenCalledTimes(2);
    for (const [args] of mocks.updateMany.mock.calls) {
      expect(args.where).toMatchObject({
        companyId: "c1",
        lastFollowUpAt: { lt: "abandonedAt-ref" },
      });
    }
    expect(mocks.updateMany.mock.calls[1][0].data.followUpStatus).toBe("pending");
  });
});
