import { describe, expect, it } from "vitest";
import { merchantReviewReportSchedule } from "./merchant-review-report-schedule";
describe("Review report schedule in Sri Lanka", () => {
  it("starts at local Tuesday midnight and schedules delivery for 9am", () => {
    expect(merchantReviewReportSchedule(new Date("2026-12-14T18:29:59Z"))).toBeNull();
    expect(merchantReviewReportSchedule(new Date("2026-12-14T18:30:00Z"))).toEqual({ kind: "weekly", scheduledDate: "2026-12-15",
      range: { from: "2026-12-01", to: "2026-12-14" }, sendAt: new Date("2026-12-15T03:30:00Z") });
  });
  it("includes the whole previous month on the 1st, including year rollover", () => {
    expect(merchantReviewReportSchedule(new Date("2026-12-31T18:30:00Z"))).toMatchObject({ kind: "monthly", scheduledDate: "2027-01-01", range: { from: "2026-12-01", to: "2026-12-31" } });
  });
  it("makes one monthly run when the 1st is also a Tuesday", () => {
    expect(merchantReviewReportSchedule(new Date("2027-06-01T00:00:00Z"))).toMatchObject({ kind: "monthly", range: { from: "2027-05-01", to: "2027-05-31" } });
  });
  it("handles leap-year month ends and does not schedule ordinary weekdays", () => {
    expect(merchantReviewReportSchedule(new Date("2028-03-01T00:00:00Z"))?.range).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(merchantReviewReportSchedule(new Date("2026-12-14T00:00:00Z"))).toBeNull();
  });
});
