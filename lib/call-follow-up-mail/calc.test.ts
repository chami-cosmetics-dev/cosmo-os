import { describe, expect, it } from "vitest";

import {
  addDaysYmd,
  buildCallFollowUpOverview,
  isCallFollowUpFollowUpDue,
  sumCountRows,
  buildCallFollowUpSummary,
  buildFixedCategorySummary,
  callFollowUpExcelFileName,
  callWindowFor,
  formatPurchaseMonthLabel,
  isValidMonth,
  isValidYmd,
  normalizeCallFollowUpStatus,
  purchaseMonthBounds,
  resolveCallFollowUpStatus,
  type CallFollowUpPhoneRow,
} from "@/lib/call-follow-up-mail/calc";
import type { CallFollowUpStatus } from "@/lib/call-follow-up-mail/constants";

describe("call window", () => {
  it("starts on the 1st of the month after the selected month and ends today", () => {
    expect(callWindowFor("2026-07", "2026-11-26")).toEqual({
      fromYmd: "2026-08-01",
      toYmd: "2026-11-26",
      empty: false,
    });
  });

  it("rolls December into January", () => {
    expect(callWindowFor("2026-12", "2027-01-05").fromYmd).toBe("2027-01-01");
  });

  it("is empty when the window starts after today", () => {
    expect(callWindowFor("2026-11", "2026-11-26").empty).toBe(true);
  });

  it("is not empty on the window's first day", () => {
    expect(callWindowFor("2026-10", "2026-11-01").empty).toBe(false);
  });
});

describe("month helpers", () => {
  it("bounds and label", () => {
    expect(purchaseMonthBounds("2026-02")).toEqual({ fromYmd: "2026-02-01", toYmd: "2026-02-28" });
    expect(purchaseMonthBounds("2028-02").toYmd).toBe("2028-02-29");
    expect(formatPurchaseMonthLabel("2026-07")).toBe("July 2026");
  });

  it("validates inputs", () => {
    expect(isValidMonth("2026-07")).toBe(true);
    expect(isValidMonth("2026-13")).toBe(false);
    expect(isValidYmd("2026-12-05")).toBe(true);
    expect(isValidYmd("2026-02-30")).toBe(false);
  });
});

describe("status", () => {
  const window = callWindowFor("2026-07", "2026-11-26");

  it("uses Current status when Last Contacted is inside the window", () => {
    expect(
      resolveCallFollowUpStatus({
        currentStatus: "Interested",
        lastContactedAt: "2026-08-01T00:10:00+05:30",
        window,
      })
    ).toBe("Interested");
  });

  it("is N/A when Last Contacted is before the window", () => {
    expect(
      resolveCallFollowUpStatus({
        currentStatus: "Interested",
        lastContactedAt: "2026-07-31T23:59:00+05:30",
        window,
      })
    ).toBe("N/A");
  });

  it("is N/A when never contacted or the window is empty", () => {
    expect(resolveCallFollowUpStatus({ currentStatus: "Busy", lastContactedAt: null, window })).toBe("N/A");
    expect(
      resolveCallFollowUpStatus({
        currentStatus: "Busy",
        lastContactedAt: "2026-11-20T10:00:00+05:30",
        window: callWindowFor("2026-11", "2026-11-26"),
      })
    ).toBe("N/A");
  });

  it("maps unknown or blank statuses to N/A, case-insensitively matches known ones", () => {
    expect(normalizeCallFollowUpStatus("Some old category")).toBe("N/A");
    expect(normalizeCallFollowUpStatus("")).toBe("N/A");
    expect(normalizeCallFollowUpStatus("interested-sms")).toBe("Interested-SMS");
    expect(normalizeCallFollowUpStatus("not interested in call")).toBe(
      "Not Interested in call",
    );
    expect(normalizeCallFollowUpStatus("Not Interested in SMS")).toBe(
      "Not Interested in SMS",
    );
    expect(normalizeCallFollowUpStatus(" Black List ")).toBe("Black List");
  });
});

describe("summary", () => {
  function rows(spec: Array<[CallFollowUpStatus, number]>): CallFollowUpPhoneRow[] {
    const out: CallFollowUpPhoneRow[] = [];
    let n = 0;
    for (const [status, count] of spec) {
      for (let i = 0; i < count; i += 1) {
        n += 1;
        const phone = `0770000${String(n).padStart(3, "0")}`;
        out.push({ phoneKey: phone, phone, status, lastContactedAt: null });
      }
    }
    return out;
  }

  it("matches the spec example (100 numbers → 78 Excel rows)", () => {
    const summary = buildCallFollowUpSummary(
      rows([
        ["Interested", 7],
        ["Not Interested", 3],
        ["Interested-SMS", 4],
        ["Contacted", 5],
        ["Wrong Number", 2],
        ["Black List", 1],
        ["Not Responding", 5],
        ["Busy", 3],
        ["N/A", 70],
      ])
    );
    expect(summary.counts.map((c) => [c.status, c.count])).toEqual([
      ["Interested", 7],
      ["Not Interested", 3],
      ["Not Interested in call", 0],
      ["Not Interested in SMS", 0],
      ["Interested-SMS", 4],
      ["Contacted", 5],
      ["Wrong Number", 2],
      ["Black List", 1],
      ["Not Responding", 5],
      ["Busy", 3],
      ["N/A", 70],
    ]);
    expect(summary.grandTotal).toBe(100);
    expect(summary.followUpRows).toHaveLength(78);
    expect(summary.followUpRows[0].status).toBe("N/A");
    expect(summary.followUpRows.at(-1)?.status).toBe("Busy");
  });

  it("all zeros when a merchant has no customers", () => {
    const summary = buildCallFollowUpSummary([]);
    expect(summary.grandTotal).toBe(0);
    expect(summary.counts.every((c) => c.count === 0)).toBe(true);
    expect(summary.followUpRows).toEqual([]);
  });

  it("counts a phone number once, keeping the newest Last Contacted", () => {
    const summary = buildCallFollowUpSummary([
      { phoneKey: "94771234567", phone: "0771234567", status: "N/A", lastContactedAt: null },
      {
        phoneKey: "94771234567",
        phone: "+94771234567",
        status: "Interested",
        lastContactedAt: new Date("2026-09-01T10:00:00+05:30"),
      },
    ]);
    expect(summary.grandTotal).toBe(1);
    expect(summary.counts.find((c) => c.status === "Interested")?.count).toBe(1);
    expect(summary.followUpRows).toEqual([]);
  });
});

describe("excel file name", () => {
  it("uses [merchant] - [date] and strips unsafe characters", () => {
    expect(callFollowUpExcelFileName("Sandali(MER91)", "2026-12-05")).toBe("Sandali(MER91) - 2026-12-05.xlsx");
    expect(callFollowUpExcelFileName("Sanda/semini", "2026-12-05")).toBe("Sanda-semini - 2026-12-05.xlsx");
  });
});

describe("fixed-email mail breakdown", () => {
  const row = (phone: string, category: string | undefined) => ({
    phoneKey: phone,
    phone,
    status: "N/A" as const,
    lastContactedAt: null,
    category,
  });

  it("counts ERROR NUMBER, Not Allocated, then unlisted merchants A–Z; every number in the Excel", () => {
    const summary = buildFixedCategorySummary([
      row("0771", "Zara(MER9) (unlisted merchant)"),
      row("0772", "ERROR NUMBER"),
      row("0773", "Not Allocated"),
      row("0774", undefined),
      row("0775", "Amal (unlisted merchant)"),
      row("0776", "ERROR NUMBER"),
    ]);
    expect(summary.kind).toBe("category");
    expect(summary.counts).toEqual([
      { status: "ERROR NUMBER", count: 2 },
      { status: "Not Allocated", count: 2 },
      { status: "Amal (unlisted merchant)", count: 1 },
      { status: "Zara(MER9) (unlisted merchant)", count: 1 },
    ]);
    expect(summary.grandTotal).toBe(6);
    expect(summary.followUpRows).toHaveLength(6);
    expect(summary.followUpRows[0]).toEqual({ phone: "0772", status: "ERROR NUMBER" });
  });

  it("always shows the ERROR NUMBER and Not Allocated rows, even at 0", () => {
    const summary = buildFixedCategorySummary([]);
    expect(summary.counts).toEqual([
      { status: "ERROR NUMBER", count: 0 },
      { status: "Not Allocated", count: 0 },
    ]);
    expect(summary.grandTotal).toBe(0);
  });
});

describe("summary mail (all merchants)", () => {
  const r = (phone: string, status: CallFollowUpStatus, category?: string): CallFollowUpPhoneRow => ({
    phoneKey: phone,
    phone,
    status,
    lastContactedAt: null,
    category,
  });

  it("one row per merchant (zeros when empty), NOT ALLOCATED split, same numbers as the mails", () => {
    const sandali = [r("0771", "Interested"), r("0772", "N/A"), r("0772", "N/A")];
    const fixed = [
      r("0781", "Busy", "ERROR NUMBER"),
      r("0782", "N/A", "Not Allocated"),
      r("0783", "Contacted", "Senuja (unlisted merchant)"),
    ];
    const overview = buildCallFollowUpOverview({
      merchants: [
        { key: "MER91", name: "Sandali(MER91)", group: "online", rows: sandali },
        { key: "MER1", name: "Empty(MER1)", group: "online", rows: [] },
        { key: "Naduni", name: "Naduni", group: "shop", rows: [] },
      ],
      fixedRows: fixed,
    });

    expect(overview.online.map((row) => [row.name, row.grandTotal])).toEqual([
      ["Sandali(MER91)", 2],
      ["Empty(MER1)", 0],
    ]);
    expect(overview.online[0].counts).toEqual(buildCallFollowUpSummary(sandali).counts);
    expect(overview.shop).toHaveLength(1);
    expect(overview.shop[0].counts.every((c) => c.count === 0)).toBe(true);

    expect(overview.notAllocated.map((row) => [row.name, row.grandTotal])).toEqual([
      ["ERROR NUMBER", 1],
      ["Not allocated", 2],
    ]);
    expect(overview.notAllocated[0].counts.find((c) => c.status === "Busy")?.count).toBe(1);
    // Fixed mail grand total = ERROR NUMBER + Not allocated.
    expect(overview.notAllocated[0].grandTotal + overview.notAllocated[1].grandTotal).toBe(
      buildFixedCategorySummary(fixed).grandTotal
    );
  });
});

describe("follow-up", () => {
  const run = {
    followUpEnabled: true,
    firstSentDate: "2026-12-01",
    followUpDays: 14,
    followUpDoneAt: null,
    sendTime: "09:00",
  };

  it("is due N days after the earliest successful send, from the send time", () => {
    expect(addDaysYmd("2026-12-25", 14)).toBe("2027-01-08");
    expect(isCallFollowUpFollowUpDue(run, "2026-12-14", "23:00")).toBe(false);
    expect(isCallFollowUpFollowUpDue(run, "2026-12-15", "08:59")).toBe(false);
    expect(isCallFollowUpFollowUpDue(run, "2026-12-15", "09:00")).toBe(true);
    expect(isCallFollowUpFollowUpDue(run, "2026-12-16", "00:05")).toBe(true);
  });

  it("is never due when not ticked for the run, nothing was sent, or already done", () => {
    expect(isCallFollowUpFollowUpDue({ ...run, followUpEnabled: false }, "2026-12-20", "10:00")).toBe(false);
    expect(isCallFollowUpFollowUpDue({ ...run, firstSentDate: null }, "2026-12-20", "10:00")).toBe(false);
    expect(isCallFollowUpFollowUpDue({ ...run, followUpDoneAt: new Date() }, "2026-12-20", "10:00")).toBe(false);
  });

  it("fixed-email mail counts = ERROR NUMBER + Not allocated", () => {
    const overview = buildCallFollowUpOverview({
      merchants: [],
      fixedRows: [
        { phoneKey: "1", phone: "1", status: "Busy", lastContactedAt: null, category: "ERROR NUMBER" },
        { phoneKey: "2", phone: "2", status: "N/A", lastContactedAt: null, category: "Not Allocated" },
      ],
    });
    const fixed = sumCountRows(overview.notAllocated);
    expect(fixed.grandTotal).toBe(2);
    expect(fixed.counts.find((c) => c.status === "Busy")?.count).toBe(1);
    expect(fixed.counts.find((c) => c.status === "N/A")?.count).toBe(1);
  });
});
