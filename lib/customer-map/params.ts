import type { LoyaltyFilter } from "@/lib/customer-map/calc";
import type { CustomerMapFilters } from "@/lib/customer-map/load";

const LOYALTY_FILTERS: readonly LoyaltyFilter[] = ["all", "loyalty", "non_loyalty"];

function isValidYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** `from` / `to` are each optional; `loyalty` defaults to all. */
export function parseCustomerMapFilters(
  searchParams: URLSearchParams
): CustomerMapFilters | { error: string } {
  const fromYmd = searchParams.get("from")?.trim() || undefined;
  const toYmd = searchParams.get("to")?.trim() || undefined;
  if ((fromYmd && !isValidYmd(fromYmd)) || (toYmd && !isValidYmd(toYmd))) {
    return { error: "From and To must be dates (YYYY-MM-DD)." };
  }
  if (fromYmd && toYmd && fromYmd > toYmd) return { error: "From must be on or before To." };

  const raw = searchParams.get("loyalty")?.trim() || "all";
  const loyalty = LOYALTY_FILTERS.find((value) => value === raw);
  if (!loyalty) return { error: "Loyalty must be all, loyalty or non_loyalty." };

  return { fromYmd, toYmd, loyalty, ...(searchParams.get("history") === "1" ? { withHistory: true } : {}) };
}

