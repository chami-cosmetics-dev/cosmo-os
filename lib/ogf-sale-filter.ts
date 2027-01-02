/** Walk-in POS sources that belong on the OGF mall feed. */
export const OGF_MALL_SOURCE_NAMES = ["pos", "erpnext-pos"] as const;

export type OgfSaleOrderLike = {
  sourceName?: string | null;
  erpnextWarehouse?: string | null;
};

/**
 * Mall feed is OGF walk-in shop sales only.
 * Online / main-warehouse invoices on the same trading company stay out.
 */
export function isOgfMallSaleOrder(order: OgfSaleOrderLike): boolean {
  const sourceName = (order.sourceName ?? "").trim().toLowerCase();
  if (!OGF_MALL_SOURCE_NAMES.includes(sourceName as (typeof OGF_MALL_SOURCE_NAMES)[number])) {
    return false;
  }

  const warehouse = (order.erpnextWarehouse ?? "").trim();
  if (warehouse && !warehouse.startsWith("Shop Warehouse")) {
    return false;
  }

  return true;
}
