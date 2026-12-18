/**
 * Item Trends priority filtering. Cosmo OS compares the ERP value as written; Vault OS's ERPs
 * word them differently, so there they are read as the Stock Health statuses (Top,
 * "Top Priority / WS", Low, Newly Added, Discontinue).
 */
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { matchesPriorityFilter, resolveProductPriority } from "@/lib/osf/assist-window";
import { stockHealthStatusOf } from "@/lib/stock-health/calc";

type Priority = string | null | undefined;

/** The priority shown on (and filtered against) a Stock Trends row. */
export function itemTrendsPriority(erp1: Priority, erp2: Priority): string | null {
  const raw = resolveProductPriority(erp1, erp2);
  if (!isVaultOsDeployment()) return raw;
  const status = stockHealthStatusOf(raw);
  return status === "Blank" ? raw : status;
}

export function matchesItemTrendsPriority(erp1: Priority, erp2: Priority, filter: Priority): boolean {
  const wanted = (filter ?? "").trim();
  if (isVaultOsDeployment() && wanted && wanted.toLowerCase() !== "all") {
    const status = stockHealthStatusOf(wanted);
    if (status !== "Blank") return stockHealthStatusOf(resolveProductPriority(erp1, erp2)) === status;
  }
  return matchesPriorityFilter(erp1, erp2, filter);
}
