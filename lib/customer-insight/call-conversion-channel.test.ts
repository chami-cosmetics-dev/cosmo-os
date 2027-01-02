import { describe, expect, it } from "vitest";

import {
  buildFirstPurchaseTable,
  type CallConversionCall,
  type CallConversionOrder,
} from "@/lib/customer-insight/call-conversion-calc";
import {
  buildChannelChart,
  buildPurchaseChannelTable,
  isPosSale,
  purchaseChannelColumnGroups,
  resolveOrderPlacement,
  type CallConversionPlacement,
  type CallConversionShopKey,
} from "@/lib/customer-insight/call-conversion-channel";

const base = {
  sourceName: "web",
  posProfile: null,
  erpnextWarehouse: null,
  merchantKey: null,
  merchantLabel: null,
};
const shopByMerchant = new Map<string, CallConversionShopKey>([
  ["semini", "ogf"],
  ["imandi", "pepiliyana"],
]);

describe("isPosSale", () => {
  it("treats ERP is_pos (erpnext-pos) and Shopify POS as shop sales", () => {
    expect(isPosSale("erpnext-pos")).toBe(true);
    expect(isPosSale("pos")).toBe(true);
    expect(isPosSale("erpnext")).toBe(false);
    expect(isPosSale("web")).toBe(false);
  });
});

describe("resolveOrderPlacement", () => {
  it("online sale → the selling merchant, shop merchants included", () => {
    expect(
      resolveOrderPlacement({ ...base, merchantKey: "imandi", merchantLabel: "Imandi" }, shopByMerchant)
    ).toEqual({ group: "online", key: "imandi", label: "Imandi" });
  });

  it("shop sale → shop from the POS profile, whoever issued it", () => {
    expect(
      resolveOrderPlacement(
        { ...base, sourceName: "erpnext-pos", posProfile: "OGF Shop", merchantKey: "imandi" },
        shopByMerchant
      )
    ).toEqual({ group: "shop", key: "ogf", label: "OGF" });
  });

  it("shop sale without a POS profile → the merchant's shop", () => {
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext-pos", merchantKey: "semini" }, shopByMerchant)
    ).toEqual({ group: "shop", key: "ogf", label: "OGF" });
  });

  it("knows shop POS profiles by trading code (MNK POS, LMJ POS)", () => {
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext-pos", posProfile: "MNK POS" }, shopByMerchant)
    ).toEqual({ group: "shop", key: "cool_planet", label: "Cool Planet" });
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext-pos", posProfile: "LMJ POS" }, shopByMerchant)
    ).toEqual({ group: "shop", key: "pepiliyana", label: "Pepiliyana" });
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext-pos", posProfile: "USP POS" }, shopByMerchant)
    ).toEqual({ group: "shop", key: "ogf", label: "OGF" });
  });

  it("sends a 600-series web order with no merchant to DM - General", () => {
    const dm = { key: "mer115", label: "DM - General" };
    expect(
      resolveOrderPlacement({ ...base, orderRefs: ["60019337", "600-004763"] }, shopByMerchant, dm)
    ).toEqual({ group: "online", key: "mer115", label: "DM - General" });
    // Not web, or not 600 series → still not placed.
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext", orderRefs: ["600-1"] }, shopByMerchant, dm)
    ).toBeNull();
    expect(resolveOrderPlacement({ ...base, orderRefs: ["100-1"] }, shopByMerchant, dm)).toBeNull();
    // A merchant on the order still wins.
    expect(
      resolveOrderPlacement(
        { ...base, merchantKey: "imandi", merchantLabel: "Imandi", orderRefs: ["600-1"] },
        shopByMerchant,
        dm
      )?.key
    ).toBe("imandi");
  });

  it("shop sale → shop named in the warehouse, regardless of the merchant (e-pos by Ishadi)", () => {
    const ishadi = { ...base, sourceName: "erpnext-pos", merchantKey: "ishadi", merchantLabel: "Ishadi" };
    expect(resolveOrderPlacement({ ...ishadi, erpnextWarehouse: "Stores - LMJ" }, shopByMerchant)).toEqual({
      group: "shop",
      key: "pepiliyana",
      label: "Pepiliyana",
    });
    expect(
      resolveOrderPlacement({ ...ishadi, erpnextWarehouse: "Cool Planet Stores" }, shopByMerchant)?.key
    ).toBe("cool_planet");
    // Warehouse wins over the merchant's own shop.
    expect(
      resolveOrderPlacement(
        { ...base, sourceName: "erpnext-pos", merchantKey: "semini", erpnextWarehouse: "Stores - DRO" },
        shopByMerchant
      )?.key
    ).toBe("maharagama");
  });

  it("is null when it cannot be told (online with no merchant, shop with no shop)", () => {
    expect(resolveOrderPlacement(base, shopByMerchant)).toBeNull();
    expect(
      resolveOrderPlacement({ ...base, sourceName: "erpnext-pos", merchantKey: "x" }, shopByMerchant)
    ).toBeNull();
    // Not a word match: "Chamika" must not read as the "Chami" (Galle) code.
    expect(
      resolveOrderPlacement(
        { ...base, sourceName: "erpnext-pos", erpnextWarehouse: "Chamika Stores" },
        shopByMerchant
      )
    ).toBeNull();
  });
});

function order(id: string, ymd: string, placement: CallConversionPlacement | null): CallConversionOrder {
  return { orderId: id, at: new Date(`${ymd}T10:00:00+05:30`), ymd, merchantKey: null, placement };
}

function call(id: string, merchantKey: string, orders: CallConversionOrder[]): CallConversionCall {
  return {
    callId: id,
    contactId: `c-${id}`,
    merchantKey,
    merchantLabel: merchantKey.toUpperCase(),
    callAt: new Date("2026-06-01T10:00:00+05:30"),
    callYmd: "2026-06-01",
    orders,
  };
}

const online = (key: string): CallConversionPlacement => ({ group: "online", key, label: key.toUpperCase() });
const ogf: CallConversionPlacement = { group: "shop", key: "ogf", label: "OGF" };

describe("buildPurchaseChannelTable", () => {
  const calls = [
    call("1", "m1", [order("o1", "2026-06-02", online("m1")), order("o2", "2026-06-09", ogf)]),
    call("2", "m1", [order("o3", "2026-06-05", ogf)]),
    call("3", "m1", []),
    call("4", "m2", [order("o4", "2026-07-01", online("imandi"))]),
    call("5", "__not_allocated__", [order("o5", "2026-07-01", null)]),
  ];

  it("counts only each call's first order, under ONLINE merchant or SHOP", () => {
    const table = buildPurchaseChannelTable(calls);
    const m1 = table.rows.find((r) => r.merchantKey === "m1")!;
    expect(m1.activeOrders).toBe(2);
    expect(m1.online.m1).toBe(1);
    expect(m1.shop.ogf).toBe(1);
    expect(table.rows.find((r) => r.merchantKey === "__not_allocated__")!.notMatched).toBe(1);
  });

  it("ONLINE columns = row merchants (not Not allocated), then other online sellers", () => {
    const table = buildPurchaseChannelTable(calls);
    expect(table.onlineColumns.map((c) => c.key)).toEqual(["m1", "m2", "imandi"]);
  });

  it("matches Table 1 Active Orders and adds up per row", () => {
    const t1 = buildFirstPurchaseTable(calls);
    const t2 = buildPurchaseChannelTable(calls);
    const groups = purchaseChannelColumnGroups(t2);
    const breakdown = groups.filter((g) => g.key !== "total").flatMap((g) => g.columns);
    const total = groups.find((g) => g.key === "total")!.columns;
    for (const row of t2.rows) {
      const sum = breakdown.reduce((n, c) => n + c.count(row), 0);
      expect(sum + row.notMatched).toBe(row.activeOrders);
      // TOTAL band: Online + Shop = the breakdown.
      expect(total[0].count(row) + total[1].count(row)).toBe(sum);
      expect(row.activeOrders).toBe(t1.rows.find((r) => r.merchantKey === row.merchantKey)!.activeOrders);
    }
    expect(t2.totals.activeOrders).toBe(t1.totals.activeOrders);
  });
});

describe("buildChannelChart", () => {
  const calls = [
    call("1", "m1", [order("o1", "2026-06-02", online("m1")), order("x", "2026-06-03", ogf)]),
    call("2", "m1", [order("o2", "2026-06-05", online("m2"))]),
    call("3", "m1", [order("o3", "2026-06-20", ogf)]),
    call("4", "m1", [order("o4", "2026-06-06", null)]),
    call("5", "m2", []),
  ];

  it("splits Table 2 into through / other online / shop and adds up to Active Orders", () => {
    const table = buildPurchaseChannelTable(calls);
    const chart = buildChannelChart(table);
    expect(chart.map((r) => r.merchantKey)).toEqual(["m1"]); // m2 has no first order → hidden
    expect(chart[0]).toMatchObject({ through: 1, otherOnline: 1, shop: 1, notMatched: 1, total: 4 });
    for (const r of chart) {
      expect(r.through + r.otherOnline + r.shop + r.notMatched).toBe(r.total);
      expect(r.total).toBe(table.rows.find((t) => t.merchantKey === r.merchantKey)!.activeOrders);
    }
  });
});

describe("buildPurchaseChannelTable unanswered line", () => {
  const placed = (key: string): CallConversionOrder => ({
    orderId: `o-${key}`,
    at: new Date("2026-08-05T10:00:00+05:30"),
    ymd: "2026-08-05",
    merchantKey: key,
    placement: { group: "online", key, label: key.toUpperCase() },
  });
  const mk = (id: string, merchant: string, orders: CallConversionOrder[]): CallConversionCall => ({
    callId: id,
    contactId: `c-${id}`,
    merchantKey: merchant,
    merchantLabel: merchant.toUpperCase(),
    callAt: new Date("2026-08-01T09:00:00+05:30"),
    callYmd: "2026-08-01",
    orders,
  });

  it("counts first orders after unanswered calls on their own line and in the chart", () => {
    const table = buildPurchaseChannelTable(
      [mk("a", "m1", [placed("m1")])],
      [mk("u1", "m1", [placed("m2")]), mk("u2", "m3", [])]
    );
    const m1 = table.rows.find((r) => r.merchantKey === "m1")!;
    const m3 = table.rows.find((r) => r.merchantKey === "m3")!;
    expect(m1.activeOrders).toBe(1);
    expect(m1.unanswered.activeOrders).toBe(1);
    expect(m1.unanswered.online.m2).toBe(1);
    expect(m3.activeOrders).toBe(0);
    expect(table.totals.unanswered.activeOrders).toBe(1);
    expect(table.onlineColumns.map((c) => c.key)).toContain("m2");
    const chart = buildChannelChart(table);
    const bar = chart.find((r) => r.merchantKey === "m1")!;
    expect(bar.through).toBe(1);
    expect(bar.unanswered.otherOnline).toBe(1);
    expect(chart.some((r) => r.merchantKey === "m3")).toBe(false); // no first orders either way
  });
});
