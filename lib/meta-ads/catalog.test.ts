import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ companyLocation: { findMany: vi.fn() }, productItem: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { populateCatalogPrices } from "./catalog";
import { MetaClient } from "./client";
import type { ReportData } from "./model";
const report = () => ({ account: { currency: "LKR" }, levels: { ad: [{ ad_id: "123", campaign_id: "1", ad_name: "Cream", spend: "10" }] }, categories: new Map([["1", "Website Purchases"]]), warnings: [] } as unknown as ReportData);
beforeEach(() => { vi.clearAllMocks(); });
it("reads only the user's company and its Cosmetics.lk catalog, then populates matching prices", async () => {
  db.companyLocation.findMany.mockResolvedValue([{ id: "store", shopifyShopName: "cosmetics-store" }]);
  db.productItem.findMany.mockResolvedValue([{ shopifyProductId: "1", shopifyVariantId: "2", productTitle: "Cream", variantTitle: null, sku: "C1", handle: "cream", price: "1500" }]);
  const client = new MetaClient({ token: "token", accounts: ["act_1"], version: "v27.0", proof: undefined }, new AbortController().signal);
  vi.spyOn(client, "metadata").mockResolvedValue(new Map([["123", { creative: { object_url: "https://cosmetics.lk/products/cream" } }]]));
  const data = report(); await populateCatalogPrices(data, client, "company");
  expect(db.companyLocation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company", name: { equals: "Cosmetics.lk", mode: "insensitive" } } }));
  expect(db.productItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company", companyLocationId: "store" } }));
  expect(data.levels.ad[0].catalogPrice).toBe(1500);
});
it("never reads an unscoped catalog or applies LKR prices to another currency", async () => {
  const client = new MetaClient({ token: "token", accounts: ["act_1"], version: "v27.0", proof: undefined }, new AbortController().signal);
  await populateCatalogPrices(report(), client, null);
  const data = report(); data.account.currency = "USD";
  await populateCatalogPrices(data, client, "company");
  expect(db.companyLocation.findMany).not.toHaveBeenCalled(); expect(db.productItem.findMany).not.toHaveBeenCalled();
});
