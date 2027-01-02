export const DEFAULT_ERROR_NUMBERS = ["123455555", "123456780", "123456789"];

// Sheet1 D:E in the supplied December workbook. Unmapped warehouses retain their name.
export const OUTLET_ALIASES: Record<string, string> = {
  "Shop Warehouse - Chami": "GCC Shop Warehouse - Cosmo",
  "Main Warehouse - Chami": "GCC Shop Warehouse - Cosmo",
  "Shop Warehouse - MNK": "Cool Planet Nugegoda Shop Warehouse - Cosmo",
  "Shop Warehouse - AJS": "Kiribathgoda Shop Warehouse - Cosmo",
  "Main Warehouse - AJS": "Kiribathgoda Shop Warehouse - Cosmo",
  "Shop Warehouse - DRO": "Maharagama Shop Warehouse - Cosmo",
  "Shop Warehouse - SPK": "Nittambuwa Shop Warehouse - Cosmo",
  "Shop Warehouse - USP": "OGF Shop Warehouse - Cosmo",
  "Shop Warehouse - LWK": "OGF Shop Warehouse - Cosmo",
  "Shop Warehouse - LMJ": "Pepiliyana Shop Warehouse - Cosmo",
  "Shop Warehouse - DTD": "Negombo Shop Warehouse - Cosmo",
  "Main Warehouses - Pevi": "Online", "Main Warehouse - SPK": "Online",
  "Main Warehouse - DTD": "Online", "Main Warehouse - Cosmo": "Online",
};

export function errorNumberPhone(value: string | null | undefined) {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("94")) return digits.slice(2);
  if (digits.length === 10 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}
export type ErrorNumberInvoice = {
  id: string; invoice: string; erpInvoice: string; date: string;
  customerPhone: string; shippingPhone: string; warehouse: string; merchant: string;
  pos: boolean; status: string;
};
export type ErrorNumberRow = {
  key: string; label: string; level: "phone" | "outlet" | "merchant" | "total";
  counts: number[]; total: number;
};
export function buildErrorNumbersReport(invoices: ErrorNumberInvoice[], from: string, to: string, numbers = DEFAULT_ERROR_NUMBERS) {
  const days: string[] = [];
  for (const date = new Date(`${from}T00:00:00Z`); date.toISOString().slice(0, 10) <= to; date.setUTCDate(date.getUTCDate() + 1)) {
    days.push(date.toISOString().slice(0, 10));
    if (days.length > 93) throw new Error("Select a date range of up to 93 days");
  }
  const dayIndex = new Map(days.map((day, i) => [day, i]));
  const errorNumbers = new Set(numbers.map(errorNumberPhone).filter(Boolean));
  const rows = new Map<string, ErrorNumberRow>();
  const details: ErrorNumberInvoice[] = [];
  const seen = new Set<string>();
  const total: ErrorNumberRow = { key: "total", label: "Grand Total", level: "total", counts: days.map(() => 0), total: 0 };
  for (const invoice of invoices) {
    const day = dayIndex.get(invoice.date);
    if (day === undefined || !invoice.pos || !invoice.invoice || seen.has(invoice.id)) continue;
    if (["voided", "returned to store", "returned_to_store"].includes(invoice.status.toLowerCase())) continue;
    // The workbook classifies SHIPPING_PHONE, then groups the CUSTOMER_PHONE field.
    if (!errorNumbers.has(errorNumberPhone(invoice.shippingPhone))) continue;
    seen.add(invoice.id);
    const phone = errorNumberPhone(invoice.customerPhone) || "(blank)";
    const outlet = OUTLET_ALIASES[invoice.warehouse] || invoice.warehouse || "Unmapped outlet";
    const merchant = invoice.merchant.trim() || "Unassigned";
    details.push({ ...invoice, warehouse: outlet, merchant });
    const groups: [string[], ErrorNumberRow["level"], string][] = [
      [[phone], "phone", phone], [[phone, outlet], "outlet", outlet], [[phone, outlet, merchant], "merchant", merchant],
    ];
    for (const [path, level, label] of groups) {
      const key = JSON.stringify(path);
      const row = rows.get(key) ?? { key, label, level, counts: days.map(() => 0), total: 0 };
      row.counts[day]++; row.total++; rows.set(key, row);
    }
    total.counts[day]++; total.total++;
  }
  const sorted = [...rows.values()].sort((a, b) => {
    const ap: string[] = JSON.parse(a.key), bp: string[] = JSON.parse(b.key);
    for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
      const comparison = ap[i].localeCompare(bp[i], "en", { numeric: true });
      if (comparison) return comparison;
    }
    return ap.length - bp.length;
  });
  return { from, to, numbers, days, rows: [...sorted, total], details, total: total.total };
}
export type ErrorNumbersReport = ReturnType<typeof buildErrorNumbersReport>;
