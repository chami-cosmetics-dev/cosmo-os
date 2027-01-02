import { describe, expect, it } from "vitest";

import { isOgfMallSaleOrder } from "@/lib/ogf-sale-filter";

describe("isOgfMallSaleOrder", () => {
  it("keeps LWK shop POS sales", () => {
    expect(
      isOgfMallSaleOrder({
        sourceName: "erpnext-pos",
        erpnextWarehouse: "Shop Warehouse - LWK",
      }),
    ).toBe(true);
  });

  it("keeps USP shop POS sales", () => {
    expect(
      isOgfMallSaleOrder({
        sourceName: "erpnext-pos",
        erpnextWarehouse: "Shop Warehouse - USP",
      }),
    ).toBe(true);
  });

  it("drops USP online main-warehouse invoices", () => {
    expect(
      isOgfMallSaleOrder({
        sourceName: "erpnext",
        erpnextWarehouse: "Main Warehouse - USP",
      }),
    ).toBe(false);
  });

  it("drops shop warehouse rows that are not POS", () => {
    expect(
      isOgfMallSaleOrder({
        sourceName: "erpnext",
        erpnextWarehouse: "Shop Warehouse - USP",
      }),
    ).toBe(false);
  });
});
