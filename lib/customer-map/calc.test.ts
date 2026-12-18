import { describe, expect, it } from "vitest";

import {
  createCustomerMapTally,
  createCustomerResolver,
  isSaleCounted,
  type CustomerMapSale,
} from "@/lib/customer-map/calc";
import {
  DISTRICTS,
  districtFromContact,
  districtFromDeliveryAddress,
  districtFromPickupShop,
  districtFromShop,
} from "@/lib/customer-map/district";
import { parseCustomerMapFilters } from "@/lib/customer-map/params";

const sale = (over: Partial<CustomerMapSale> = {}): CustomerMapSale => ({
  channel: "online",
  district: "Kandy",
  customerKey: "a",
  isLoyalty: false,
  ...over,
});

const district = (result: ReturnType<ReturnType<typeof createCustomerMapTally>["result"]>, name: string) =>
  result.districts.find((d) => d.district === name)!;

describe("customer map counting", () => {
  it("lists all 25 districts, even with no customers", () => {
    expect(createCustomerMapTally().result().districts).toHaveLength(25);
    expect(new Set(DISTRICTS).size).toBe(25);
  });

  it("counts customers, not orders", () => {
    const tally = createCustomerMapTally();
    tally.add(sale());
    tally.add(sale());
    expect(district(tally.result(), "Kandy").online.customers).toBe(1);
  });

  it("counts a customer in both channels and districts, once in the total", () => {
    const tally = createCustomerMapTally();
    tally.add(sale());
    tally.add(sale({ channel: "shop", district: "Galle" }));
    const result = tally.result();
    expect(district(result, "Kandy").online.customers).toBe(1);
    expect(district(result, "Galle").shop.customers).toBe(1);
    expect(result.totals.all.customers).toBe(1);
    expect(result.totals.online.customers).toBe(1);
  });

  it("counts loyalty customers separately and filters by loyalty", () => {
    const sales = [sale({ isLoyalty: true }), sale({ customerKey: "b" })];
    const run = (filter: "all" | "loyalty" | "non_loyalty") => {
      const tally = createCustomerMapTally(filter);
      sales.forEach((s) => tally.add(s));
      return district(tally.result(), "Kandy").online;
    };
    expect(run("all")).toEqual({ customers: 2, loyaltyCustomers: 1 });
    expect(run("loyalty")).toEqual({ customers: 1, loyaltyCustomers: 1 });
    expect(run("non_loyalty")).toEqual({ customers: 1, loyaltyCustomers: 0 });
  });

  it("lists unmatched addresses and keeps unidentified sales out of customer counts", () => {
    const tally = createCustomerMapTally();
    tally.add(sale({ district: null, unmatchedLabel: "freeship" }));
    tally.add(sale({ district: null, unmatchedLabel: "Freeship" }));
    tally.add(sale({ customerKey: null }));
    const result = tally.result();
    expect(result.unmatched).toEqual([
      { channel: "online", address: "freeship", sales: 2, customers: 1 },
    ]);
    expect(result.customersWithoutDistrict).toBe(1);
    expect(result.salesWithoutCustomer).toEqual({ online: 1, shop: 0 });
    expect(district(result, "Kandy").online.customers).toBe(0);
  });
});

describe("which orders count", () => {
  const order = {
    cancelledAt: null,
    financialStatus: "paid",
    fulfillmentStage: "order_received",
    returns: [] as Array<{ actionType: string | null }>,
  };

  it("counts an order still waiting for delivery", () => {
    expect(isSaleCounted(order)).toBe(true);
  });

  it.each([
    { cancelledAt: new Date() },
    { financialStatus: "voided" },
    { financialStatus: "refunded" },
    { fulfillmentStage: "returned" },
    { fulfillmentStage: "returned_to_store" },
    { returns: [{ actionType: null }] },
  ])("ignores cancelled and returned orders: %o", (change) => {
    expect(isSaleCounted({ ...order, ...change })).toBe(false);
  });

  it("counts a return that was re-arranged", () => {
    expect(isSaleCounted({ ...order, returns: [{ actionType: "rearrange" }] })).toBe(true);
  });
});

describe("who bought", () => {
  const resolver = createCustomerResolver();
  resolver.addContact({
    id: "c1",
    isLoyalty: true,
    phones: ["0771234567"],
    emails: ["A@x.com"],
  });

  it("treats phone formats, email and contact id as one customer", () => {
    const expected = { customerKey: "contact:c1", isLoyalty: true };
    expect(resolver.resolve({ phone: "+94771234567" })).toEqual(expected);
    expect(resolver.resolve({ email: "a@x.com" })).toEqual(expected);
    expect(resolver.resolve({ contactId: "c1" })).toEqual(expected);
  });

  it("falls back to the phone, and to nothing for a walk-in", () => {
    expect(resolver.resolve({ phone: "0712223333" })).toEqual({
      customerKey: "phone:0712223333",
      isLoyalty: false,
    });
    expect(resolver.resolve({})).toEqual({ customerKey: null, isLoyalty: false });
  });
});

describe("delivery address to district", () => {
  it.each([
    [{ city: "Nugegoda" }, "Colombo"],
    [{ city: "freeship", address1: "12 Temple Rd, Matara" }, "Matara"],
    [{ city: "Xyz", address1: "No 5, Kandy Road, Kiribathgoda" }, "Gampaha"],
    [{ province: "Jaffna", city: "Xyz" }, "Jaffna"],
  ])("matches %o", (address, expected) => {
    expect(districtFromDeliveryAddress(address)).toBe(expected);
  });

  it.each([
    null,
    { city: "freeship" },
    { city: "Xyz", address1: "45 Kandy Road" },
    { city: "Xyz", address1: "Galle, Matara" },
    { city: "Kandy", country_code: "AU" },
  ])("does not guess for %o", (address) => {
    expect(districtFromDeliveryAddress(address)).toBeNull();
  });
});

describe("shop to district", () => {
  const web = {
    posProfile: null,
    erpnextWarehouse: null,
    locationName: "Cosmetics.lk - New Web",
    locationAddress: "Pepiliyana Rd, Nugegoda",
  };

  it("uses the shop named on the sale, else the location", () => {
    expect(districtFromShop({ ...web, posProfile: "LMJ POS" })).toBe("Colombo");
    expect(
      districtFromShop({ ...web, locationName: "Cosmetics.lk - Kiribathgoda Showroom" })
    ).toBe("Gampaha");
  });

  it("never takes a web location's address as the shop", () => {
    expect(districtFromShop(web)).toBeNull();
  });
});

describe("filters", () => {
  const parse = (query: string) => parseCustomerMapFilters(new URLSearchParams(query));

  it("defaults to the whole history and all customers", () => {
    expect(parse("")).toEqual({ fromYmd: undefined, toYmd: undefined, loyalty: "all" });
  });

  it("rejects bad dates, reversed ranges and unknown loyalty values", () => {
    expect(parse("from=2026-02-30")).toHaveProperty("error");
    expect(parse("from=2026-02-02&to=2026-02-01")).toHaveProperty("error");
    expect(parse("loyalty=gold")).toHaveProperty("error");
  });
});

describe("pickup, contact and Adapt placement", () => {
  it("places a pickup order at the shop on its shipping line", () => {
    expect(districtFromPickupShop([{ title: "Pickup  - DTD" }])).toBe("Gampaha");
    expect(districtFromPickupShop([{ title: "PICK UP" }])).toBeNull();
    expect(districtFromPickupShop([{ title: "Standard delivery" }])).toBeNull();
    expect(districtFromPickupShop(null)).toBeNull();
  });

  it("reads a contact's district, with placeholders and old spellings handled", () => {
    const contact = { district: null, address: null, city: null, town: null };
    expect(districtFromContact({ ...contact, district: "Anuradapura" })).toBe("Anuradhapura");
    expect(districtFromContact({ ...contact, district: "Mulativu" })).toBe("Mullaitivu");
    expect(districtFromContact({ ...contact, district: "Default District", city: "Pottuvil" })).toBe(
      "Ampara"
    );
    expect(districtFromContact({ ...contact, district: "No District" })).toBeNull();
    expect(districtFromContact(null)).toBeNull();
  });

  it("knows the towns you gave", () => {
    const cases: Array<[string, string]> = [
      ["Katuneriya", "Puttalam"],
      ["Muddaragama", "Gampaha"],
      ["Pugoda", "Gampaha"],
      ["Habarana", "Anuradhapura"],
      ["Pottuvil", "Ampara"],
      ["Biyagama", "Gampaha"],
      ["Kalagedihena", "Gampaha"],
    ];
    for (const [city, expected] of cases) {
      expect(districtFromDeliveryAddress({ city })).toBe(expected);
    }
  });

  it("places a production shop sale by its Cosmo warehouse", () => {
    const sale = (posProfile: string, erpnextWarehouse: string) => ({
      posProfile,
      erpnextWarehouse,
      locationName: "Cosmetics.lk",
      locationAddress: null,
    });
    expect(districtFromShop(sale("Kiribathgoda Shop", "Kiribathgoda Shop Warehouse - Cosmo"))).toBe("Gampaha");
    expect(districtFromShop(sale("GCC Shop", "GCC Shop Warehouse - Cosmo"))).toBe("Galle");
    expect(districtFromShop(sale("Cool Planet Nugegoda Shop", "Cool Planet Nugegoda Shop Warehouse - Cosmo"))).toBe("Colombo");
    expect(districtFromShop(sale("DTD POS", "Shop Warehouse - DTD"))).toBe("Gampaha");
  });
});

describe("customers without a district", () => {
  it("lists only customers with no sale placed anywhere", () => {
    const tally = createCustomerMapTally();
    tally.add(sale({ customerKey: "a", district: null, unmatchedLabel: "Nowhere Rd" }));
    tally.add(sale({ customerKey: "a", district: "Kandy" })); // placed elsewhere: not listed
    tally.add(sale({ customerKey: "b", district: null, unmatchedLabel: "Unknown town" }));
    tally.add(sale({ customerKey: null, district: null }));
    expect(tally.result().customersWithoutDistrict).toBe(1);
  });
});

describe("snapshot groups and shared numbers", () => {
  it("counts a grouped sale as many sales but one customer", () => {
    const tally = createCustomerMapTally();
    tally.add(sale({ customerKey: "a", district: null, unmatchedLabel: "Nowhere", count: 5 }));
    tally.add(sale({ customerKey: null, count: 3 }));
    const result = tally.result();
    expect(result.unmatched[0]).toMatchObject({ address: "Nowhere", sales: 5, customers: 1 });
    expect(result.salesWithoutCustomer.online).toBe(3);
    expect(result.totals.online.customers).toBe(1);
  });

  it("keys a shared phone to the loyalty contact", () => {
    const resolver = createCustomerResolver();
    resolver.addContact({ id: "a", isLoyalty: false, phones: ["0771234567"], emails: [] });
    resolver.addContact({ id: "b", isLoyalty: true, phones: ["0771234567"], emails: [] });
    expect(resolver.resolve({ phone: "+94771234567" })).toEqual({ customerKey: "contact:b", isLoyalty: true });
  });
});
