import { describe, expect, it } from "vitest";

import {
  assignOrdersToCalls,
  buildFirstPurchaseTable,
  buildRepeatOrdersTable,
  CALL_CONVERSION_BUCKETS,
  type CallConversionCall,
  type CallConversionOrder,
} from "@/lib/customer-insight/call-conversion-calc";

const NOT_ALLOCATED = { key: "__not_allocated__", label: "Not allocated" };

function order(id: string, ymd: string): CallConversionOrder {
  return { orderId: id, at: new Date(`${ymd}T10:00:00+05:30`), ymd, merchantKey: null };
}

function call(
  id: string,
  callYmd: string,
  allocated: string | undefined,
  orders: CallConversionOrder[]
): CallConversionCall {
  return {
    callId: id,
    contactId: `c-${id}`,
    merchantKey: "caller",
    merchantLabel: "Caller",
    allocatedKey: allocated,
    allocatedLabel: allocated?.toUpperCase(),
    callAt: new Date(`${callYmd}T09:00:00+05:30`),
    callYmd,
    orders,
  };
}

describe("buildRepeatOrdersTable", () => {
  it("buckets each recurring order from the FIRST ORDER date, same day = 0", () => {
    const table = buildRepeatOrdersTable(
      [
        call("1", "2026-08-01", "m1", [
          order("first", "2026-08-10"),
          order("same-day", "2026-08-10"), // day 0
          order("d30", "2026-09-09"), // 30 days after first → 0-30
          order("d31", "2026-09-10"), // 31 → 31-60
          order("d400", "2027-09-14"), // over 1 year
        ]),
      ],
      NOT_ALLOCATED
    );
    const row = table.rows[0];
    expect(row.merchantKey).toBe("m1");
    expect(row.recurringOrders).toBe(4);
    expect(row.buckets.d0_30).toBe(2);
    expect(row.buckets.d31_60).toBe(1);
    expect(row.buckets.over365).toBe(1);
    const sum = CALL_CONVERSION_BUCKETS.reduce((n, b) => n + row.buckets[b.key], 0);
    expect(sum).toBe(row.recurringOrders);
  });

  it("groups by allocated merchant (not the caller); unallocated → Not allocated", () => {
    const table = buildRepeatOrdersTable(
      [
        call("1", "2026-08-01", "m1", [order("a", "2026-08-02"), order("b", "2026-08-03")]),
        call("2", "2026-08-01", undefined, [order("c", "2026-08-02"), order("d", "2026-08-05")]),
        call("3", "2026-08-01", "m2", []),
      ],
      NOT_ALLOCATED
    );
    expect(table.rows.map((r) => r.merchantKey).sort()).toEqual(["__not_allocated__", "m1", "m2"]);
    expect(table.rows.find((r) => r.merchantKey === "m2")!.recurringOrders).toBe(0);
    expect(table.totals.recurringOrders).toBe(2);
  });

  it("counts unique customers with recurring orders, once each even if called twice", () => {
    const sameCustomer = (c: CallConversionCall) => ({ ...c, contactId: "c-shared" });
    const table = buildRepeatOrdersTable(
      [
        sameCustomer(call("1", "2026-08-01", "m1", [order("a", "2026-08-02"), order("b", "2026-08-03")])),
        sameCustomer(call("2", "2026-08-10", "m1", [order("c", "2026-08-11"), order("d", "2026-08-12")])),
        call("3", "2026-08-01", "m1", [order("e", "2026-08-02"), order("f", "2026-08-09")]),
        call("4", "2026-08-01", "m1", [order("g", "2026-08-02")]), // first order only → not counted
      ],
      NOT_ALLOCATED
    );
    const row = table.rows[0];
    expect(row.recurringOrders).toBe(3);
    expect(row.uniqueCustomers).toBe(2);
    expect(table.totals.uniqueCustomers).toBe(2);
  });

  it("does not count the Table 1 first order; repeat calls split orders (option B)", () => {
    const calls = [call("1", "2026-08-01", "m1", []), call("2", "2026-08-20", "m1", [])];
    const credited = assignOrdersToCalls(calls, [
      order("o1", "2026-08-05"),
      order("o2", "2026-08-07"),
      order("o3", "2026-08-25"),
      order("o4", "2026-08-26"),
    ]);
    for (const c of calls) c.orders = credited.get(c.callId) ?? [];
    const t1 = buildFirstPurchaseTable(calls);
    const t3 = buildRepeatOrdersTable(calls, NOT_ALLOCATED);
    expect(t1.totals.activeOrders).toBe(2); // o1, o3
    expect(t3.totals.recurringOrders).toBe(2); // o2, o4
  });
});

describe("buildRepeatOrdersTable unanswered line", () => {
  it("analyses the not-answered calls separately, per allocated merchant", () => {
    const table = buildRepeatOrdersTable(
      [call("a", "2026-08-01", "m1", [order("f", "2026-08-02"), order("r", "2026-08-05")])],
      NOT_ALLOCATED,
      [
        call("u1", "2026-08-01", "m1", [order("f2", "2026-08-03"), order("r2", "2026-10-01")]),
        call("u2", "2026-08-01", "m9", [order("f3", "2026-08-04"), order("r3", "2026-08-06")]),
      ]
    );
    const m1 = table.rows.find((r) => r.merchantKey === "m1")!;
    const m9 = table.rows.find((r) => r.merchantKey === "m9")!;
    expect(m1.recurringOrders).toBe(1);
    expect(m1.unanswered.recurringOrders).toBe(1);
    expect(m1.unanswered.buckets.d31_60).toBe(1); // 2026-08-03 → 2026-10-01 = 59 days
    expect(m1.unanswered.uniqueCustomers).toBe(1);
    expect(m9.recurringOrders).toBe(0); // unanswered-only merchant still gets a row
    expect(m9.unanswered.recurringOrders).toBe(1);
    expect(table.totals.recurringOrders).toBe(1);
    expect(table.totals.unanswered.recurringOrders).toBe(2);
  });
});
