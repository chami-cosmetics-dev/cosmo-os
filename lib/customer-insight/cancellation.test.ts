import { describe, expect, it } from "vitest";

import {
  buildCancellationMetrics,
  isCosmoOrderCancelled,
} from "@/lib/customer-insight/cancellation";

describe("isCosmoOrderCancelled", () => {
  it("counts cancelledAt and voided, not completed", () => {
    expect(
      isCosmoOrderCancelled({ cancelledAt: new Date(), financialStatus: "paid" })
    ).toBe(true);
    expect(
      isCosmoOrderCancelled({ cancelledAt: null, financialStatus: "voided" })
    ).toBe(true);
    expect(
      isCosmoOrderCancelled({ cancelledAt: null, financialStatus: "paid" })
    ).toBe(false);
  });
});

describe("buildCancellationMetrics", () => {
  it("returns 0 when there are no orders", () => {
    expect(buildCancellationMetrics({ orders: [], adaptRows: [] })).toEqual({
      cancelledCount: 0,
      orderCount: 0,
      percent: 0,
    });
  });

  it("divides cancelled Cosmo and voided Adapt by all placed documents", () => {
    expect(
      buildCancellationMetrics({
        orders: [
          { cancelledAt: new Date(), financialStatus: "paid" },
          { cancelledAt: null, financialStatus: "paid" },
          { cancelledAt: null, financialStatus: "voided" },
          { cancelledAt: null, financialStatus: "pending" },
        ],
        adaptRows: [
          { financialStatus: "paid" },
          { financialStatus: "refunded" },
        ],
      })
    ).toEqual({
      cancelledCount: 3,
      orderCount: 6,
      percent: 50,
    });
  });
});
