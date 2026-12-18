import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PriceUpdateDraft } from "./shared";
import type { OsfErpCredentials } from "@/lib/osf/erp-stock";

const mocks = vi.hoisted(() => ({ slots: vi.fn(), warehouses: vi.fn(), bins: vi.fn(), outlets: vi.fn(), locations: vi.fn(), suppliers: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { outlet: { findMany: mocks.outlets }, companyLocation: { findMany: mocks.locations }, supplier: { findMany: mocks.suppliers } } }));
vi.mock("@/lib/material-transfer/erp", () => ({ resolveTransferSlots: mocks.slots, listTransferWarehouses: mocks.warehouses }));
vi.mock("@/lib/osf/erp-stock", () => ({ fetchBinActualQty: mocks.bins }));
import { previewPriceUpdate, readItemPrices, readTaskStock, readPriceUpdateItem } from "./erp";

const cfg: OsfErpCredentials = { baseUrl: "https://erp.example.invalid", apiKey: "mock", apiSecret: "mock" };
const stockWarehouses = [{ slot: "erp1" as const, warehouse: "Shop Kiribathgoda - COSMO", companyLocationId: "location-1" }];
const draft = (): PriceUpdateDraft => ({
  title: "Price revision", reason: "Supplier change", outletIds: ["outlet-1"],
  items: [{ sku: "SKU1", itemName: "Product", prices: [{ slot: "erp1", priceList: "Standard Selling", rate: 100 }] }],
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.slots.mockResolvedValue({ erp1: { id: "instance-1", cfg }, erp2: null });
  mocks.outlets.mockResolvedValue([{ id: "outlet-1", name: "Kiribathgoda" }]);
  mocks.locations.mockResolvedValue([{ id: "location-1", erpnextCompany: "Cosmetics", erpnextInstanceId: "instance-1" }]);
  mocks.suppliers.mockResolvedValue([{ id: "supplier-1" }]);
  mocks.warehouses.mockResolvedValue([{ name: stockWarehouses[0].warehouse, company: "Cosmetics" }]);
  mocks.bins.mockResolvedValue(new Map([[`${stockWarehouses[0].warehouse}::SKU1`, 5]]));
  mocks.fetch.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => ({ data: url.includes("Item%20Price") ? [{ name: "PRICE-1", currency: "LKR", price_list_rate: 90 }] : { item_code: "SKU1", item_name: "Product", disabled: 0, stock_uom: "Nos" } }),
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("Price Update ERP boundaries", () => {
  it.each([0, 1])("allows disabled=%s items with zero stock without writing to ERP", async disabled => {
    mocks.bins.mockResolvedValue(new Map());
    mocks.fetch.mockImplementation(async (url: string) => ({ ok: true, json: async () => ({ data: url.includes("Item%20Price")
      ? [{ name: "PRICE-1", currency: "LKR", price_list_rate: 90 }]
      : { item_code: "SKU1", disabled, stock_uom: "Nos" } }) }));
    const result = await previewPriceUpdate("tenant-a", draft());
    expect(result[0].prices[0]).toMatchObject({ error: null, oldRate: 90 });
    expect(result[0].tasks[0]).toMatchObject({ stock: 0, error: null });
    expect(await readTaskStock("tenant-a", "SKU1", stockWarehouses)).toBe(0);
    expect((await readPriceUpdateItem(cfg, "SKU1")).disabled).toBe(disabled);
    expect(mocks.fetch.mock.calls.every(([, options]) => !options.method || options.method === "GET")).toBe(true);
  });

  it("still rejects missing item metadata without trying to create or enable an item", async () => {
    mocks.fetch.mockResolvedValue({ ok: false, status: 404 });
    await expect(readPriceUpdateItem(cfg, "MISSING")).rejects.toThrow("Unable to find item");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][1]).not.toHaveProperty("body");
  });

  it.each(["erp1", "erp2"] as const)("reads prices only from selected %s while retaining outlet stock totals", async slot => {
    const cfg2 = { ...cfg, baseUrl: "https://erp2.example.invalid" };
    mocks.slots.mockResolvedValue({ erp1: { id: "instance-1", cfg }, erp2: { id: "instance-2", cfg: cfg2 } });
    mocks.warehouses.mockImplementation(async (credentials: OsfErpCredentials) => credentials.baseUrl === cfg.baseUrl ? [{ name: stockWarehouses[0].warehouse, company: "Cosmetics" }] : []);
    const input = draft(); input.items[0].prices[0].slot = slot;
    const result = await previewPriceUpdate("tenant-a", input);
    expect(result[0].tasks[0]).toMatchObject({ stock: 5, error: null });
    expect(result[0].prices).toHaveLength(1);
    expect(result[0].prices[0]).toMatchObject({ slot, error: null });
    const priceCalls = mocks.fetch.mock.calls.filter(([url]) => String(url).includes("Item%20Price"));
    expect(priceCalls).toHaveLength(1);
    expect(priceCalls[0][0]).toContain(slot === "erp1" ? cfg.baseUrl : cfg2.baseUrl);
  });

  it("still requires the affected outlet's price list in a selected ERP", async () => {
    const input = draft(); input.items[0].prices[0].priceList = "OGF Price List";
    const result = await previewPriceUpdate("tenant-a", input);
    expect(result[0].tasks[0]).toMatchObject({ stock: null, error: expect.stringContaining("Standard Selling") });
  });

  it("uses tenant-filtered outlets and locations before ERP reads", async () => {
    const result = await previewPriceUpdate("tenant-a", draft());
    expect(mocks.slots).toHaveBeenCalledWith("tenant-a");
    expect(mocks.outlets.mock.calls[0][0].where.companyId).toBe("tenant-a");
    expect(mocks.locations.mock.calls[0][0].where.companyId).toBe("tenant-a");
    expect(mocks.suppliers).not.toHaveBeenCalled();
    expect(result[0].tasks[0]).toMatchObject({ stock: 5, error: null });
  });

  it("rejects an outlet outside the company before contacting ERP", async () => {
    mocks.outlets.mockResolvedValue([]);
    await expect(previewPriceUpdate("tenant-a", draft())).rejects.toThrow("outside your company");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.warehouses).not.toHaveBeenCalled();
  });

  it("fails closed on ambiguous company-location mapping", async () => {
    mocks.locations.mockResolvedValue([
      { id: "location-1", erpnextCompany: "Cosmetics", erpnextInstanceId: "instance-1" },
      { id: "location-2", erpnextCompany: "Cosmetics", erpnextInstanceId: "instance-1" },
    ]);
    const result = await previewPriceUpdate("tenant-a", draft());
    expect(result[0].tasks[0]).toMatchObject({ stock: null, error: expect.stringContaining("Ambiguous") });
  });

  it("rejects duplicate Item Price records instead of choosing one", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [{ name: "one" }, { name: "two" }] }) });
    await expect(readItemPrices(cfg, "SKU1", "Standard Selling")).rejects.toThrow("Multiple Item Prices");
  });

  it("rejects non-LKR prices", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [{ name: "one", currency: "USD", price_list_rate: 90 }] }) });
    await expect(readItemPrices(cfg, "SKU1", "Standard Selling")).rejects.toThrow("Unexpected currency");
  });

  it("propagates stock outages instead of reporting zero", async () => {
    mocks.bins.mockRejectedValue(new Error("ERP unavailable"));
    await expect(readTaskStock("tenant-a", "SKU1", stockWarehouses)).rejects.toThrow("ERP unavailable");
  });

  it("does not double-count a repeated warehouse mapping", async () => {
    expect(await readTaskStock("tenant-a", "SKU1", [...stockWarehouses, ...stockWarehouses])).toBe(5);
  });

  it("preserves canonical ERP stock when the submitted SKU differs only by case", async () => {
    const input = draft(); input.items[0].sku = "sku1";
    const result = await previewPriceUpdate("tenant-a", input);
    expect(result[0].tasks[0].stock).toBe(5);
    expect(await readTaskStock("tenant-a", "sku1", stockWarehouses)).toBe(5);
  });

  it("does not let a negative warehouse hide physical stock in another warehouse", async () => {
    const other = { ...stockWarehouses[0], warehouse: "Shop Kiribathgoda Secondary - COSMO" };
    mocks.bins.mockResolvedValue(new Map([[`${stockWarehouses[0].warehouse}::SKU1`, 5], [`${other.warehouse}::SKU1`, -5]]));
    await expect(readTaskStock("tenant-a", "SKU1", [...stockWarehouses, other])).rejects.toThrow("negative stock");
  });
});

