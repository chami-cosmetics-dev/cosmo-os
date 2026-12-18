import { describe, expect, it } from "vitest";

import {
  addHoldPeriod,
  colomboDateOf,
  colomboMidnight,
  HOLD_EVENTS,
  holdDecisionOf,
  isHoldReached,
  settleWithStockout,
  stockoutDateFrom,
  type HoldLineState,
  type LedgerMove,
} from "@/lib/discontinued-items/hold";

const move = (postingDate: string, qty: number, time = "10:00:00"): LedgerMove => ({
  postingDate,
  postingAt: new Date(`${postingDate}T${time}Z`),
  creationAt: new Date(`${postingDate}T${time}Z`),
  qty,
});

describe("hold period", () => {
  it("adds 4 days after the final piece sold out", () => {
    expect(addHoldPeriod("2026-12-09")).toBe("2026-12-13");
    expect(addHoldPeriod("2026-11-28")).toBe("2026-12-02");
  });
  it("crosses month and year ends, and leap days", () => {
    expect(addHoldPeriod("2026-12-29")).toBe("2027-01-02");
    expect(addHoldPeriod("2027-02-26")).toBe("2027-03-02");
    expect(addHoldPeriod("2028-02-26")).toBe("2028-03-01");
  });
  it("Sri Lanka midnight round-trips; reached on the day itself", () => {
    expect(colomboDateOf(colomboMidnight("2027-01-09"))).toBe("2027-01-09");
    expect(isHoldReached("2027-01-09", "2027-01-08")).toBe(false);
    expect(isHoldReached("2027-01-09", "2027-01-09")).toBe(true);
  });
});

describe("stock-out date", () => {
  it("the last day the total went from above 0 to 0", () => {
    const moves = [move("2026-10-01", 5), move("2026-10-20", -5), move("2026-11-02", 3), move("2026-11-25", -2), move("2026-12-03", -1)];
    expect(stockoutDateFrom(moves, 0)).toBe("2026-12-03");
  });
  it("works across ERPs / warehouses (total only), any order", () => {
    const moves = [move("2026-12-05", -2), move("2026-11-01", 2), move("2026-11-01", 3, "11:00:00"), move("2026-12-01", -3)];
    // total: 2 → 5 → 2 (12-01) → 0 (12-05)
    expect(stockoutDateFrom(moves, 0)).toBe("2026-12-05");
  });
  it("a transfer between warehouses that keeps the total above 0 is not a stock-out", () => {
    const moves = [move("2026-11-01", 4), move("2026-11-10", -4), move("2026-11-10", 4, "10:00:01"), move("2026-11-20", -4)];
    expect(stockoutDateFrom(moves, 0)).toBe("2026-11-20");
  });
  it("never had stock → null", () => {
    expect(stockoutDateFrom([], 0)).toBeNull();
    expect(stockoutDateFrom([move("2026-11-01", -1)], -1)).toBeNull();
  });
});

const backfill = { doneAt: null, needsReview: [] as string[] };
const done = { doneAt: "2026-12-10T00:00:00Z", needsReview: ["REV_1"] };
const line = (over: Partial<HoldLineState> = {}): HoldLineState => ({
  onHold: null,
  holdUntil: null,
  hasClicks: false,
  closed: false,
  lastHoldEvent: null,
  ...over,
});
const decide = (over: Partial<Parameters<typeof holdDecisionOf>[0]>) =>
  holdDecisionOf({ line: null, candidate: true, stock: 0, today: "2026-12-10", backfill, sku: "A_1", ...over });

describe("hold decisions", () => {
  it("never seen before → new line; closed → new cycle; not a candidate → nothing", () => {
    expect(decide({})).toBe("newLine");
    expect(decide({ candidate: false })).toBeNull();
    expect(decide({ line: line({ closed: true }) })).toBe("newCycle");
    expect(decide({ line: line({ closed: true }), candidate: false, stock: 3 })).toBeNull();
  });
  it("a clicked (open) line is never touched", () => {
    expect(decide({ line: line({ hasClicks: true }) })).toBeNull();
  });
  it("on hold: ends on hold_until with stock 0; cancelled when stock returns", () => {
    const held = line({ onHold: true, holdUntil: colomboMidnight("2026-12-10") });
    expect(decide({ line: held })).toBe("endHold");
    expect(decide({ line: held, today: "2026-12-09" })).toBeNull();
    expect(decide({ line: held, candidate: false, stock: 2, today: "2026-12-09" })).toBe("cancelHold");
  });
  it("after a cancelled hold, the next stock-out restarts it; an ended hold stays Waiting", () => {
    expect(decide({ line: line({ onHold: false, lastHoldEvent: HOLD_EVENTS.cancelled }) })).toBe("restartHold");
    expect(decide({ line: line({ onHold: false, lastHoldEvent: HOLD_EVENTS.ended }) })).toBeNull();
    expect(decide({ line: line({ onHold: false }) })).toBeNull();
  });
  it("lines from before Phase C: one-time check, then only out-of-stock-again starts a hold", () => {
    expect(decide({ line: line() })).toBe("backfillHold");
    expect(decide({ line: line(), backfill: done })).toBe("startHold");
    expect(decide({ line: line(), backfill: done, sku: "REV_1" })).toBeNull();
  });
});

describe("settle with the stock-out date", () => {
  it("one-time check: < 4 days → hold; ≥ 4 days → stay Waiting; none → needs review", () => {
    expect(settleWithStockout("backfillHold", "2026-12-08", "2026-12-10")).toEqual({
      decision: "backfillHold",
      stockoutDate: "2026-12-08",
      holdUntil: "2026-12-12",
      onHold: true,
    });
    expect(settleWithStockout("backfillHold", "2026-12-06", "2026-12-10").decision).toBe("backfillStay");
    expect(settleWithStockout("backfillHold", "2026-12-06", "2026-12-10").onHold).toBe(false);
    expect(settleWithStockout("backfillHold", null, "2026-12-10")).toEqual({
      decision: "backfillReview",
      stockoutDate: null,
      holdUntil: null,
      onHold: null,
    });
  });
  it("from now on: no date in the ledger → the day the job saw it at 0", () => {
    expect(settleWithStockout("newLine", null, "2026-12-10")).toEqual({
      decision: "newLine",
      stockoutDate: "2026-12-10",
      holdUntil: "2026-12-14",
      onHold: true,
    });
  });
});
