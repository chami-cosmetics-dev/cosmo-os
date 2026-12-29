import type { InputRow } from "./calculate";
import type { MonthSales } from "./live-sales";
import type { readProducts } from "./live";

export type CatalogItem = Pick<InputRow, "sku" | "name" | "brand" | "base">;
export const catalogOnlyReason = "No active ERP item matched in the selected warehouses";

export type PreviewWarehouse = {
  warehouse: string;
  warehouseId: string;
  instanceId: string;
  instanceName: string;
  type: InputRow["type"];
};
export function assembleRows(
  snapshot: Omit<Awaited<ReturnType<typeof readProducts>>, "catalogItems">,
  scope: PreviewWarehouse[],
  monthly: Map<string, MonthSales>[],
): InputRow[] {
  if (monthly.length !== 3)
    throw Error("Three completed invoice months are required.");
  const rows: InputRow[] = [];
  const mapping = new Map(
    snapshot.warehouses.map((w, index) => [w.id, { index, valid: w.valid }]),
  );
  for (const p of snapshot.products)
    for (const w of scope) {
      if (w.instanceId !== snapshot.instanceId) continue;
      const location = mapping.get(w.warehouseId);
      const level = p.levels.find((l) => l.index === location?.index);
      const issue = !location?.valid
        ? "Invalid ERP warehouse mapping"
        : level?.current === null
          ? "Invalid ERP reorder configuration"
          : "";
      const movement = monthly.map((m) =>
        m.get(JSON.stringify([p.erpSku, w.warehouse])),
      );
      rows.push({
        sku: p.sku,
        name: p.name,
        brand: p.brand,
        base: p.base,
        supplier: p.supplier,
        instance: w.instanceName,
        instanceId: w.instanceId,
        version: p.version,
        sourceIssue: issue,
        warehouse: w.warehouse,
        warehouseId: w.warehouseId,
        type: w.type,
        priority: p.priority,
        allowed: p.allowed,
        current: level?.current ?? null,
        sales: movement.map((m) => (issue ? null : (m?.units ?? 0))),
        movement: issue ? null : movement.some((m) => m?.movement),
      });
    }
  return rows;
}
