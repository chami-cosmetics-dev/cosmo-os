import { describe, expect, it } from "vitest";

import {
  assignOrdersToCalls,
  bucketForDays,
  buildFirstPurchaseTable,
  daysBetweenYmd,
  isAnsweredCallCategory,
  recurringOrdersOf,
  type CallConversionCall,
  type CallConversionOrder,
} from "@/lib/customer-insight/call-conversion-calc";

function order(id: string, ymd: string): CallConversionOrder {
  return { orderId: id, at: new Date(`${ymd}T10:00:00+05:30`), ymd, merchantKey: null };
}

function call(
  callId: string,
  contactId: string,
  merchantKey: string,
  callYmd: string
): CallConversionCall {
  return {
    callId,
    contactId,
    merchantKey,
    merchantLabel: merchantKey.toUpperCase(),
    callAt: new Date(`${callYmd}T09:00:00+05:30`),
    callYmd,
    orders: [],
  };
}

/** One customer's calls with orders credited the same way as the loader. */
function withOrders(calls: CallConversionCall[], orders: CallConversionOrder[]): CallConversionCall[] {
  const credited = assignOrdersToCalls(calls, orders);
  return calls.map((c) => ({ ...c, orders: credited.get(c.callId) ?? [] }));
}

describe("isAnsweredCallCategory", () => {
  it("excludes N/A, blank, Not Responding, Busy, Wrong Number, Black List and allocation", () => {
    for (const c of [null, "", " ", "N/A", "not responding", "Busy", "Wrong Number", "black list", "allocation"]) {
      expect(isAnsweredCallCategory(c)).toBe(false);
    }
  });
  it("counts other statuses as answered", () => {
    for (const c of ["Interested", "Not Interested", "Interested-SMS", "Contacted"]) {
      expect(isAnsweredCallCategory(c)).toBe(true);
    }
  });
});

describe("buckets", () => {
  it("uses non-overlapping edges", () => {
    expect(bucketForDays(0)).toBe("d0_30");
    expect(bucketForDays(30)).toBe("d0_30");
    expect(bucketForDays(31)).toBe("d31_60");
    expect(bucketForDays(90)).toBe("d61_90");
    expect(bucketForDays(91)).toBe("d91_180");
    expect(bucketForDays(365)).toBe("d181_365");
    expect(bucketForDays(366)).toBe("over365");
    expect(bucketForDays(-1)).toBeNull();
  });
  it("counts calendar days across months/years", () => {
    expect(daysBetweenYmd("2026-01-31", "2026-03-01")).toBe(29);
    expect(daysBetweenYmd("2025-12-01", "2026-12-01")).toBe(365);
  });
});

describe("assignOrdersToCalls (option B)", () => {
  it("credits an order to the latest call before it", () => {
    const [jun2, jun10] = withOrders(
      [call("c1", "a", "m1", "2026-06-02"), call("c2", "a", "m1", "2026-06-10")],
      [order("o15", "2026-06-15")]
    );
    expect(jun2.orders).toEqual([]); // No purchase: next call came before the order
    expect(jun10.orders.map((o) => o.orderId)).toEqual(["o15"]);
  });

  it("keeps an order between the two calls on the first call", () => {
    const [jun2, jun10] = withOrders(
      [call("c1", "a", "m1", "2026-06-02"), call("c2", "a", "m1", "2026-06-10")],
      [order("o5", "2026-06-05"), order("o20", "2026-06-20"), order("o25", "2026-06-25")]
    );
    expect(jun2.orders.map((o) => o.orderId)).toEqual(["o5"]);
    expect(jun10.orders.map((o) => o.orderId)).toEqual(["o20", "o25"]);
    expect(recurringOrdersOf(jun10).map((o) => o.orderId)).toEqual(["o25"]);
  });

  it("ignores orders before the first call and counts the call day as day 0", () => {
    const [c] = withOrders(
      [call("c1", "a", "m1", "2026-05-10")],
      [order("before", "2026-05-09"), order("same", "2026-05-10")]
    );
    expect(c.orders.map((o) => o.orderId)).toEqual(["same"]);
  });
});

describe("assignOrdersToCalls by time of day", () => {
  const at = (id: string, time: string): CallConversionOrder => ({
    ...order(id, "2026-11-02"),
    at: new Date(`2026-11-02T${time}:00+05:30`),
  });
  const callAt = (id: string, time: string): CallConversionCall => ({
    ...call(id, "a", "m1", "2026-11-02"),
    callAt: new Date(`2026-11-02T${time}:00+05:30`),
  });

  it("ignores a same-day order placed before (or exactly at) the call", () => {
    const [c] = withOrders([callAt("c1", "11:00")], [at("9am", "09:00"), at("11am", "11:00")]);
    expect(c.orders).toEqual([]);
    expect(buildFirstPurchaseTable([c]).totals).toMatchObject({ activeOrders: 0, noPurchase: 1 });
  });

  it("the first order is the first one after the call", () => {
    const [c] = withOrders([callAt("c1", "11:00")], [at("9am", "09:00"), at("noon", "12:00")]);
    expect(c.orders.map((o) => o.orderId)).toEqual(["noon"]);
  });

  it("two calls on one day: an order between them belongs to the first call", () => {
    const [c1, c2] = withOrders(
      [callAt("c1", "09:00"), callAt("c2", "15:00")],
      [at("noon", "12:00"), at("4pm", "16:00")]
    );
    expect(c1.orders.map((o) => o.orderId)).toEqual(["noon"]);
    expect(c2.orders.map((o) => o.orderId)).toEqual(["4pm"]);
  });
});

describe("buildFirstPurchaseTable", () => {
  it("counts every answered call and balances calls = active + no purchase", () => {
    const table = buildFirstPurchaseTable([
      // Customer a: two calls by m1, one order after the second → 1 active + 1 no purchase.
      ...withOrders(
        [call("a1", "a", "m1", "2026-06-02"), call("a2", "a", "m1", "2026-06-10")],
        [order("1", "2026-06-15")]
      ),
      // Customer b: m1 call, order 73 days later.
      ...withOrders([call("b1", "b", "m1", "2026-01-01")], [order("2", "2026-03-15")]),
      // Customer c: m2 call, no orders.
      call("c1", "c", "m2", "2026-01-01"),
    ]);
    const m1 = table.rows.find((r) => r.merchantKey === "m1")!;
    expect(m1.callsTaken).toBe(3);
    expect(m1.activeOrders).toBe(2);
    expect(m1.buckets.d0_30).toBe(1);
    expect(m1.buckets.d61_90).toBe(1);
    expect(m1.noPurchase).toBe(1);
    expect(table.totals.callsTaken).toBe(4);
    expect(table.totals.activeOrders + table.totals.noPurchase).toBe(table.totals.callsTaken);
    expect(table.rows[0].merchantKey).toBe("m1");
  });

  it("adds unanswered calls per merchant, including merchants with only unanswered calls", () => {
    const table = buildFirstPurchaseTable(
      [call("a1", "a", "m1", "2026-06-02")],
      [
        { merchantKey: "m1", merchantLabel: "M1" },
        { merchantKey: "m3", merchantLabel: "M3" },
        { merchantKey: "m3", merchantLabel: "M3" },
      ]
    );
    const m1 = table.rows.find((r) => r.merchantKey === "m1")!;
    const m3 = table.rows.find((r) => r.merchantKey === "m3")!;
    expect(m1.callsTaken).toBe(1);
    expect(m1.unansweredCalls).toBe(1);
    expect(m3.callsTaken).toBe(0);
    expect(m3.unansweredCalls).toBe(2);
    expect(table.totals.callsTaken + table.totals.unansweredCalls).toBe(4);
  });
});
