import type { CustomerNumberSummary } from "./customer-number-summary";
export const CUSTOMER_COLORS = { darkBlue: "1F4E78", blue: "2F75B5", paleBlue: "D6E5F2", green: "387D22", orange: "ED7D31", foreign: "087FA5", brightGreen: "00C853" };
export function customerChannelBreakdown(outlet: CustomerNumberSummary, online: CustomerNumberSummary) {
  const rows = [["Shop", outlet], ["Online", online]].map(([channel, summary]) => {
    const data = summary as CustomerNumberSummary;
    const existing = data.rows.find(row => row.label === "Existing Customers")?.total ?? 0;
    const fresh = data.rows.find(row => row.label === "New Customers")?.total ?? 0;
    return { channel: channel as string, existing, fresh, total: existing + fresh, percent: existing + fresh ? fresh / (existing + fresh) : 0 };
  });
  const existing = rows.reduce((sum, row) => sum + row.existing, 0), fresh = rows.reduce((sum, row) => sum + row.fresh, 0);
  return [...rows, { channel: "Total", existing, fresh, total: existing + fresh, percent: existing + fresh ? fresh / (existing + fresh) : 0 }];
}

