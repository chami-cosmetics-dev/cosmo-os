/**
 * Call Conversion — pure rules (no DB). Loading lives in ./call-conversion.ts.
 *
 * - Calls: Call History (ContactAllocationUpdate). Only answered calls count:
 *   N/A (blank), Not Responding, Busy, Wrong Number and Black List are not
 *   counted. Bulk `allocation` rows are not calls.
 * - Every answered call in the range counts, repeat calls to the same customer
 *   included, each credited to the merchant who took it.
 * - Orders: completed Cosmo orders matched by phone, up to today. Each order
 *   goes to the customer's latest answered call BEFORE it, by date and time
 *   (call day = day 0), so it counts once. Per call, the earliest credited order is
 *   the first order; the rest are recurring orders.
 */

import type { CallConversionPlacement } from "@/lib/customer-insight/call-conversion-channel";

/** Call History categories that are not counted as answered calls. */
export const CALL_CONVERSION_NOT_ANSWERED = [
  "n/a",
  "not responding",
  "busy",
  "wrong number",
  "black list",
] as const;

/** Bulk allocation noise, never a call. */
const NOT_A_CALL = new Set(["allocation"]);

export function isAnsweredCallCategory(category: string | null | undefined): boolean {
  const key = (category ?? "").trim().toLowerCase();
  if (!key) return false; // blank shows as N/A
  if (NOT_A_CALL.has(key)) return false;
  return !(CALL_CONVERSION_NOT_ANSWERED as readonly string[]).includes(key);
}

export const CALL_CONVERSION_BUCKETS = [
  { key: "d0_30", label: "0-30 days", min: 0, max: 30 },
  { key: "d31_60", label: "31-60 days", min: 31, max: 60 },
  { key: "d61_90", label: "61-90 days", min: 61, max: 90 },
  { key: "d91_180", label: "91-180 days", min: 91, max: 180 },
  { key: "d181_365", label: "181-365 days", min: 181, max: 365 },
  { key: "over365", label: "Over 1 year", min: 366, max: Infinity },
] as const;

export type CallConversionBucketKey = (typeof CALL_CONVERSION_BUCKETS)[number]["key"];
export type CallConversionBucketCounts = Record<CallConversionBucketKey, number>;

export function emptyBucketCounts(): CallConversionBucketCounts {
  return { d0_30: 0, d31_60: 0, d61_90: 0, d91_180: 0, d181_365: 0, over365: 0 };
}

/** Bucket for a whole-day gap; null for a negative gap (order before the call). */
export function bucketForDays(days: number): CallConversionBucketKey | null {
  if (!Number.isFinite(days) || days < 0) return null;
  for (const bucket of CALL_CONVERSION_BUCKETS) {
    if (days >= bucket.min && days <= bucket.max) return bucket.key;
  }
  return null;
}

/** Calendar days between two YYYY-MM-DD dates (to − from). Same day = 0. */
export function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split("-").map(Number);
  const [ty, tm, td] = toYmd.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** The order fields Table 2 uses to place an order. */
export type CallConversionOrderSource = {
  saleType: "Shop (POS)" | "Online";
  merCode: string;
  assignedMerchant: string;
  posProfile: string;
  warehouse: string;
};

export type CallConversionOrder = {
  orderId: string;
  at: Date;
  /** Order date (Asia/Colombo), YYYY-MM-DD. */
  ymd: string;
  /** Roster key of the merchant who made the sale. */
  merchantKey: string | null;
  /** Purchase Channel: ONLINE merchant or SHOP that placed the order (null = cannot tell). */
  placement?: CallConversionPlacement | null;
  /** Who placed the order, for the call details export (outlet, merchant or location). */
  placedBy?: string;
  /** Order / invoice number, for the call details export. */
  orderRef?: string;
  /** Raw order fields behind the placement, for the call details export. */
  source?: CallConversionOrderSource;
};

/** One answered call in the range. Repeat calls to the same customer are separate entries. */
export type CallConversionCall = {
  /** Call History row id. */
  callId: string;
  contactId: string;
  /** Roster key of the merchant who took this call. */
  merchantKey: string;
  merchantLabel: string;
  /** Roster key / label of the customer's allocated merchant (ContactMaster.assignedMerchant), for Table 3. */
  allocatedKey?: string;
  allocatedLabel?: string;
  callAt: Date;
  /** Call date (Asia/Colombo), YYYY-MM-DD. */
  callYmd: string;
  /** Completed orders credited to this call, oldest first (see assignOrdersToCalls). */
  orders: CallConversionOrder[];
};

function byOrderTime(a: CallConversionOrder, b: CallConversionOrder): number {
  return a.at.getTime() - b.at.getTime() || a.orderId.localeCompare(b.orderId);
}

/**
 * One customer's answered calls + completed orders. Each order is credited to
 * the LATEST call saved before the order was placed, by date AND time, so an
 * order counts once. Call at 11am, order at 9am the same day: not counted for
 * that call. Orders before the first call are ignored; orders after the last
 * call (up to today) go to the last call.
 */
export function assignOrdersToCalls(
  calls: Array<Pick<CallConversionCall, "callId" | "callAt">>,
  orders: CallConversionOrder[]
): Map<string, CallConversionOrder[]> {
  const sorted = [...calls].sort(
    (a, b) => a.callAt.getTime() - b.callAt.getTime() || a.callId.localeCompare(b.callId)
  );
  const out = new Map<string, CallConversionOrder[]>(sorted.map((c) => [c.callId, []]));
  for (const order of orders) {
    let owner: (typeof sorted)[number] | null = null;
    for (const call of sorted) {
      if (call.callAt.getTime() < order.at.getTime()) owner = call;
      else break;
    }
    if (owner) out.get(owner.callId)!.push(order);
  }
  for (const list of out.values()) list.sort(byOrderTime);
  return out;
}

export function firstOrderOf(call: CallConversionCall): CallConversionOrder | null {
  return call.orders[0] ?? null;
}

/** Orders after the first one, until the customer's next answered call. */
export function recurringOrdersOf(call: CallConversionCall): CallConversionOrder[] {
  return call.orders.slice(1);
}

// ---------------------------------------------------------------------------
// Table 1 — First Purchase
// ---------------------------------------------------------------------------

export type FirstPurchaseRow = {
  merchantKey: string;
  merchantLabel: string;
  callsTaken: number;
  activeOrders: number;
  buckets: CallConversionBucketCounts;
  noPurchase: number;
  /** Not-answered calls in the range (N/A, Not Responding, Busy, Wrong Number, Black List). */
  unansweredCalls: number;
};

/** A not-answered call in the range, by the merchant who logged it. */
export type CallConversionUnansweredCall = { merchantKey: string; merchantLabel: string };

export type FirstPurchaseTable = {
  rows: FirstPurchaseRow[];
  totals: Omit<FirstPurchaseRow, "merchantKey" | "merchantLabel">;
};

function emptyFirstPurchaseCounts(): FirstPurchaseTable["totals"] {
  return {
    callsTaken: 0,
    activeOrders: 0,
    buckets: emptyBucketCounts(),
    noPurchase: 0,
    unansweredCalls: 0,
  };
}

function addFirstPurchase(
  target: FirstPurchaseTable["totals"],
  bucket: CallConversionBucketKey | null
): void {
  target.callsTaken += 1;
  if (bucket) {
    target.activeOrders += 1;
    target.buckets[bucket] += 1;
  } else {
    target.noPurchase += 1;
  }
}

/**
 * One count per answered call. Per merchant: calls taken = Active Orders +
 * No purchase; Active Orders = sum of buckets. Unanswered calls sit beside
 * them, so calls taken + unanswered = every call in the range.
 */
export function buildFirstPurchaseTable(
  calls: CallConversionCall[],
  unanswered: CallConversionUnansweredCall[] = []
): FirstPurchaseTable {
  const byMerchant = new Map<string, FirstPurchaseRow>();
  const totals = emptyFirstPurchaseCounts();

  const rowFor = (merchantKey: string, merchantLabel: string): FirstPurchaseRow => {
    let row = byMerchant.get(merchantKey);
    if (!row) {
      row = { merchantKey, merchantLabel, ...emptyFirstPurchaseCounts() };
      byMerchant.set(merchantKey, row);
    }
    return row;
  };

  for (const call of calls) {
    const first = firstOrderOf(call);
    const bucket = first ? bucketForDays(daysBetweenYmd(call.callYmd, first.ymd)) : null;
    addFirstPurchase(rowFor(call.merchantKey, call.merchantLabel), bucket);
    addFirstPurchase(totals, bucket);
  }

  for (const call of unanswered) {
    rowFor(call.merchantKey, call.merchantLabel).unansweredCalls += 1;
    totals.unansweredCalls += 1;
  }

  const rows = [...byMerchant.values()].sort(
    (a, b) =>
      b.callsTaken - a.callsTaken ||
      b.unansweredCalls - a.unansweredCalls ||
      a.merchantLabel.localeCompare(b.merchantLabel, undefined, { sensitivity: "base" })
  );
  return { rows, totals };
}

// ---------------------------------------------------------------------------
// Table 3 — Repeat Orders
// ---------------------------------------------------------------------------

export type RepeatOrdersRow = {
  /** Allocated merchant of the called customer. */
  merchantKey: string;
  merchantLabel: string;
  /** Distinct called customers (contacts) behind the recurring orders. */
  uniqueCustomers: number;
  /** = sum of buckets. */
  recurringOrders: number;
  buckets: CallConversionBucketCounts;
};

export type RepeatOrdersTable = {
  rows: RepeatOrdersRow[];
  totals: Omit<RepeatOrdersRow, "merchantKey" | "merchantLabel">;
};

/**
 * Recurring orders = the completed orders credited to a call after its first
 * order (the one counted in Table 1), whoever placed them. Days run from that
 * FIRST ORDER date (same day = 0). Rows by the customer's allocated merchant.
 * Unique customers = distinct contacts with at least one recurring order (a
 * customer called twice in the range counts once).
 */
export function buildRepeatOrdersTable(
  calls: CallConversionCall[],
  fallback: { key: string; label: string }
): RepeatOrdersTable {
  const byMerchant = new Map<string, RepeatOrdersRow>();
  const totals: RepeatOrdersTable["totals"] = {
    uniqueCustomers: 0,
    recurringOrders: 0,
    buckets: emptyBucketCounts(),
  };
  const customersByMerchant = new Map<string, Set<string>>();
  const allCustomers = new Set<string>();

  for (const call of calls) {
    const key = call.allocatedKey ?? fallback.key;
    let row = byMerchant.get(key);
    if (!row) {
      row = {
        merchantKey: key,
        merchantLabel: call.allocatedLabel ?? fallback.label,
        uniqueCustomers: 0,
        recurringOrders: 0,
        buckets: emptyBucketCounts(),
      };
      byMerchant.set(key, row);
      customersByMerchant.set(key, new Set());
    }
    const first = firstOrderOf(call);
    if (!first) continue;
    const recurring = recurringOrdersOf(call);
    if (recurring.length > 0) {
      customersByMerchant.get(key)!.add(call.contactId);
      allCustomers.add(call.contactId);
    }
    for (const order of recurring) {
      const bucket = bucketForDays(daysBetweenYmd(first.ymd, order.ymd));
      if (!bucket) continue; // cannot happen: orders are sorted, so never before the first
      for (const target of [row, totals]) {
        target.recurringOrders += 1;
        target.buckets[bucket] += 1;
      }
    }
  }

  for (const row of byMerchant.values()) {
    row.uniqueCustomers = customersByMerchant.get(row.merchantKey)!.size;
  }
  totals.uniqueCustomers = allCustomers.size;

  const rows = [...byMerchant.values()].sort(
    (a, b) =>
      b.recurringOrders - a.recurringOrders ||
      a.merchantLabel.localeCompare(b.merchantLabel, undefined, { sensitivity: "base" })
  );
  return { rows, totals };
}
