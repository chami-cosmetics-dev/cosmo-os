/**
 * Call Conversion — Table 2 (Purchase Channel): who placed each first order.
 * Pure rules (no DB); the loader passes each order's fields.
 *
 * Shop vs online = POS sale (ERP is_pos = 1 → Order.sourceName "erpnext-pos";
 * Shopify POS → "pos"). Orders are never split by company / location.
 * - ONLINE (not a POS sale) → the merchant who made the sale: MER coupon on
 *   the order, else the order's assigned merchant (resolveOrderMerchantKey,
 *   as in Purchase Performance). One ONLINE column per merchant, shop
 *   merchants included (shop online, e.g. Imandi).
 * - SHOP (POS sale) → the shop: Cosmetics.lk POS profile / warehouse (Book
 *   Notes map), else the selling merchant's shop (Staff → employee profile
 *   outlet), whoever issued it.
 * A web order (600 series) with no merchant → DM - General.
 * An order that fits neither (online with no merchant, POS sale with no
 * known shop) has no column; it is counted as "not matched" and shown as a note.
 */

import { BOOK_NOTE_OUTLET_SHOP_MAP } from "@/lib/book-notes/shop-outlet-map";
import { firstOrderOf, type CallConversionCall } from "@/lib/customer-insight/call-conversion-calc";

export const CALL_CONVERSION_SHOP_COLUMNS = [
  { key: "ogf", label: "OGF" },
  { key: "cool_planet", label: "Cool Planet" },
  { key: "kiribathgoda", label: "Kiribathgoda" },
  { key: "maharagama", label: "Maharagama" },
  { key: "galle", label: "Galle" },
  { key: "negombo", label: "Negambo" },
  { key: "pepiliyana", label: "Pepiliyana" },
] as const;

export type CallConversionShopKey = (typeof CALL_CONVERSION_SHOP_COLUMNS)[number]["key"];

/** Where a first order was placed: an ONLINE merchant column or a SHOP column. */
export type CallConversionPlacement =
  | { group: "online"; key: string; label: string }
  | { group: "shop"; key: CallConversionShopKey; label: string };

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/** Shop column ↔ Settings → Outlets name (Book Notes map). */
const SHOP_BY_OUTLET: Record<string, CallConversionShopKey> = {
  ogf: "ogf",
  coolplanet: "cool_planet",
  kiribathgoda: "kiribathgoda",
  maharagama: "maharagama",
  galle: "galle",
  negombo: "negombo",
  pepiliyana: "pepiliyana",
};

const SHOP_BY_POS_PROFILE = new Map<string, CallConversionShopKey>();
const SHOP_BY_WAREHOUSE = new Map<string, CallConversionShopKey>();
for (const m of BOOK_NOTE_OUTLET_SHOP_MAP) {
  const shop = shopChannelForOutletName(m.outletName);
  if (!shop) continue;
  if (m.cosmeticsPosProfile) SHOP_BY_POS_PROFILE.set(norm(m.cosmeticsPosProfile), shop);
  for (const wh of m.cosmeticsWarehouses) SHOP_BY_WAREHOUSE.set(norm(wh), shop);
  // Shop POS profiles named by trading code, e.g. "MNK POS" (Cool Planet), "LMJ POS" (Pepiliyana).
  SHOP_BY_POS_PROFILE.set(`${norm(m.tradingShortName)} pos`, shop);
}

/**
 * Words that name a shop inside a warehouse / POS profile name, e.g.
 * "Stores - LMJ" or "Pepiliyana Stores" → Pepiliyana. Trading codes + outlet
 * names (Book Notes map) and common spellings.
 */
const SHOP_WORDS: Array<[RegExp, CallConversionShopKey]> = [];
for (const m of BOOK_NOTE_OUTLET_SHOP_MAP) {
  const shop = shopChannelForOutletName(m.outletName);
  if (!shop) continue;
  SHOP_WORDS.push([new RegExp(`\\b${m.tradingShortName.toLowerCase()}\\b`), shop]);
}
SHOP_WORDS.push(
  [/\bogf\b/, "ogf"],
  [/\bcool\s*planet\b/, "cool_planet"],
  [/\bkiribathgoda\b/, "kiribathgoda"],
  [/\bmaharagama\b/, "maharagama"],
  [/\bgalle\b|\bgcc\b/, "galle"],
  [/\bnegombo\b|\bnegambo\b/, "negombo"],
  [/\bpepiliyana\b/, "pepiliyana"]
);

/** Shop named anywhere in a warehouse / POS profile name, or null. */
export function shopFromName(name: string | null | undefined): CallConversionShopKey | null {
  const text = norm(name);
  if (!text) return null;
  for (const [re, shop] of SHOP_WORDS) if (re.test(text)) return shop;
  return null;
}

/** Shop column for a Settings → Outlets name (e.g. "CoolPlanet"), or null. */
export function shopChannelForOutletName(
  outletName: string | null | undefined
): CallConversionShopKey | null {
  return SHOP_BY_OUTLET[norm(outletName).replace(/\s+/g, "")] ?? null;
}

export function shopLabel(key: CallConversionShopKey): string {
  return CALL_CONVERSION_SHOP_COLUMNS.find((c) => c.key === key)?.label ?? key;
}

const POS_SOURCE_NAMES = new Set(["pos", "erpnext-pos"]);

/** POS sale = shop sale (ERP is_pos = 1 is stored as sourceName "erpnext-pos"). */
export function isPosSale(sourceName: string | null | undefined): boolean {
  return POS_SOURCE_NAMES.has(norm(sourceName));
}

export type CallConversionOrderPlaceInput = {
  sourceName: string | null;
  posProfile: string | null;
  erpnextWarehouse: string | null;
  /** Roster key of the selling merchant (resolveOrderMerchantKey). */
  merchantKey: string | null;
  /** Display name of the selling merchant. */
  merchantLabel: string | null;
  /** Order name / number / invoice id (for the 600-series web rule). */
  orderRefs?: Array<string | null>;
};

/** Who gets a web order (600 series) that has no merchant on it. */
export type CallConversionWebFallback = { key: string; label: string };

const isWebSeries600 = (order: CallConversionOrderPlaceInput) =>
  norm(order.sourceName) === "web" &&
  (order.orderRefs ?? []).some((ref) => norm(ref).replace(/^#/, "").startsWith("600"));

/** Online column or shop column for one order; null when neither can be told. */
export function resolveOrderPlacement(
  order: CallConversionOrderPlaceInput,
  shopByMerchantKey: Map<string, CallConversionShopKey> = new Map(),
  webFallback: CallConversionWebFallback | null = null
): CallConversionPlacement | null {
  const merchant = norm(order.merchantKey);
  if (isPosSale(order.sourceName)) {
    // Shop sale → always a shop, whoever issued it. Warehouse before merchant.
    const shop =
      SHOP_BY_POS_PROFILE.get(norm(order.posProfile)) ??
      SHOP_BY_WAREHOUSE.get(norm(order.erpnextWarehouse)) ??
      shopFromName(order.erpnextWarehouse) ??
      shopFromName(order.posProfile) ??
      (merchant ? shopByMerchantKey.get(merchant) : undefined);
    return shop ? { group: "shop", key: shop, label: shopLabel(shop) } : null;
  }
  if (!merchant) {
    // Web order (600 series) with no MER code / merchant → DM - General.
    if (webFallback && isWebSeries600(order)) {
      return {
        group: "online",
        key: webFallback.key,
        label: webFallback.label,
      };
    }
    return null;
  }
  return {
    group: "online",
    key: merchant,
    label: order.merchantLabel?.trim() || merchant,
  };
}

// ---------------------------------------------------------------------------
// Table 2 — Purchase Channel
// ---------------------------------------------------------------------------

export type CallConversionShopCounts = Record<CallConversionShopKey, number>;

export function emptyShopCounts(): CallConversionShopCounts {
  return Object.fromEntries(
    CALL_CONVERSION_SHOP_COLUMNS.map((c) => [c.key, 0])
  ) as CallConversionShopCounts;
}

/** First orders of one kind of call (answered, or not answered), counted under whoever placed them. */
export type PurchaseChannelCounts = {
  /** Same as Table 1's Count of Active Orders for this merchant (and call kind). */
  activeOrders: number;
  /** ONLINE first orders by placing merchant key (see table.onlineColumns). */
  online: Record<string, number>;
  shop: CallConversionShopCounts;
  /** First orders with no column (shown as a note). */
  notMatched: number;
};

export type PurchaseChannelRow = PurchaseChannelCounts & {
  merchantKey: string;
  merchantLabel: string;
  /** The same count for the merchant's not-answered calls. */
  unanswered: PurchaseChannelCounts;
};

export type PurchaseChannelTable = {
  /** ONLINE columns: every row merchant (in row order), then other online placers. */
  onlineColumns: Array<{ key: string; label: string }>;
  rows: PurchaseChannelRow[];
  totals: Omit<PurchaseChannelRow, "merchantKey" | "merchantLabel">;
};

function emptyChannelCounts(): PurchaseChannelCounts {
  return {
    activeOrders: 0,
    online: {},
    shop: emptyShopCounts(),
    notMatched: 0,
  };
}

/**
 * Same first orders as Table 1 (first order credited to each call), each
 * counted under whoever placed it. Per row: online + shop + notMatched = Count
 * of Active Orders. Rows and order follow Table 1. Not-answered calls get the
 * same count on their own line (`unanswered`).
 */
export function buildPurchaseChannelTable(
  calls: CallConversionCall[],
  unanswered: CallConversionCall[] = []
): PurchaseChannelTable {
  const byMerchant = new Map<string, PurchaseChannelRow>();
  const callsTaken = new Map<string, number>();
  const unansweredTaken = new Map<string, number>();
  const onlineLabels = new Map<string, string>();
  const totals: PurchaseChannelTable["totals"] = {
    ...emptyChannelCounts(),
    unanswered: emptyChannelCounts(),
  };

  const rowFor = (call: CallConversionCall): PurchaseChannelRow => {
    let row = byMerchant.get(call.merchantKey);
    if (!row) {
      row = {
        merchantKey: call.merchantKey,
        merchantLabel: call.merchantLabel,
        ...emptyChannelCounts(),
        unanswered: emptyChannelCounts(),
      };
      byMerchant.set(call.merchantKey, row);
    }
    return row;
  };

  const addCalls = (list: CallConversionCall[], kind: "answered" | "unanswered") => {
    for (const call of list) {
      const row = rowFor(call);
      const taken = kind === "answered" ? callsTaken : unansweredTaken;
      taken.set(call.merchantKey, (taken.get(call.merchantKey) ?? 0) + 1);
      const first = firstOrderOf(call);
      if (!first) continue;
      const placement = first.placement ?? null;
      if (placement?.group === "online" && !onlineLabels.has(placement.key)) {
        onlineLabels.set(placement.key, placement.label);
      }
      const targets = kind === "answered" ? [row, totals] : [row.unanswered, totals.unanswered];
      for (const target of targets) {
        target.activeOrders += 1;
        if (!placement) target.notMatched += 1;
        else if (placement.group === "shop") target.shop[placement.key] += 1;
        else target.online[placement.key] = (target.online[placement.key] ?? 0) + 1;
      }
    }
  };
  addCalls(calls, "answered");
  addCalls(unanswered, "unanswered");

  const rows = [...byMerchant.values()].sort(
    (a, b) =>
      (callsTaken.get(b.merchantKey) ?? 0) - (callsTaken.get(a.merchantKey) ?? 0) ||
      (unansweredTaken.get(b.merchantKey) ?? 0) - (unansweredTaken.get(a.merchantKey) ?? 0) ||
      a.merchantLabel.localeCompare(b.merchantLabel, undefined, {
        sensitivity: "base",
      })
  );

  // Row merchants first (same order as the rows), then anyone else who placed online orders.
  // Placeholder rows such as "Not allocated" (key __…__) are not merchants.
  const onlineColumns = rows
    .filter((r) => !r.merchantKey.startsWith("__"))
    .map((r) => ({ key: r.merchantKey, label: r.merchantLabel }));
  const seen = new Set(onlineColumns.map((c) => c.key));
  const placedOnline = (key: string) =>
    (totals.online[key] ?? 0) + (totals.unanswered.online[key] ?? 0);
  const extras = [...onlineLabels]
    .filter(([key]) => !seen.has(key))
    .map(([key, label]) => ({ key, label }))
    .sort(
      (a, b) =>
        placedOnline(b.key) - placedOnline(a.key) ||
        a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
    );
  return { onlineColumns: [...onlineColumns, ...extras], rows, totals };
}

export type PurchaseChannelColumn = {
  key: string;
  label: string;
  count: (r: PurchaseChannelCounts) => number;
};

export function onlineTotal(r: PurchaseChannelCounts): number {
  return Object.values(r.online).reduce((n, v) => n + v, 0);
}

export function shopTotal(r: PurchaseChannelCounts): number {
  return CALL_CONVERSION_SHOP_COLUMNS.reduce((n, c) => n + r.shop[c.key], 0);
}

/**
 * ONLINE band (one column per merchant), SHOP band, then TOTAL band
 * (Online | Shop); shared by the UI and Excel.
 */
export function purchaseChannelColumnGroups(table: PurchaseChannelTable): Array<{
  key: "online" | "shop" | "total";
  label: string;
  columns: PurchaseChannelColumn[];
}> {
  return [
    {
      key: "online",
      label: "ONLINE",
      columns: table.onlineColumns.map((c) => ({
        key: `online:${c.key}`,
        label: c.label,
        count: (r) => r.online[c.key] ?? 0,
      })),
    },
    {
      key: "shop",
      label: "SHOP",
      columns: CALL_CONVERSION_SHOP_COLUMNS.map((c) => ({
        key: `shop:${c.key}`,
        label: c.label,
        count: (r) => r.shop[c.key],
      })),
    },
    {
      key: "total",
      label: "TOTAL",
      columns: [
        { key: "total:online", label: "Online", count: onlineTotal },
        { key: "total:shop", label: "Shop", count: shopTotal },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// Channel Chart — Table 2 rows folded into 3 groups
// ---------------------------------------------------------------------------

/** One bar's three groups (plus not matched) for one kind of call. */
export type ChannelChartCounts = {
  /** Placed by the calling merchant (Table 2's diagonal cell). */
  through: number;
  /** Placed by any other ONLINE merchant. */
  otherOnline: number;
  /** Placed at a shop (sum of the SHOP columns). */
  shop: number;
  /** Shown only when > 0 (Table 2's note), so the bar still adds up. */
  notMatched: number;
  /** = Table 2 Count of Active Orders. */
  total: number;
};

export type ChannelChartRow = ChannelChartCounts & {
  merchantKey: string;
  merchantLabel: string;
  /** The same bar for the merchant's not-answered calls. */
  unanswered: ChannelChartCounts;
};

function chartCounts(merchantKey: string, r: PurchaseChannelCounts): ChannelChartCounts {
  const online = Object.values(r.online).reduce((n, v) => n + v, 0);
  const through = r.online[merchantKey] ?? 0;
  return {
    through,
    otherOnline: online - through,
    shop: Object.values(r.shop).reduce((n, v) => n + v, 0),
    notMatched: r.notMatched,
    total: r.activeOrders,
  };
}

/** One bar per Table 2 row; merchants with no first order (either kind of call) are left out. */
export function buildChannelChart(table: PurchaseChannelTable): ChannelChartRow[] {
  return table.rows
    .filter((r) => r.activeOrders > 0 || r.unanswered.activeOrders > 0)
    .map((r) => ({
      merchantKey: r.merchantKey,
      merchantLabel: r.merchantLabel,
      ...chartCounts(r.merchantKey, r),
      unanswered: chartCounts(r.merchantKey, r.unanswered),
    }));
}
