/**
 * Shop Stock Status → Locations, cases 1–6 against the cosmo-dev DATABASE (real location records,
 * saved through the same functions the API routes call, with the real checks and history), with
 * FIXED stock / ROP / ERP warehouse figures (no ERP call, nothing created in ERP) and the mail in
 * preview mode (nothing sent or saved). Every record it writes starts with "TEST_" and is removed
 * at the end.
 *
 * Skipped unless asked for; refuses any database but cosmo-dev:
 *   SHOP_STOCK_LOCATIONS_IT=1 node scripts/with-env.mjs cosmo-dev npx vitest run \
 *     lib/shop-stock-status/locations.cosmo-dev.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildCommonSkuRows, buildRopRows, parseExcludedSkus, skuKey, type StockHealthItem } from "@/lib/stock-health/calc";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const COSMO_DEV_HOST = "ep-fragrant-waterfall-a10mljt6";
const RUN = process.env.SHOP_STOCK_LOCATIONS_IT === "1";

// ---------- fixed figures (instead of ERP) ----------
const W = {
  ogfShop: "TEST_OGF Shop Warehouse - Cosmo",
  lwkShop: "TEST_Shop Warehouse - LWK",
  lwkMain: "TEST_Main Warehouse - LWK",
  chamiMain: "TEST_Main Warehouse - Chami",
  spkMain: "TEST_Main Warehouse - SPK",
  kandyShop: "TEST_Shop Warehouse - KDY",
  chamiShop: "TEST_Shop Warehouse - Chami",
  stores: "TEST_Stores - LWK",
} as const;
const ROP = {
  ogf: "TEST_ogf",
  chami: "TEST_chami",
  spk: "TEST_spk",
  kandy: "TEST_kandy_shop",
  chamiShop: "TEST_chami_shop_gcc",
  unused: "TEST_unused_col",
} as const;

const items: StockHealthItem[] = [
  { sku: "TSTA-01", brand: "B", priority: "Top", siteStatus: "active", itemName: "Test A" },
  { sku: "TSTB-01", brand: "B", priority: "Low", siteStatus: "active", itemName: "Test B" },
  { sku: "TSTC-01", brand: "B", priority: "Top", siteStatus: "active", itemName: "Test C" },
];
/** [sku, warehouse, qty] */
const STOCK: Array<[string, string, number]> = [
  ["TSTA-01", W.ogfShop, 8], ["TSTA-01", W.lwkShop, 4], ["TSTA-01", W.lwkMain, 30], ["TSTA-01", W.chamiMain, 12],
  ["TSTA-01", W.spkMain, 6], ["TSTA-01", W.kandyShop, 9], ["TSTA-01", W.chamiShop, 2], ["TSTA-01", W.stores, 500],
  ["TSTB-01", W.ogfShop, 1], ["TSTB-01", W.chamiMain, 20], ["TSTB-01", W.kandyShop, 3],
  ["TSTC-01", W.spkMain, 15], ["TSTC-01", W.chamiShop, 7],
];
/** [sku, OSF column, ROP] */
const ROPS: Array<[string, string, number]> = [
  ["TSTA-01", ROP.ogf, 10], ["TSTA-01", ROP.chami, 10], ["TSTA-01", ROP.spk, 20], ["TSTA-01", ROP.kandy, 6],
  ["TSTA-01", ROP.chamiShop, 8], ["TSTB-01", ROP.ogf, 5], ["TSTB-01", ROP.chami, 10],
  ["TSTC-01", ROP.spk, 10], ["TSTC-01", ROP.chamiShop, 4], ["TSTC-01", ROP.unused, 25],
];
/** The fixed ERP warehouse list: every test warehouse except SPK's (as if renamed in ERP). */
const ERP_WAREHOUSES = Object.values(W)
  .filter((w) => w !== W.spkMain)
  .map((warehouse) => ({ warehouse, erpnextInstanceId: "TEST_erp", erpLabel: "TEST ERP" }));

const live = (() => {
  const stockBySku = new Map<string, number>();
  const stockByWarehouse = new Map<string, Map<string, number>>();
  const warehouseNames = new Map<string, string>();
  for (const [sku, warehouse, qty] of STOCK) {
    const key = skuKey(sku);
    stockBySku.set(key, (stockBySku.get(key) ?? 0) + qty);
    const byWh = stockByWarehouse.get(key) ?? new Map<string, number>();
    byWh.set(warehouse.toLowerCase(), (byWh.get(warehouse.toLowerCase()) ?? 0) + qty);
    stockByWarehouse.set(key, byWh);
    warehouseNames.set(warehouse.toLowerCase(), warehouse);
  }
  return { items, stockBySku, stockByWarehouse, warehouseNames, fetchedAt: new Date("2026-12-05T06:00:00Z") };
})();
const ropBySkuColumn = (() => {
  const m = new Map<string, Map<string, number>>();
  for (const [sku, col, rop] of ROPS) {
    const byCol = m.get(skuKey(sku)) ?? new Map<string, number>();
    byCol.set(col, rop);
    m.set(skuKey(sku), byCol);
  }
  return m;
})();

const { sendStockHealthSummaryEmail } = vi.hoisted(() => ({ sendStockHealthSummaryEmail: vi.fn() }));
vi.mock("@/lib/maileroo", async (orig) => ({ ...(await orig<object>()), sendStockHealthSummaryEmail }));
vi.mock("@/lib/stock-health/weekly-summary", async (orig) => ({
  ...(await orig<typeof import("@/lib/stock-health/weekly-summary")>()),
  getLiveStockHealthData: vi.fn(async () => live),
  loadExcludedSkus: vi.fn(async () => parseExcludedSkus([])),
}));
vi.mock("@/lib/stock-health/rop-status", async (orig) => {
  const excluded = parseExcludedSkus([]);
  const ropBySku = new Map([...ropBySkuColumn].map(([k, m]) => [k, [...m.values()].reduce((a, b) => a + b, 0)]));
  return {
    ...(await orig<typeof import("@/lib/stock-health/rop-status")>()),
    loadRopBySkuColumn: vi.fn(async () => ropBySkuColumn),
    loadStockHealthRopData: vi.fn(async () => ({
      ...live,
      excluded,
      ropBySku,
      ropRows: buildRopRows(buildCommonSkuRows(items, live.stockBySku, excluded), ropBySku),
    })),
  };
});
vi.mock("@/lib/shop-stock-status/erp-warehouses", () => ({ listErpWarehouses: vi.fn(async () => ERP_WAREHOUSES) }));

describe.skipIf(!RUN)("Locations on cosmo-dev (TEST_ data, fixed figures)", async () => {
  const { prisma } = await import("@/lib/prisma");
  const admin = await import("@/lib/shop-stock-status/location-admin");
  const { loadShopStockStatus } = await import("@/lib/shop-stock-status/load");
  const { summarizeShopStockDashboardCard } = await import("@/lib/shop-stock-status/calc");
  const { shopStockLocationColumns } = await import("@/lib/shop-stock-status/config");
  const { sendTestStockHealthSummaryMail } = await import("@/lib/stock-health/summary-mail");
  const { describeUnmapped, locationInputOf, locationInputWithItem } = await import("@/lib/shop-stock-status/location-rules");

  let companyId = "";
  const actor = { userId: null };
  const ids: Record<string, string> = {};
  const baseline: Record<string, number> = {};

  async function counts() {
    return {
      locations: await prisma.shopStockLocation.count(),
      locationWarehouses: await prisma.shopStockLocationWarehouse.count(),
      exclusions: await prisma.shopStockExcludedWarehouse.count(),
      osfColumns: await prisma.osfColumnConfig.count(),
      auditLocationEntries: await prisma.auditLog.count({ where: { module: admin.SHOP_STOCK_LOCATIONS_AUDIT_MODULE } }),
      testRecords:
        (await prisma.shopStockLocation.count({ where: { name: { startsWith: "TEST_" } } })) +
        (await prisma.osfColumnConfig.count({ where: { key: { startsWith: "TEST_" } } })) +
        (await prisma.shopStockExcludedWarehouse.count({ where: { pattern: { startsWith: "TEST_" } } })) +
        (await prisma.auditLog.count({ where: { module: admin.SHOP_STOCK_LOCATIONS_AUDIT_MODULE, summary: { contains: "TEST_" } } })),
    };
  }

  async function cleanup() {
    const r = {
      locations: (await prisma.shopStockLocation.deleteMany({ where: { companyId, name: { startsWith: "TEST_" } } })).count,
      osfColumns: (await prisma.osfColumnConfig.deleteMany({ where: { companyId, key: { startsWith: "TEST_" } } })).count,
      exclusions: (await prisma.shopStockExcludedWarehouse.deleteMany({ where: { companyId, pattern: { startsWith: "TEST_" } } })).count,
      auditEntries: (
        await prisma.auditLog.deleteMany({
          where: { companyId, module: admin.SHOP_STOCK_LOCATIONS_AUDIT_MODULE, summary: { contains: "TEST_" } },
        })
      ).count,
    };
    return r;
  }

  /** Dashboard cards (the real loader + card sums). */
  async function dashboard() {
    const status = await loadShopStockStatus(companyId, { withUnmapped: true });
    const cards = (["shops", "online"] as const).flatMap((tab) =>
      shopStockLocationColumns(status.columns, tab).map((c) => {
        const card = summarizeShopStockDashboardCard(status.tabs[tab], c.key);
        return {
          section: tab === "shops" ? "Shop" : "Online",
          card: c.label,
          totalRop: card.totalRop,
          totalStock: card.totalStock,
          additional: card.totalAdditionalStock,
          fulfilment: card.fulfilment === null ? "-" : `${card.fulfilment.toFixed(1)}%`,
          "R/Y/G/P": `${card.red}/${card.yellow}/${card.green}/${card.purple}`,
        };
      }),
    );
    return { status, cards };
  }

  /** The Stock Health mail's Company Wise rows, from the real preview HTML (nothing sent). */
  async function mailRows() {
    const [preview] = await sendTestStockHealthSummaryMail(companyId, "template", { preview: "rop" });
    expect(preview.status).toBe("preview");
    const html = preview.html ?? "";
    const heading = html.indexOf("Stock Availability Status - Company Wise<");
    if (heading < 0) throw new Error("The mail preview has no Company Wise table (check the Email Template body)");
    const start = html.indexOf(">Location<", heading);
    const table = html.slice(start, html.indexOf("</table>", start));
    const rows: string[] = [];
    let type = "";
    for (const tr of table.split("<tr>").slice(1)) {
      const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
      if (cells.length < 2) continue;
      if (cells[0] === "Shop" || cells[0] === "Online") {
        type = cells[0];
        rows.push(`${type}: ${cells[1]}`);
      } else if (type) rows.push(`${type}: ${cells[0]}`);
    }
    return rows;
  }

  async function show(title: string) {
    const { status, cards } = await dashboard();
    const mail = await mailRows();
    const dash = cards.map((c) => `${c.section}: ${c.card}`);
    console.log(`\n========== ${title} ==========`);
    console.table(cards);
    console.log("Mail (Company Wise):", mail.join(" | "));
    console.log(`Dashboard and mail list the same locations in the same order: ${JSON.stringify(dash) === JSON.stringify(mail)}`);
    expect(mail).toEqual(dash);
    return { status, cards, dash };
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    console.log(`DATABASE: host=${url.hostname} db=${url.pathname.slice(1)}`);
    if (!url.hostname.startsWith(COSMO_DEV_HOST)) throw new Error(`Refusing to run: ${url.hostname} is not cosmo-dev`);
    const companies = await prisma.company.findMany({ select: { id: true, name: true } });
    expect(companies).toHaveLength(1);
    companyId = companies[0].id;
    console.log(`COMPANY: ${companies[0].name} — confirmed cosmo-dev, not the live database`);
    await cleanup(); // leftovers of an interrupted run
    Object.assign(baseline, await counts());
    console.log("BEFORE (whole database):", baseline);

    // TEST_ OSF ROP columns (the rules accept only real, active OSF ROP columns).
    for (const [i, key] of Object.values(ROP).entries()) {
      await prisma.osfColumnConfig.create({
        data: { companyId, key, label: `TEST_ ${key}`, includeInStock: false, includeInRop: true, active: true, sortOrder: 900 + i },
      });
    }
    // The starting point: two shops' worth of an existing setup.
    ids.ogf = (await admin.createShopStockLocation(companyId, actor, {
      name: "TEST_OGF", type: "shop",
      warehouses: [{ warehouse: W.ogfShop, role: "own" }, { warehouse: W.lwkShop, role: "own" }, { warehouse: W.lwkMain, role: "online_only" }],
      ropColumnKeys: [ROP.ogf],
    })).id;
    ids.chami = (await admin.createShopStockLocation(companyId, actor, {
      name: "TEST_Chami", type: "online", warehouses: [{ warehouse: W.chamiMain, role: "own" }], ropColumnKeys: [ROP.chami],
    })).id;
    ids.spk = (await admin.createShopStockLocation(companyId, actor, {
      name: "TEST_SPK", type: "online", warehouses: [{ warehouse: W.spkMain, role: "own" }], ropColumnKeys: [ROP.spk],
    })).id;
  });

  afterAll(async () => {
    if (!companyId) return;
    const removed = await cleanup();
    const after = await counts();
    console.log("\n========== CLEANUP ==========");
    console.log("Removed:", removed);
    console.log("AFTER (whole database):", after);
    console.log(`Database back to how it was: ${JSON.stringify(after) === JSON.stringify(baseline)}`);
    console.log(`Mails sent: ${sendStockHealthSummaryEmail.mock.calls.length}`);
  });

  it("start: TEST_OGF (shop), TEST_Chami and TEST_SPK (online)", async () => {
    const { dash } = await show("START");
    expect(dash).toEqual(["Shop: TEST_OGF", "Online: TEST_Chami", "Online: TEST_SPK"]);
  });

  it("case 1 + 4: a new Shop location → a new card, and a new mail row", async () => {
    ids.kandy = (await admin.createShopStockLocation(companyId, actor, {
      name: "TEST_Kandy", type: "shop", warehouses: [{ warehouse: W.kandyShop, role: "own" }], ropColumnKeys: [ROP.kandy],
    })).id;
    const { dash } = await show("CASE 1: added Shop TEST_Kandy");
    expect(dash).toEqual(["Shop: TEST_OGF", "Shop: TEST_Kandy", "Online: TEST_Chami", "Online: TEST_SPK"]);
  });

  it("case 2 + 4: Online → Shop moves the card (and the mail row) to Shops", async () => {
    const spk = (await admin.listShopStockLocationRecords(companyId)).find((l) => l.id === ids.spk)!;
    await admin.updateShopStockLocation(companyId, actor, ids.spk, { ...locationInputOf(spk), type: "shop" });
    const { dash } = await show("CASE 2: TEST_SPK changed Online → Shop");
    expect(dash).toEqual(["Shop: TEST_OGF", "Shop: TEST_Kandy", "Shop: TEST_SPK", "Online: TEST_Chami"]);
  });

  it("case 3 + 4: a Shop for a company with an Online card → Online card stays, new Shop card", async () => {
    ids.galle = (await admin.createShopStockLocation(companyId, actor, {
      name: "TEST_Galle", type: "shop", warehouses: [{ warehouse: W.chamiShop, role: "own" }], ropColumnKeys: [ROP.chamiShop],
    })).id;
    const { dash, cards } = await show("CASE 3: added Shop TEST_Galle (Chami's shop) — TEST_Chami online card stays");
    expect(dash).toEqual(["Shop: TEST_OGF", "Shop: TEST_Kandy", "Shop: TEST_SPK", "Shop: TEST_Galle", "Online: TEST_Chami"]);
    // Chami's online card is unchanged by its new shop (its own warehouse / ROP column only).
    expect(cards.find((c) => c.card === "TEST_Chami")).toMatchObject({ totalRop: 20, totalStock: 20, additional: 12 });
  });

  it("checks: Own twice, ROP column twice and a duplicate name are refused, naming the location", async () => {
    const attempt = async (input: Parameters<typeof admin.createShopStockLocation>[2]) => {
      try {
        await admin.createShopStockLocation(companyId, actor, input);
        return [];
      } catch (error) {
        return (error as InstanceType<typeof admin.ShopStockLocationError>).errors;
      }
    };
    const errors = await attempt({
      name: "test_ogf", type: "shop", warehouses: [{ warehouse: W.lwkShop, role: "own" }], ropColumnKeys: [ROP.kandy],
    });
    console.log("\nRefused (nothing saved):", errors);
    expect(errors).toEqual([
      'Another location is already called "TEST_OGF".',
      `"${W.lwkShop}" is already set to "This card" on TEST_OGF.`,
      `ROP column "${ROP.kandy}" is already used by TEST_Kandy.`,
    ]);
    // Online-only may sit on another location too (counted once in the combined Online column).
    const ok = await attempt({
      name: "TEST_Overlap", type: "shop",
      warehouses: [{ warehouse: "TEST_Shop Warehouse - OVL", role: "own" }, { warehouse: W.chamiMain, role: "online_only" }],
      ropColumnKeys: [],
    });
    expect(ok).toEqual([]);
    const status = await loadShopStockStatus(companyId);
    const combined = status.columns.shops.at(-1)!;
    expect(combined.warehouses.filter((w) => w === W.chamiMain)).toHaveLength(1);
    console.log("Combined Online column with the overlap:", combined.warehouses.join(", "));
    const overlap = (await admin.listShopStockLocationRecords(companyId)).find((l) => l.name === "TEST_Overlap")!;
    await admin.setShopStockLocationActive(companyId, actor, overlap.id, false);
  });

  it("case 5: a switched-off location is gone from the dashboard and the mail", async () => {
    await admin.setShopStockLocationActive(companyId, actor, ids.kandy, false);
    const { dash } = await show("CASE 5: TEST_Kandy switched off");
    expect(dash).not.toContain("Shop: TEST_Kandy");
    expect(dash).toEqual(["Shop: TEST_OGF", "Shop: TEST_SPK", "Shop: TEST_Galle", "Online: TEST_Chami"]);
  });

  it("reorder: the new order is the card order and the mail order", async () => {
    const all = await admin.listShopStockLocationRecords(companyId);
    const order = [ids.galle, ...all.map((l) => l.id).filter((id) => id !== ids.galle)];
    await admin.reorderShopStockLocations(companyId, actor, order);
    const { dash } = await show("REORDER: TEST_Galle moved first");
    expect(dash[0]).toBe("Shop: TEST_Galle");
  });

  it("case 6: remove a warehouse → the warning shows it; 'Add to a location' pre-fills the form", async () => {
    const before = (await dashboard()).status.unmapped!;
    const ogf = (await admin.listShopStockLocationRecords(companyId)).find((l) => l.id === ids.ogf)!;
    await admin.updateShopStockLocation(companyId, actor, ids.ogf, {
      ...locationInputOf(ogf),
      warehouses: locationInputOf(ogf).warehouses.filter((w) => w.warehouse !== W.lwkShop),
    });
    const { status } = await dashboard();
    const after = status.unmapped!;
    const test = (lines: string[]) => lines.filter((l) => l.includes("TEST_"));
    console.log("\n========== CASE 6: warning banner ==========");
    console.log("Before removing:", test(describeUnmapped(before)));
    console.log(`After removing ${W.lwkShop} from TEST_OGF:`, test(describeUnmapped(after)));
    expect(after.warehouses.map((w) => w.warehouse)).toContain(W.lwkShop);
    expect(before.warehouses.map((w) => w.warehouse)).not.toContain(W.lwkShop);
    expect(after.ropColumns.map((c) => c.key)).toContain(ROP.unused);
    expect(after.missing).toContainEqual({ warehouse: W.spkMain, location: "TEST_SPK" });

    const newForm = locationInputWithItem({ kind: "warehouse", warehouse: W.lwkShop });
    const existingForm = locationInputWithItem(
      { kind: "warehouse", warehouse: W.lwkShop },
      (await admin.listShopStockLocationRecords(companyId)).find((l) => l.id === ids.ogf)!,
    );
    console.log("'Add to a location' → New location form:", JSON.stringify(newForm));
    console.log("'Add to a location' → TEST_OGF form:", JSON.stringify(existingForm));
    expect(newForm.warehouses).toEqual([{ warehouse: W.lwkShop, role: "own" }]);
    expect(existingForm.warehouses.map((w) => w.warehouse)).toContain(W.lwkShop);
    // Saving that form puts it back on the card and clears the warning item.
    await admin.updateShopStockLocation(companyId, actor, ids.ogf, existingForm);
    expect((await dashboard()).status.unmapped!.warehouses.map((w) => w.warehouse)).not.toContain(W.lwkShop);
  });

  it("exclusions: adding one hides the warehouse from the warning, and is logged", async () => {
    const before = (await dashboard()).status.unmapped!;
    expect(before.warehouses.map((w) => w.warehouse)).toContain(W.stores);
    await admin.addShopStockExclusion(companyId, actor, "TEST_Stores - *");
    const after = (await dashboard()).status.unmapped!;
    console.log(`\nExclusion "TEST_Stores - *": ${W.stores} in the warning before: true, after: ${after.warehouses.some((w) => w.warehouse === W.stores)}`);
    expect(after.warehouses.map((w) => w.warehouse)).not.toContain(W.stores);
  });

  it("history: every change is logged with who / when / old and new values", async () => {
    const history = (await admin.listShopStockLocationHistory(companyId, 50)).filter((h) => h.summary.includes("TEST_"));
    console.log("\n========== HISTORY (newest first) ==========");
    for (const h of history) console.log(`${h.at} · ${h.action} · ${h.summary}`);
    const actions = new Set(history.map((h) => h.action));
    for (const a of [
      "shop_stock_location_created",
      "shop_stock_location_updated",
      "shop_stock_location_deactivated",
      "shop_stock_locations_reordered",
      "shop_stock_exclusion_added",
    ]) {
      expect(actions).toContain(a);
    }
    const edit = history.find((h) => h.action === "shop_stock_location_updated" && h.summary.includes("type online → shop"));
    expect(edit?.before).toMatchObject({ type: "online" });
    expect(edit?.after).toMatchObject({ type: "shop" });
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
  });
});
