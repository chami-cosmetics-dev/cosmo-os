import { describe, expect, it } from "vitest";

import { ALREADY_DRAFTED_BY } from "@/lib/discontinued-items/already-drafted";
import {
  buildTimeline,
  checkLabelOf,
  ERP_EVENTS,
  erpChangesOf,
  HISTORY_FIELDS,
  historyStatusOf,
  ordinal,
  searchHistory,
  type HistoryAttempt,
  type HistoryEventRow,
  type HistoryLine,
} from "@/lib/discontinued-items/history";

const d = (iso: string) => new Date(iso);

const erpLine = (over: Partial<Parameters<typeof erpChangesOf>[0]> = {}) => ({
  erp1DisabledDate: null,
  erp1DryRun: false,
  erp2DisabledDate: null,
  erp2DryRun: false,
  erp1EnabledAgainDate: null,
  erp2EnabledAgainDate: null,
  ...over,
});

describe("erpChangesOf", () => {
  it("records enabling again after a real disable click", () => {
    const line = erpLine({ erp1DisabledDate: d("2026-11-01T05:00:00Z") });
    expect(erpChangesOf(line, {}, { erp1: false, erp2: undefined })).toEqual([{ erp: "erp1", event: "ERP_ENABLED" }]);
    expect(erpChangesOf(line, {}, { erp1: true, erp2: undefined })).toEqual([]);
  });

  it("records a disable made directly in the ERP after the item was enabled again", () => {
    const line = erpLine({ erp1DisabledDate: d("2026-11-01T05:00:00Z"), erp1EnabledAgainDate: d("2026-11-20T19:30:00Z") });
    expect(erpChangesOf(line, {}, { erp1: true, erp2: undefined })).toEqual([{ erp: "erp1", event: "ERP_DISABLED" }]);
  });

  it("follows the last saved event, so a second run records nothing", () => {
    const line = erpLine({ erp1DisabledDate: d("2026-11-01T05:00:00Z"), erp1EnabledAgainDate: d("2026-11-20T19:30:00Z") });
    expect(erpChangesOf(line, { erp1: ERP_EVENTS.disabled }, { erp1: true, erp2: undefined })).toEqual([]);
    expect(erpChangesOf(line, { erp1: ERP_EVENTS.disabled }, { erp1: false, erp2: undefined })).toEqual([
      { erp: "erp1", event: "ERP_ENABLED" },
    ]);
  });

  it("concludes nothing for test clicks, untouched ERPs or SKUs missing from an ERP", () => {
    expect(erpChangesOf(erpLine({ erp1DisabledDate: d("2026-11-01T05:00:00Z"), erp1DryRun: true }), {}, { erp1: false, erp2: false })).toEqual([]);
    expect(erpChangesOf(erpLine(), {}, { erp1: true, erp2: false })).toEqual([]);
    expect(erpChangesOf(erpLine({ erp2DisabledDate: d("2026-11-01T05:00:00Z") }), {}, { erp1: false, erp2: undefined })).toEqual([]);
  });
});

const line = (over: Partial<HistoryLine> = {}): HistoryLine => ({
  id: "l1",
  sku: "AB01_1",
  productTitle: "Rose Serum 30ml",
  cycleNumber: 1,
  presentIn: "BOTH",
  stage: "SHOPIFY_DRAFT",
  createdAt: "2026-10-01T04:00:00.000Z",
  maxSaleQty: null,
  impressions: null,
  clicks: null,
  timesDisabled: 1,
  redirectionLink: null,
  erp1DisabledDate: null,
  erp1DisabledBy: null,
  erp2DisabledDate: null,
  erp2DisabledBy: null,
  disableReason: null,
  draftClickedDate: null,
  draftClickedBy: null,
  verification: null,
  doneDate: null,
  madeActiveAgain: false,
  activeDate: null,
  stockoutDate: null,
  holdUntil: null,
  onHold: null,
  stockArrivedDate: null,
  stockArrivedQty: null,
  ropBefore: null,
  ropAfter: null,
  closedReason: null,
  erp1EnabledAgainDate: null,
  erp2EnabledAgainDate: null,
  ...over,
});

const attempt = (result: HistoryAttempt["result"], clickedAt: string, checkedAt: string | null = null): HistoryAttempt => ({
  clickedAt,
  clickedBy: "Nimal",
  result,
  shopifyStatus: result === "PASS" ? "DRAFT" : result === "FAIL" ? "ACTIVE" : null,
  checkedAt,
  lastError: null,
});

describe("historyStatusOf", () => {
  it("gives the four drafting statuses", () => {
    expect(historyStatusOf(line()).label).toBe("Awaiting Draft");
    expect(historyStatusOf(line({ draftClickedDate: "2026-10-05T05:00:00Z" })).label).toBe("Drafted");
    expect(historyStatusOf(line({ stage: "DONE" })).label).toBe("Completed");
    expect(historyStatusOf(line({ stage: "DONE", closedReason: "Enabled again in ERP" })).label).toBe("Closed: enabled again");
  });

  it("labels lines before Purchasing approval with their own status", () => {
    expect(historyStatusOf(line({ stage: "AWAITING_APPROVAL" })).label).toBe("Waiting");
    expect(historyStatusOf(line({ stage: "AWAITING_APPROVAL", onHold: true })).label).toBe("On hold");
    expect(historyStatusOf(line({ stage: "PENDING" })).label).toBe("Pending");
    expect(historyStatusOf(line({ stage: "DONE", presentIn: "ERP2_ONLY" })).label).toBe("Not on Website");
  });
});

describe("checkLabelOf", () => {
  it("shows Pass, Awaiting, Mismatch and Pass (2nd try)", () => {
    expect(checkLabelOf(line(), [])).toBeNull();
    expect(checkLabelOf(line(), [attempt("PASS", "2026-10-05T05:00:00Z")])?.label).toBe("Pass");
    expect(checkLabelOf(line(), [attempt("AWAITING", "2026-10-05T05:00:00Z")])?.label).toBe("Awaiting");
    expect(checkLabelOf(line(), [attempt("CHECK_FAILED", "2026-10-05T05:00:00Z")])?.label).toBe("Awaiting");
    expect(checkLabelOf(line(), [attempt("FAIL", "2026-10-05T05:00:00Z")])?.label).toBe("Mismatch");
    expect(
      checkLabelOf(line(), [attempt("FAIL", "2026-10-05T05:00:00Z"), attempt("PASS", "2026-10-07T05:00:00Z")])?.label,
    ).toBe("Pass (2nd try)");
    expect(checkLabelOf(line({ verification: "PASS" }), [])?.label).toBe("Pass");
  });

  it("writes ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  });
});

describe("buildTimeline", () => {
  it("lists every event in date order, with re-drafts, stock and the closed reason", () => {
    const events: HistoryEventRow[] = [
      { at: "2026-10-02T19:30:00.000Z", event: "HOLD_STARTED", oldValue: null, newValue: "on hold until 2026-11-01", note: null },
      { at: "2026-11-01T19:30:00.000Z", event: "HOLD_ENDED", oldValue: "on hold", newValue: "Waiting", note: null },
      // Same change as the cycle's enabled-again date: shown once.
      { at: "2026-11-20T19:30:00.000Z", event: ERP_EVENTS.enabled, oldValue: null, newValue: "erp1", note: "seen" },
      // Disabled again directly in ERP 1 later: its own entry.
      { at: "2026-12-01T19:30:00.000Z", event: ERP_EVENTS.disabled, oldValue: null, newValue: "erp1", note: "seen" },
    ];
    const timeline = buildTimeline({
      ...line({
        stage: "DONE",
        stockoutDate: "2026-09-30T18:30:00.000Z",
        erp1DisabledDate: "2026-11-03T05:00:00.000Z",
        erp1DisabledBy: "Kamal",
        disableReason: "non priority",
        redirectionLink: "https://cosmetics.lk/collections/serums",
        doneDate: "2026-11-07T12:00:00.000Z",
        erp1EnabledAgainDate: "2026-11-20T19:30:00.000Z",
        stockArrivedDate: "2026-11-24T18:30:00.000Z",
        stockArrivedQty: 12,
        ropBefore: 4,
        ropAfter: 6,
        closedReason: "Enabled again in ERP (stock arrived)",
      }),
      attempts: [
        attempt("FAIL", "2026-11-04T05:00:00.000Z", "2026-11-04T12:00:00.000Z"),
        attempt("PASS", "2026-11-06T05:00:00.000Z", "2026-11-07T12:00:00.000Z"),
      ],
      events,
    });
    expect(timeline.map((e) => e.title)).toEqual([
      "Stock-out",
      "Listed in Item Drafting (cycle 1)",
      "Hold started",
      "Hold ended (listed as Waiting)",
      "Disabled in ERP 1 / Website",
      "Draft clicked",
      "Verification: Mismatch (1st try)",
      "Re-drafted (2nd try)",
      "Verification: Pass (2nd try)",
      "Completed",
      "Enabled again in ERP 1",
      "Stock arrived",
      "Closed: Enabled again in ERP (stock arrived)",
      "Disabled in ERP 1 / Website",
    ]);
    const find = (title: string) => timeline.find((e) => e.title === title);
    // Who did it and the key details.
    expect(find("Disabled in ERP 1 / Website")).toMatchObject({ by: "Kamal", detail: "Reason: non priority" });
    expect(find("Draft clicked")).toMatchObject({ by: "Nimal", link: null });
    expect(find("Re-drafted (2nd try)")).toMatchObject({ by: "Nimal", link: "https://cosmetics.lk/collections/serums" });
    expect(find("Verification: Mismatch (1st try)")?.detail).toBe("Still Active in Shopify (expected Draft): needs a re-draft");
    expect(find("Stock arrived")).toMatchObject({ detail: "Qty 12 · ROP 4 → 6", dateOnly: true });
    expect(find("Stock-out")?.dateOnly).toBe(true);
    expect(find("Hold started")?.by).toBe("Nightly ERP check");
  });

  it("shows lines marked drafted without a click", () => {
    const timeline = buildTimeline({
      ...line({ stage: "DONE", draftClickedDate: "2026-10-05T05:00:00.000Z", draftClickedBy: ALREADY_DRAFTED_BY }),
      attempts: [],
      events: [],
    });
    expect(timeline.map((e) => e.title)).toContain("Already drafted in Shopify");
  });
});

describe("searchHistory", () => {
  const rows = [
    line({ id: "a1", sku: "AB01_1", productTitle: "Rose Serum", cycleNumber: 1 }),
    line({ id: "a2", sku: "AB01_1", productTitle: "Rose Serum (new pack)", cycleNumber: 2 }),
    line({ id: "b1", sku: "CD02_1", productTitle: "Lip Balm" }),
  ];

  it("matches SKU or item name and keeps every cycle of a matching SKU", () => {
    expect(searchHistory(rows, "").map((r) => r.id)).toEqual(["a1", "a2", "b1"]);
    expect(searchHistory(rows, "ab01").map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(searchHistory(rows, "new pack").map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(searchHistory(rows, "balm").map((r) => r.id)).toEqual(["b1"]);
    expect(searchHistory(rows, "zzz")).toEqual([]);
  });
});

describe("HISTORY_FIELDS", () => {
  it("keeps the Download history column order", () => {
    expect(HISTORY_FIELDS).toHaveLength(34);
    expect(HISTORY_FIELDS[0].header).toBe("SKU");
    expect(HISTORY_FIELDS.at(-1)?.header).toBe("ERP 2 enabled again date");
  });
});
