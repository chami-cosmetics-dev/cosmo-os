import { describe, expect, it } from "vitest";

import { createCustomerResolver } from "@/lib/customer-map/calc";
import { saleFromAdapt, saleFromOrder, type AdaptRow, type OrderRow } from "@/lib/customer-map/sale-rows";

const invoice = (locationName: string): AdaptRow => ({
  id: "1",
  updatedAt: new Date(0),
  invoiceDate: new Date(0),
  contactId: "c1",
  locationName,
  lineItems: [],
  companyLocation: null,
  contact: { district: null, address: null, city: null, town: null, phoneNumber: null },
});

describe("old invoices with no customer address", () => {
  const resolver = createCustomerResolver();

  it.each([
    ["Head Office- Pepiliyana", "pepiliyana", "Colombo"],
    ["Pepiliyana Shop", "pepiliyana", "Colombo"],
    ["Kiribathgoda Showroom", "kiribathgoda", "Gampaha"],
    ["Cosmetics Salon", "negombo", "Gampaha"],
  ])("counts %s as a showroom sale", (name, shop, district) => {
    expect(saleFromAdapt(invoice(name), resolver)).toMatchObject({ channel: "shop", shop, district });
  });
});

describe("only completed orders", () => {
  const resolver = createCustomerResolver();
  const order = (over: Partial<OrderRow>): OrderRow =>
    ({
      sourceName: "web",
      shippingAddress: null,
      shippingLines: null,
      customerPhone: "0712345678",
      customerEmail: null,
      customerId: null,
      cancelledAt: null,
      financialStatus: "paid",
      fulfillmentStage: "dispatched",
      deliveryCompleteAt: null,
      posProfile: null,
      erpnextWarehouse: null,
      companyLocation: { name: "Online", address: null },
      returns: [],
      ...over,
    }) as OrderRow;

  it("leaves out an online order not yet delivered", () => {
    expect(saleFromOrder(order({}), resolver)).toBeNull();
    expect(saleFromOrder(order({ fulfillmentStage: "invoice_complete" }), resolver)).toBeNull();
  });

  it("counts a delivered online order and a shop sale", () => {
    expect(saleFromOrder(order({ deliveryCompleteAt: new Date(0) }), resolver)).not.toBeNull();
    expect(saleFromOrder(order({ sourceName: "erpnext-pos" }), resolver)).not.toBeNull();
  });
});
