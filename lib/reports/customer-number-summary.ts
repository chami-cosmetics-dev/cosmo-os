import { errorNumberPhone, OUTLET_ALIASES, type ErrorNumberInvoice } from "./error-numbers";

export type CustomerNumberInvoice = ErrorNumberInvoice & {
  customerKey: string; customerAddedOn: string | null;
};
const outlets = ["Cool Planet Nugegoda", "GCC Shop", "Kiribathgoda Shop", "Maharagama Shop", "Negombo Shop", "OGF Shop", "Pepiliyana Shop"];
export type CustomerNumberSummary = { columns: string[]; rows: { label: string; counts: number[]; total: number }[] };
export function buildCustomerNumberSummaries(invoices: CustomerNumberInvoice[], from: string, to: string) {
  const groups = { outlet: new Map<string, Map<string, number>>(), online: new Map<string, Map<string, number>>() };
  for (const outlet of outlets) groups.outlet.set(outlet, new Map());
  // Resolve the earliest known registration once for the whole period, independent of invoice order.
  const addedDates = new Map<string, string>();
  for (const invoice of invoices) if (invoice.customerAddedOn) {
    const previous = addedDates.get(invoice.customerKey);
    if (!previous || invoice.customerAddedOn < previous) addedDates.set(invoice.customerKey, invoice.customerAddedOn);
  }
  for (const invoice of invoices) {
    if (!invoice.invoice || invoice.date < from || invoice.date > to || ["voided", "returned to store", "returned_to_store"].includes(invoice.status.toLowerCase())) continue;
    const phone = errorNumberPhone(invoice.customerPhone || invoice.shippingPhone);
    const foreign = phone === "123455555", forcedNew = phone === "123456789";
    const added = addedDates.get(invoice.customerKey);
    const category = foreign ? 2 : forcedNew ? 1 : added && added < from ? 0 : added && added <= to ? 1 : 3;
    const warehouse = OUTLET_ALIASES[invoice.warehouse] || invoice.warehouse;
    const outletLabel = warehouse.replace(/ Warehouse - Cosmo$/i, "").trim();
    const label = invoice.pos ? (outletLabel === "Cool Planet Nugegoda Shop" ? "Cool Planet Nugegoda" : outletLabel) || "Unmapped outlet" : invoice.merchant.trim() || "DM-General";
    const group = invoice.pos ? groups.outlet : groups.online;
    const customers = group.get(label) ?? new Map<string, number>();
    // Placeholder numbers represent unrelated people; retain one count per invoice.
    const key = foreign || forcedNew ? `invoice:${invoice.id}` : invoice.customerKey;
    customers.set(key, category);
    group.set(label, customers);
  }
  function summarize(group: Map<string, Map<string, number>>, ordered?: string[]): CustomerNumberSummary {
    const columns = ordered ? [...ordered, ...[...group.keys()].filter(k => !ordered.includes(k)).sort()] : [...group.keys()].sort((a,b) => a.localeCompare(b));
    const labels = ["Existing Customers", "New Customers", "Foreign Customers", "Unmatched Customers"];
    const rows = labels.map((label, category) => {
      const counts = columns.map(column => [...group.get(column)!.values()].filter(value => value === category).length);
      return { label, counts, total: counts.reduce((a,b) => a+b,0) };
    }).filter(row => row.label !== "Unmatched Customers" || row.total > 0);
    const counts = columns.map(column => group.get(column)!.size);
    rows.push({ label: "Grand Total", counts, total: counts.reduce((a,b) => a+b,0) });
    return { columns, rows };
  }
  return { outletCustomers: summarize(groups.outlet, outlets), onlineCustomers: summarize(groups.online) };
}
