import { expect, it } from "vitest";
import { customerChannelBreakdown } from "./customer-report-presentation";
const summary = (existing: number, fresh: number) => ({ columns: ["A"], rows: [
  { label: "Existing Customers", counts: [existing], total: existing },
  { label: "New Customers", counts: [fresh], total: fresh },
  { label: "Foreign Customers", counts: [50], total: 50 },
] });
it("builds both channel rows and a consistent combined total without adding foreign counts", () => {
  const rows = customerChannelBreakdown(summary(611, 589), summary(510, 501));
  expect(rows[0]).toMatchObject({ total: 1200, percent: 589 / 1200 });
  expect(rows[1]).toMatchObject({ total: 1011, percent: 501 / 1011 });
  expect(rows[2]).toEqual({ channel: "Total", existing: 1121, fresh: 1090, total: 2211, percent: 1090 / 2211 });
});
it("uses zero percentages for empty channels", () => {
  expect(customerChannelBreakdown(summary(0, 0), summary(0, 0)).map(row => row.percent)).toEqual([0, 0, 0]);
});
