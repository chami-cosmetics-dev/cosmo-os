/** A successful, complete invoice scan is required before an absent SKU can count as zero. */
export class RopSalesError extends Error {}

export type SaleLine = {
  posting_date: string;
  item_code: string;
  warehouse: string | null;
  stock_qty: number | string;
  is_return: number | string;
  company: string;
  name: string;
  idx: number;
};
export type MonthSales = {
  sku: string;
  warehouse: string;
  units: number;
  movement: boolean;
};
export function addSales(
  lines: SaleLine[],
  totals: Map<string, MonthSales>,
  warehouses: Map<string, string | null>,
  month: string,
) {
  for (const line of lines) {
    if (!line.warehouse || !warehouses.has(line.warehouse)) continue;
    const company = warehouses.get(line.warehouse);
    if (company && company !== line.company)
      throw new RopSalesError(
        `Invoice ${line.name} uses company “${line.company}” for ${line.warehouse}. The warehouse mapping specifies “${company}”.`,
      );
    const units = Number(line.stock_qty);
    if (
      !line.item_code ||
      line.stock_qty == null ||
      String(line.stock_qty).trim() === "" ||
      !Number.isFinite(units) ||
      !line.posting_date?.startsWith(month + "-")
    ) {
      throw new RopSalesError(
        `Check stock quantity, item code and posting date on invoice ${line.name}, line ${line.idx} (${line.warehouse}).`,
      );
    }
    const key = JSON.stringify([line.item_code, line.warehouse]);
    const total = totals.get(key) ?? {
      sku: line.item_code,
      warehouse: line.warehouse,
      units: 0,
      movement: false,
    };
    const returned = Number(line.is_return) === 1;
    total.units += returned ? -Math.abs(units) : units;
    total.movement ||= !returned && units > 0;
    totals.set(key, total);
  }
}
