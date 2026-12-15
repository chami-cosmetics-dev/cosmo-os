import { describe, expect, it } from "vitest";

import { isMerchantAttributedOrder } from "@/lib/page-data/merchant-dashboard-sales";

const merchant = { id: "imandi", couponCodes: ["MER116-Imandi"] };
const order = (code: string | null, assignedMerchantId = "imandi") => ({
  sourceName: "erpnext",
  discountCodes: code ? [{ code }] : [],
  rawPayload: null,
  assignedMerchantId,
});

describe("isMerchantAttributedOrder", () => {
  it("lets the MER code on the order decide over the assigned merchant", () => {
    expect(isMerchantAttributedOrder(order("MER116-Imandi", "other"), merchant)).toBe(true);
    expect(isMerchantAttributedOrder(order("MER84-Kanchana"), merchant)).toBe(false);
  });

  it("falls back to the assigned merchant only when there is no code", () => {
    expect(isMerchantAttributedOrder(order(null), merchant)).toBe(true);
    expect(isMerchantAttributedOrder(order(null, "other"), merchant)).toBe(false);
  });
});
