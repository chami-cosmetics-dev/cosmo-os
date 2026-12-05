import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { ShopStockCell, ShopStockRow, ShopStockStatus } from "@/lib/shop-stock-status/config";
import { buildShopStockTabColumns } from "@/lib/shop-stock-status/config";
import { SEEDED_SHOP_STOCK_COLUMNS, SEEDED_SHOP_STOCK_LOCATIONS } from "@/lib/shop-stock-status/locations.fixture";
import { buildCommonSkuRows, buildRopRows, parseExcludedSkus, type StockHealthItem } from "@/lib/stock-health/calc";
import type { StockHealthStatus } from "@/lib/stock-health/config";

vi.setConfig({ testTimeout: 30_000 });

/**
 * Stock Health → Summary "Company Wise" card vs the Monday Stock Availability Status mail's two
 * Company Wise tables: the mail built in preview mode (nothing sent, no database) and the card's
 * real table, from the same data — every row and cell must match.
 */

const PRIORITIES: StockHealthStatus[] = ["Top", "Low", "Newly Added", "Discontinue", "Blank"];

/** A deterministic mix per location: ROP + stock (pass / fail / 0 / negative), no ROP ± stock. */
function rows(keys: string[], seed: number): ShopStockRow[] {
  const out: ShopStockRow[] = [];
  for (let n = 0; n < 160; n += 1) {
    const cells: Record<string, ShopStockCell> = {};
    keys.forEach((key, i) => {
      const kind = (n * 3 + i * 5 + seed + Math.floor(n / 11)) % 7;
      const [stock, rop] =
        kind === 0 ? [n + 6, 10] : kind === 1 ? [3, 10] : kind === 2 ? [0, 8] : kind === 3 ? [-2, 5]
        : kind === 4 ? [n % 9, 0] : kind === 5 ? [0, 0] : [5, 10]; // [5, 10] = exactly 50%
      cells[key] = { stock, rop, percent: rop > 0 ? (stock / rop) * 100 : null };
    });
    out.push({ commonSku: `S${n}`, itemName: null, priority: PRIORITIES[n % 5], cells, fail: 0, pass: 0 });
  }
  return out;
}

let shopStock: ShopStockStatus = {
  columns: SEEDED_SHOP_STOCK_COLUMNS,
  tabs: {
    shops: rows(SEEDED_SHOP_STOCK_COLUMNS.shops.map((c) => c.key), 1),
    online: rows(SEEDED_SHOP_STOCK_COLUMNS.online.map((c) => c.key), 4),
  },
  fetchedAt: "2026-12-05T06:00:00.000Z",
};

const items: StockHealthItem[] = [{ sku: "AAA-01", brand: "B", priority: "Top", siteStatus: "active", itemName: "A" }];
const excluded = parseExcludedSkus([]);
const stockBySku = new Map([["AAA-01", 4]]);
const ropBySku = new Map([["AAA-01", 10]]);

const { sendStockHealthSummaryEmail, prisma } = vi.hoisted(() => ({
  sendStockHealthSummaryEmail: vi.fn(async () => ({ success: true })),
  prisma: {
    emailTemplate: { findUnique: vi.fn(async () => null) },
    company: { findUnique: vi.fn(async () => ({ name: "Test Co" })) },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/maileroo", () => ({ sendStockHealthSummaryEmail, sendErpSyncFailureAlertEmail: vi.fn() }));
vi.mock("@/lib/shop-stock-status/load", () => ({ loadShopStockStatus: vi.fn(async () => shopStock) })); // current value
vi.mock("@/lib/stock-health/rop-status", async (orig) => ({
  ...(await orig<typeof import("@/lib/stock-health/rop-status")>()),
  loadStockHealthRopData: vi.fn(async () => ({
    items,
    stockBySku,
    stockByWarehouse: new Map(),
    fetchedAt: new Date(shopStock.fetchedAt),
    excluded,
    ropBySku,
    ropRows: buildRopRows(buildCommonSkuRows(items, stockBySku, excluded), ropBySku),
  })),
}));
vi.mock("@/lib/stock-health/weekly-summary", async (orig) => ({
  ...(await orig<typeof import("@/lib/stock-health/weekly-summary")>()),
  loadPreviousStockHealthSnapshot: vi.fn(async () => null),
  loadStockHealthSkuSnapshot: vi.fn(async () => []),
}));

const strip = (html: string) =>
  html.replace(/<[^>]+>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").trim();

/** Rows (td texts) and headings (th texts) of the table after `heading`. */
function tableAfter(html: string, heading: string) {
  const start = html.indexOf(heading);
  expect(start, heading).toBeGreaterThan(-1);
  const open = html.indexOf("<table", start);
  const table = html.slice(open, html.indexOf("</table>", open));
  const trs = table.split(/<tr[\s>]/).slice(1);
  const cellsOf = (tr: string, tag: "td" | "th") =>
    [...tr.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => strip(m[1]));
  return {
    heads: trs.map((tr) => cellsOf(tr, "th")).filter((r) => r.length > 0),
    rows: trs.map((tr) => cellsOf(tr, "td")).filter((r) => r.length > 0),
  };
}

/** Drops the Type cell (only on each group's first row) so every row is [Location, …]. */
const withoutType = (row: string[]) => (row[0] === "Shop" || row[0] === "Online" ? row.slice(1) : row);

describe("Company Wise card = the mail's two Company Wise tables", () => {
  it("every row and number matches (preview mail vs the card's table)", async () => {
    const { sendTestStockHealthSummaryMail } = await import("@/lib/stock-health/summary-mail");
    const { buildCompanyWiseLocations } = await import("@/lib/stock-health/company-wise");
    const { CompanyWiseTable } = await import("@/components/organisms/stock-health-company-wise");

    const [preview] = await sendTestStockHealthSummaryMail("co1", "template", { preview: "rop" });
    expect(preview.status).toBe("preview");
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
    const mail = preview.html ?? "";
    const companyWise = tableAfter(mail, "Stock Availability Status - Company Wise</h2>");
    const outOfStock = tableAfter(mail, "Stock Availability Status - Company Wise - Out of Stock</h2>");

    // The screen: the same loader + builder as its API route, rendered by the card's table.
    const locations = buildCompanyWiseLocations(shopStock);
    const screen = tableAfter(
      `<h2>screen</h2>${renderToStaticMarkup(createElement(CompanyWiseTable, { locations }))}`,
      "screen</h2>",
    );

    // Columns: the mail's Company Wise columns + Company Total, then Out of Stock's 0' Stock ones.
    expect(screen.heads[0]).toEqual([
      "Type", "Location", "Pass", "Pass %", "Fail", "Fail %", "No ROP - With Stock", "No ROP - With Stock %",
      "No ROP - No Stock", "Grand Total", "Company Total", "0' Stock", "0' Stock %",
    ]);
    expect(companyWise.heads[0]).toEqual(screen.heads[0].slice(0, 11));
    expect(outOfStock.heads[0]).toEqual(["Type", "Location", "Grand Total", "0' Stock", "0' Stock %"]);
    const priorities = ["Top", "Low", "New", "Disc.", "Blank"];
    expect(screen.heads[1]).toEqual([...companyWise.heads[1], ...outOfStock.heads[1].slice(priorities.length)]);

    // Rows: Shop locations then Online, dashboard order, Type merged per group.
    expect(screen.rows.map((r) => r[0]).filter((c) => c === "Shop" || c === "Online")).toEqual(["Shop", "Online"]);
    expect(screen.rows.map((r) => withoutType(r)[0])).toEqual(locations.map((l) => l.label));
    expect(screen.rows).toHaveLength(14);

    const P = priorities.length;
    const lines: string[] = [];
    let cells = 0;
    screen.rows.forEach((raw, i) => {
      const s = withoutType(raw);
      const cw = withoutType(companyWise.rows[i]);
      const oos = withoutType(outOfStock.rows[i]);
      expect(cw[0]).toBe(s[0]);
      expect(oos[0]).toBe(s[0]);
      // Screen = Company Wise row (incl. Grand Total + Company Total) + Out of Stock's 0' Stock cells.
      const fromMail = [...cw, ...oos.slice(1 + P)];
      expect(s, s[0]).toEqual(fromMail);
      // Out of Stock's Grand Total is the same as Company Wise's.
      expect(oos.slice(1, 1 + P)).toEqual(cw.slice(1 + 6 * P + 1, 1 + 7 * P + 1));
      cells += s.length - 1;
      lines.push(`${s[0].padEnd(13)} Pass ${s.slice(1, 1 + P).join("/")} · Grand Total ${cw.slice(1 + 6 * P + 1, 1 + 7 * P + 1).join("/")} · Company Total ${cw.at(-1)} · 0' Stock ${oos.slice(1 + P, 1 + 2 * P).join("/")} → same`);
    });
    console.log(`\nCompany Wise: ${screen.rows.length} rows, ${cells} numbers — screen card vs mail (preview), all identical`);
    console.log(lines.join("\n"));
  });

  it("follows the Locations screen: a new shop appears, a switched-off one disappears (card and mail)", async () => {
    const { sendTestStockHealthSummaryMail } = await import("@/lib/stock-health/summary-mail");
    const { buildCompanyWiseLocations } = await import("@/lib/stock-health/company-wise");

    // As saved on Shop Stock Status → Locations: Kandy added as a Shop, KAD switched off (the
    // loader only returns switched-on locations), Galle moved first.
    const active = SEEDED_SHOP_STOCK_LOCATIONS.filter((l) => l.key !== "kad");
    const galle = active.find((l) => l.key === "galle")!;
    const changed = [
      galle,
      ...active.filter((l) => l.key !== "galle" && l.type === "shop"),
      {
        key: "kandy",
        name: "Kandy",
        type: "shop" as const,
        warehouses: [{ erpnextInstanceId: null, warehouse: "Shop Warehouse - KDY", role: "own" as const }],
        ropColumnKeys: ["kandy_shop"],
      },
      ...active.filter((l) => l.type === "online"),
    ];
    const columns = buildShopStockTabColumns(changed);
    const before = shopStock;
    shopStock = {
      columns,
      tabs: { shops: rows(columns.shops.map((c) => c.key), 2), online: rows(columns.online.map((c) => c.key), 5) },
      fetchedAt: before.fetchedAt,
    };
    try {
      const card = buildCompanyWiseLocations(shopStock).map((l) => `${l.type}: ${l.label}`);
      const [preview] = await sendTestStockHealthSummaryMail("co1", "template", { preview: "rop" });
      const mail = tableAfter(preview.html ?? "", "Stock Availability Status - Company Wise</h2>");
      let type = "";
      const mailRows = mail.rows.map((r) => {
        if (r[0] === "Shop" || r[0] === "Online") type = r[0];
        return `${type}: ${withoutType(r)[0]}`;
      });
      console.log("\nAfter the Locations change — card:", card.join(" | "));
      console.log("After the Locations change — mail:", mailRows.join(" | "));
      expect(card).toEqual(mailRows);
      expect(card[0]).toBe("Shop: Galle");
      expect(card).toContain("Shop: Kandy");
      expect(card).not.toContain("Online: KAD");
      expect(card).toHaveLength(14);
    } finally {
      shopStock = before;
    }
  });
});
