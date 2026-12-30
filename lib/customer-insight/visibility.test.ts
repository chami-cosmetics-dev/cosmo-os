import { describe, expect, it } from "vitest";

import { toLimitedInsightDto } from "@/lib/customer-insight/visibility";
import type { CustomerInsightDto } from "@/lib/customer-insight/types";

const sampleOwner: CustomerInsightDto = {
  visibility: "owner",
  assignedMerchant: "Dinuli",
  loyalty: {
    key: "gold",
    label: "Gold",
    code: "loyalcs",
    lifetimeTotal: 100_000,
    currency: "LKR",
    thresholds: { goldMin: 100_000, platinumMin: 250_000 },
  },
  contact: {
    id: "c1",
    name: "Cust",
    phoneNumber: "077",
    phones: ["077"],
    email: "a@b.com",
    gender: "Female",
    language: "Sinhala",
    address: "Colombo",
    city: "Colombo",
    birthYear: 1990,
    birthMonth: 8,
    birthDay: 1,
    assignedMerchant: "Dinuli",
    category: "Interested",
    lastPurchaseAt: "2026-01-15T00:00:00.000Z",
    osRegBadge: { location: "Kandy" },
    removedEmails: [],
  },
  frequency: {
    orderCount: 2,
    firstOrderAt: null,
    lastOrderAt: null,
    avgDaysBetweenOrders: null,
  },
  cancellation: {
    cancelledCount: 1,
    orderCount: 4,
    percent: 25,
  },
  topItems: [{ name: "X", quantity: 1, spend: 10 }],
  series: [{ month: "2026-01", spend: 10, orderCount: 1 }],
  chartsAvailable: true,
  progressBar: {
    currentTotal: 100_000,
    goldMin: 100_000,
    platinumMin: 250_000,
    amountToNext: 150_000,
    tier: "gold",
  },
  lastContactedAt: "2026-01-01T00:00:00.000Z",
  canEditProfile: true,
  canMarkContacted: true,
  loyaltyAssignment: {
    tier: "gold",
    assignedAt: "2026-01-02T00:00:00.000Z",
    assignedByName: "Admin",
    assignedByUserId: "u1",
    reason: "Potential customer",
  },
  manualLoyaltyTiers: ["platinum"],
  invoices: [
    {
      id: "order:1",
      source: "order",
      date: "2026-01-01T00:00:00.000Z",
      reference: "SO-1",
      secondaryLabel: null,
      status: "paid",
      financialStatus: "paid",
      fulfillmentStatus: null,
      amount: 10,
      currency: "LKR",
      includedInLoyaltyTotal: true,
      orderId: "o1",
      locationName: "Colombo Shop",
      discountCouponCode: "SV20",
      merchantCouponCode: "MER91",
      merchantName: "Dinuli",
      lineItems: [
        {
          id: "li1",
          productTitle: "Item",
          variantTitle: null,
          sku: null,
          quantity: 1,
          price: "10",
        },
      ],
    },
  ],
  invoicePagination: { page: 1, pageSize: 25, total: 1 },
};

describe("toLimitedInsightDto", () => {
  it("keeps name, phone, email, total, invoice lines; hides owner-only profile fields", () => {
    const limited = toLimitedInsightDto(sampleOwner);
    expect(limited.visibility).toBe("limited");
    expect(limited.assignedMerchant).toBe("Dinuli");
    expect(limited.loyalty.lifetimeTotal).toBe(100_000);
    expect(limited.invoices[0]?.lineItems).toEqual(sampleOwner.invoices[0]?.lineItems);
    expect(limited.topItems).toEqual(sampleOwner.topItems);
    expect(limited.cancellation).toEqual(sampleOwner.cancellation);
    expect(limited.contact).toEqual({
      id: "c1",
      name: "Cust",
      phoneNumber: "077",
      phones: ["077"],
      email: "a@b.com",
      gender: null,
      language: null,
      address: null,
      city: null,
      birthYear: null,
      birthMonth: null,
      birthDay: null,
      assignedMerchant: "Dinuli",
      category: null,
      lastPurchaseAt: null,
      osRegBadge: { location: "Kandy" },
    });
    expect(limited.progressBar).toBeUndefined();
    expect(limited.series).toBeUndefined();
    expect(limited.lastContactedAt).toBeUndefined();
    expect(limited.canEditProfile).toBeUndefined();
    expect(limited.loyaltyAssignment).toEqual(sampleOwner.loyaltyAssignment);
    expect(limited.manualLoyaltyTiers).toEqual(["platinum"]);
  });

  it("keeps spend-based Gold/Platinum eligibility on limited search view", () => {
    const withEligibility: CustomerInsightDto = {
      ...sampleOwner,
      loyaltyEligibility: {
        suggestedTier: "platinum",
        kind: "upgrade",
        currentAssigned: "gold",
      },
    };
    const limited = toLimitedInsightDto(withEligibility);
    expect(limited.loyaltyEligibility).toEqual({
      suggestedTier: "platinum",
      kind: "upgrade",
      currentAssigned: "gold",
    });
  });

  it("keeps not-interested label on limited search view", () => {
    const withDecline: CustomerInsightDto = {
      ...sampleOwner,
      loyaltyOutreachStatus: "not_interested",
      loyaltyNotInterestedReason: "Already has another card",
    };
    const limited = toLimitedInsightDto(withDecline);
    expect(limited.loyaltyOutreachStatus).toBe("not_interested");
    expect(limited.loyaltyNotInterestedReason).toBe("Already has another card");
  });
});
