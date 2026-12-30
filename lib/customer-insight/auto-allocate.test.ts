import { describe, expect, it } from "vitest";

import {
  getMerchantDisplayName,
  resolveAutoAllocateMerchant,
  resolveSyncedContactAllocation,
  shopifyUnallocatedMerchantLabel,
} from "@/lib/customer-insight/auto-allocate";

describe("getMerchantDisplayName", () => {
  it("prefers knownName then name then email", () => {
    expect(
      getMerchantDisplayName({
        knownName: "Dinuli",
        name: "D Name",
        email: "d@x.com",
      })
    ).toBe("Dinuli");
    expect(getMerchantDisplayName({ name: "D Name", email: "d@x.com" })).toBe(
      "D Name"
    );
    expect(getMerchantDisplayName({ email: "d@x.com" })).toBe("d@x.com");
    expect(getMerchantDisplayName({})).toBeNull();
  });
});

describe("resolveAutoAllocateMerchant", () => {
  it("fills empty assignment", () => {
    expect(
      resolveAutoAllocateMerchant({
        assignedMerchant: null,
        purchaseMerchantLabel: "Dinuli",
      })
    ).toBe("Dinuli");
  });

  it("does not overwrite existing", () => {
    expect(
      resolveAutoAllocateMerchant({
        assignedMerchant: "Alice",
        purchaseMerchantLabel: "Dinuli",
      })
    ).toBeNull();
  });

  it("returns null when no purchase merchant", () => {
    expect(
      resolveAutoAllocateMerchant({
        assignedMerchant: null,
        purchaseMerchantLabel: "  ",
      })
    ).toBeNull();
  });
});

describe("resolveSyncedContactAllocation", () => {
  it("moves a WH order contact into WholeSale even when already allocated", () => {
    expect(
      resolveSyncedContactAllocation({
        assignedMerchant: "Dinuli",
        purchaseMerchantLabel: "Dinuli",
        wholesaleOrder: true,
      }),
    ).toBe("WHOLESALE");
  });

  it("leaves a contact already in WholeSale", () => {
    expect(
      resolveSyncedContactAllocation({
        assignedMerchant: "WHOLESALE",
        purchaseMerchantLabel: "Dinuli",
        wholesaleOrder: true,
      }),
    ).toBeNull();
  });

  it("keeps normal orders from overwriting allocation", () => {
    expect(
      resolveSyncedContactAllocation({
        assignedMerchant: "Alice",
        purchaseMerchantLabel: "Dinuli",
      }),
    ).toBeNull();
  });
});

describe("shopifyUnallocatedMerchantLabel", () => {
  it("keeps a real merchant", () => {
    expect(shopifyUnallocatedMerchantLabel("Dinuli")).toBe("Dinuli");
  });

  it("defaults a blank Shopify merchant to DM - General", () => {
    expect(shopifyUnallocatedMerchantLabel(null)).toBe("DM - General");
    expect(shopifyUnallocatedMerchantLabel("  ")).toBe("DM - General");
  });
});
