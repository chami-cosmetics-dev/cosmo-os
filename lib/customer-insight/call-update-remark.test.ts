import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { buildCallQueueSalesReportWorkbook } from "@/lib/customer-insight/call-queue-report-export";
import type { CallQueueReportRow } from "@/lib/customer-insight/call-queue-report";
import { latestCallUpdateRemark } from "@/lib/customer-insight/call-update-remark";

function at(iso: string): Date {
  return new Date(iso);
}

describe("latestCallUpdateRemark", () => {
  it("uses the newest non-empty call-update remark", () => {
    const remark = latestCallUpdateRemark([
      { createdAt: at("2026-01-01T00:00:00.000Z"), remark: "no answer", outcome: "general" },
      { createdAt: at("2026-01-02T00:00:00.000Z"), remark: "   ", outcome: "general" },
      {
        createdAt: at("2026-01-03T00:00:00.000Z"),
        remark: " will buy next week ",
        outcome: "general",
      },
    ]);
    expect(remark).toBe("will buy next week");
  });

  it("keeps an older call remark when a later call has none", () => {
    const remark = latestCallUpdateRemark([
      { createdAt: at("2026-01-01T00:00:00.000Z"), remark: "asked to call Friday", outcome: "general" },
      { createdAt: at("2026-01-04T00:00:00.000Z"), remark: null, outcome: "general" },
    ]);
    expect(remark).toBe("asked to call Friday");
  });

  it("ignores loyalty remarks", () => {
    const remark = latestCallUpdateRemark([
      { createdAt: at("2026-01-01T00:00:00.000Z"), remark: "busy at work", outcome: "general" },
      {
        createdAt: at("2026-01-05T00:00:00.000Z"),
        remark: "does not want gold",
        outcome: "not_interested",
      },
    ]);
    expect(remark).toBe("busy at work");
  });

  it("counts a legacy row with no outcome", () => {
    const remark = latestCallUpdateRemark([
      { createdAt: at("2026-01-01T00:00:00.000Z"), remark: "left voicemail", outcome: null },
    ]);
    expect(remark).toBe("left voicemail");
  });

  it("returns null when no call remark exists", () => {
    expect(
      latestCallUpdateRemark([
        { createdAt: at("2026-01-01T00:00:00.000Z"), remark: "declined", outcome: "not_interested" },
      ])
    ).toBeNull();
  });
});

function reportRow(remark: string | null): CallQueueReportRow {
  return {
    queueId: "q1",
    contactId: "c1",
    name: "Jane",
    phoneNumber: "0770000000",
    merchantLabel: "Nimal",
    assignedAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    category: "Contacted",
    lifetimeTotalAtAssign: 1000,
    salesAfterAssignment: 0,
    salesAfterContact: 0,
    firstContactAfterAssignAt: "2026-01-02T00:00:00.000Z",
    remark,
    loyaltyOutreachStatus: null,
    loyaltyStage: null,
  };
}

describe("buildCallQueueSalesReportWorkbook", () => {
  it("writes the merchant call remark in the Remark column", () => {
    const { buffer } = buildCallQueueSalesReportWorkbook({
      rows: [reportRow("=will buy next week")],
    });
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { raw: false });
    expect(rows[0]?.Remark).toBe("=will buy next week");
    const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
    let remarkCol = -1;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const header = sheet[XLSX.utils.encode_cell({ r: 0, c })];
      if (header?.v === "Remark") remarkCol = c;
    }
    const cell = sheet[XLSX.utils.encode_cell({ r: 1, c: remarkCol })];
    expect(cell?.t).toBe("s");
  });

  it("leaves Remark blank when the merchant did not add one", () => {
    const { buffer } = buildCallQueueSalesReportWorkbook({
      rows: [reportRow(null)],
    });
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, {
      raw: false,
      defval: "",
    });
    expect(rows[0]?.Remark).toBe("");
  });
});
