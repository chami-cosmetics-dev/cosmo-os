import { describe, expect, it } from "vitest";

import { HOLD_DAYS } from "@/lib/discontinued-items/hold";
import {
  CLOSED_ENABLED_AGAIN,
  CLOSED_ENABLED_AGAIN_STOCK,
  closedReasonFor,
  colomboDate,
  firstEnabledAgainDate,
  firstIncomingEntry,
  isAwaitingCheck,
  isCatchUpDue,
  isInStockWindow,
  newlyEnabledErps,
  reallyDisabledErps,
  reportSignature,
  ropAfterFor,
  stockCheckStatusOf,
  type IncomingStockEntry,
  type StockCheckLine,
} from "@/lib/discontinued-items/stock-check";

const D = (iso: string) => new Date(iso);

const line = (over: Partial<StockCheckLine> = {}): StockCheckLine => ({
  sku: "SKU1",
  stage: "SHOPIFY_DRAFT",
  draftClickedDate: null,
  erp1DisabledDate: D("2026-10-01T05:00:00Z"),
  erp1DryRun: false,
  erp2DisabledDate: D("2026-10-01T05:00:00Z"),
  erp2DryRun: false,
  erp1EnabledAgainDate: null,
  erp2EnabledAgainDate: null,
  closedReason: null,
  stockArrivedDate: null,
  ...over,
});

const entry = (over: Partial<IncomingStockEntry> = {}): IncomingStockEntry => ({
  sku: "SKU1",
  erp: "erp1",
  postingDate: "2026-12-05",
  postingAt: D("2026-12-05T10:00:00Z"),
  creationAt: D("2026-12-05T10:00:00Z"),
  qty: 12,
  voucherType: "Purchase Receipt",
  voucherNo: "PR-1",
  warehouse: "Main",
  ...over,
});

describe("enabled again", () => {
  it("test (dry-run) clicks never count as disabled", () => {
    expect(reallyDisabledErps(line({ erp1DryRun: true }))).toEqual(["erp2"]);
    expect(reallyDisabledErps(line({ erp2DisabledDate: null }))).toEqual(["erp1"]);
  });

  it("an ERP the line disabled that now shows enabled is newly enabled", () => {
    expect(newlyEnabledErps(line(), { erp1: false, erp2: true })).toEqual(["erp1"]);
    expect(newlyEnabledErps(line(), { erp1: false, erp2: false })).toEqual(["erp1", "erp2"]);
  });

  it("still disabled, missing from the ERP, or already recorded → nothing", () => {
    expect(newlyEnabledErps(line(), { erp1: true, erp2: true })).toEqual([]);
    expect(newlyEnabledErps(line(), { erp1: undefined, erp2: undefined })).toEqual([]);
    expect(
      newlyEnabledErps(line({ erp1EnabledAgainDate: D("2026-12-01T00:00:00Z") }), { erp1: false, erp2: true }),
    ).toEqual([]);
  });

  it("an ERP the line never disabled (or only test-clicked) is ignored", () => {
    expect(newlyEnabledErps(line({ erp2DisabledDate: null }), { erp1: true, erp2: false })).toEqual([]);
    expect(newlyEnabledErps(line({ erp2DryRun: true }), { erp1: true, erp2: false })).toEqual([]);
  });

  it("first enabled-again date is the earlier of the two", () => {
    expect(firstEnabledAgainDate(line())).toBeNull();
    expect(
      firstEnabledAgainDate(
        line({ erp1EnabledAgainDate: D("2026-12-03T00:00:00Z"), erp2EnabledAgainDate: D("2026-12-01T00:00:00Z") }),
      ),
    ).toEqual(D("2026-12-01T00:00:00Z"));
  });
});

describe("closing", () => {
  it("Awaiting Check waits for the Shopify check; other stages close straight away", () => {
    expect(isAwaitingCheck(line({ draftClickedDate: D("2026-12-01T00:00:00Z") }))).toBe(true);
    expect(isAwaitingCheck(line())).toBe(false); // Awaiting Draft / Mismatch
    expect(isAwaitingCheck(line({ stage: "PENDING" }))).toBe(false);
    expect(isAwaitingCheck(line({ stage: "DONE", draftClickedDate: D("2026-12-01T00:00:00Z") }))).toBe(false);
  });

  it("closed reason", () => {
    expect(closedReasonFor(false)).toBe(CLOSED_ENABLED_AGAIN);
    expect(closedReasonFor(true)).toBe(CLOSED_ENABLED_AGAIN_STOCK);
  });
});

describe("stock arrived", () => {
  const now = D("2026-12-09T19:30:00Z");

  it("looks for 30 days after the first enabled-again date, until found", () => {
    expect(isInStockWindow(line(), now)).toBe(false);
    expect(isInStockWindow(line({ erp1EnabledAgainDate: D("2026-11-10T19:30:00Z") }), now)).toBe(true);
    expect(isInStockWindow(line({ erp1EnabledAgainDate: D("2026-11-09T19:00:00Z") }), now)).toBe(false);
    expect(
      isInStockWindow(
        line({ erp1EnabledAgainDate: D("2026-12-01T00:00:00Z"), stockArrivedDate: D("2026-12-02T00:00:00Z") }),
        now,
      ),
    ).toBe(false);
  });

  it("the first incoming entry on / after the date, its own qty", () => {
    const found = firstIncomingEntry(
      [
        entry({ postingDate: "2026-12-07", postingAt: D("2026-12-07T09:00:00Z"), qty: 5, voucherNo: "PR-2" }),
        entry({ postingDate: "2026-11-30", postingAt: D("2026-11-30T09:00:00Z"), qty: 99, voucherNo: "PR-0" }),
        entry({ erp: "erp2", postingDate: "2026-12-05", postingAt: D("2026-12-05T08:00:00Z"), qty: 7, voucherNo: "PR-1" }),
        entry({ postingDate: "2026-12-04", postingAt: D("2026-12-04T08:00:00Z"), qty: 0 }),
      ],
      "2026-12-01",
    );
    expect(found?.voucherNo).toBe("PR-1");
    expect(found?.qty).toBe(7);
    expect(firstIncomingEntry([], "2026-12-01")).toBeNull();
  });

  it("same posting time: the earlier created entry wins", () => {
    const found = firstIncomingEntry(
      [
        entry({ creationAt: D("2026-12-05T10:00:05Z"), voucherNo: "B" }),
        entry({ creationAt: D("2026-12-05T10:00:01Z"), voucherNo: "A" }),
      ],
      "2026-12-05",
    );
    expect(found?.voucherNo).toBe("A");
  });

  it("Sri Lanka date of an instant", () => {
    expect(colomboDate(D("2026-12-09T19:30:00Z"))).toBe("2026-12-10");
    expect(colomboDate(D("2026-12-09T18:00:00Z"))).toBe("2026-12-09");
  });

  it("ROP after only when ROP before exists and it changed", () => {
    expect(ropAfterFor(null, 10)).toBeNull();
    expect(ropAfterFor(10, null)).toBeNull();
    expect(ropAfterFor(10, 10)).toBeNull();
    expect(ropAfterFor(10, 14)).toBe(14);
  });
});

describe("report", () => {
  const labels = { alreadyDraftedBy: "Already drafted in Shopify", excludedBy: "Excluded SKU" };
  const base = { presentIn: "BOTH", verification: null, draftClickedBy: null };

  it("status labels", () => {
    expect(stockCheckStatusOf({ ...line({ stage: "PENDING" }), ...base }, labels)).toBe("Pending");
    expect(stockCheckStatusOf({ ...line(), ...base }, labels)).toBe("Awaiting Draft");
    expect(stockCheckStatusOf({ ...line(), ...base, verification: "FAIL" }, labels)).toBe("Mismatch");
    expect(
      stockCheckStatusOf({ ...line({ draftClickedDate: D("2026-12-01T00:00:00Z") }), ...base }, labels),
    ).toBe("Awaiting Check");
    expect(stockCheckStatusOf({ ...line({ stage: "DONE" }), ...base, presentIn: "ERP2_ONLY" }, labels)).toBe(
      "Not on website (ERP 2 only)",
    );
    expect(
      stockCheckStatusOf({ ...line({ stage: "DONE" }), ...base, draftClickedBy: labels.alreadyDraftedBy }, labels),
    ).toBe("Already drafted in Shopify");
    expect(stockCheckStatusOf({ ...line({ closedReason: CLOSED_ENABLED_AGAIN }), ...base }, labels)).toBe(
      `Closed · ${CLOSED_ENABLED_AGAIN}`,
    );
  });

  it("signature ignores order (alert only when the list changes)", () => {
    const row = {
      sku: "A",
      productTitle: null,
      cycleNumber: 1,
      status: "Pending",
      action: "close" as const,
      enabledAgainIn: ["erp1" as const],
      currentStock: 0,
      ropBefore: null,
      ropNow: null,
      stockArrivedDate: null,
      stockArrivedQty: null,
      stockVoucher: null,
    };
    const other = { ...row, sku: "B" };
    expect(reportSignature([row, other])).toBe(reportSignature([other, row]));
    expect(reportSignature([row])).not.toBe(reportSignature([row, other]));
  });
});

describe("isCatchUpDue", () => {
  it("runs straight after the deploy (never run) or when the last saved run was only a preview", () => {
    expect(isCatchUpDue(null)).toBe("firstRun");
    expect(isCatchUpDue({ dryRun: true, ok: true })).toBe("notApplied");
  });

  it("runs once after a deploy that changes the hold length, then settles", () => {
    expect(isCatchUpDue({ dryRun: false, ok: true })).toBe("holdPeriodChanged"); // saved before holdDays existed
    expect(isCatchUpDue({ dryRun: false, ok: true, holdDays: 30 })).toBe("holdPeriodChanged");
    expect(isCatchUpDue({ dryRun: false, ok: true, holdDays: HOLD_DAYS })).toBeNull();
  });

  it("otherwise leaves it to the 1:00 AM run", () => {
    expect(isCatchUpDue({ dryRun: false, ok: true, holdDays: HOLD_DAYS })).toBeNull();
    // A failed run changed nothing; not retried every 10 minutes.
    expect(isCatchUpDue({ dryRun: true, ok: false })).toBeNull();
    expect(isCatchUpDue({ dryRun: false, ok: false })).toBeNull();
  });
});
