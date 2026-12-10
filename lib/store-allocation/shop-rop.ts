import type { OsfResolvedColumn } from "@/lib/osf/column-config";

export type RopReference = { key: string; label: string; rop: number };

export function cosmeticsRopReferences(columns: OsfResolvedColumn[], rops: Map<string, number>): RopReference[] {
  const main = columns.find((column) => column.key === "cosmetics_lk" && column.active && column.includeInRop);
  if (!main) return [];
  const shops = columns.filter((column) => column.active && column.includeInRop && column.key.startsWith("cosmo_shop_") && column.erpnextInstanceId === main.erpnextInstanceId);
  return [main, ...shops].map((column) => ({ key: column.key, label: column.label, rop: Math.max(0, rops.get(column.key) ?? 0) }));
}

/** Warehouses whose stock belongs to the combined Cosmetics ROP figure. */
export function cosmeticsStockWarehouses(columns: OsfResolvedColumn[], erpnextInstanceId: string | null): string[] {
  if (!erpnextInstanceId) return [];
  return [...new Set(columns
    .filter((column) => column.active && column.includeInRop &&
      (column.key === "cosmetics_lk" || column.key.startsWith("cosmo_shop_")) &&
      column.erpnextInstanceId === erpnextInstanceId)
    .flatMap((column) => column.warehouses))];
}

/** Reference only: stock and the entire receipt remain at the main warehouse. */
export function referenceAllocation(references: RopReference[], allocated: number, mainStock: number) {
  let remaining = Math.max(0, Math.floor(allocated));
  let availableStock = Math.max(0, mainStock);
  const result = references.map((reference) => {
    const covered = Math.min(availableStock, reference.rop);
    availableStock -= covered;
    const qty = Math.min(remaining, Math.ceil(reference.rop - covered));
    remaining -= qty;
    return { ...reference, qty };
  });
  if (result.length) result[0].qty += remaining;
  return result;
}
