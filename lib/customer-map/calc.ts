/** Customer Map counting rules. Pure (no DB). */

import type { CallConversionShopKey } from "@/lib/customer-insight/call-conversion-channel";
import { isOrderReversed } from "@/lib/customer-insight/lifetime-total";
import { DISTRICTS, type District } from "@/lib/customer-map/district";
import { CITY_COORDS } from "@/lib/customer-map/cities";
import { CUSTOMER_MAP_SHOPS } from "@/lib/customer-map/shops";
import { districtOfTown } from "@/lib/address-district";
import { canonicalPhoneForErpCustomerId } from "@/lib/phone-lookup";

export type CustomerMapChannel = "online" | "shop";
export type LoyaltyFilter = "all" | "loyalty" | "non_loyalty";

/** One sale that counts, already placed (district null = could not be matched). */
export type CustomerMapSale = {
  channel: CustomerMapChannel;
  district: District | null;
  /** Null when the sale has no phone, email or customer record. */
  customerKey: string | null;
  isLoyalty: boolean;
  /** How many identical sales this stands for (the snapshot groups them); default 1. */
  count?: number;
  /** Online sales: the town within the district (a name from cities.ts); null when unknown. */
  city?: string | null;
  /** The shop that made a shop sale (for the shop marker); null when not known. */
  shop?: CallConversionShopKey | null;
  /** What failed to match, for the fix-up list. Unused when district is set. */
  unmatchedLabel?: string;
};

export type ChannelCount = { customers: number; loyaltyCustomers: number };

/** How the period's customers had bought before and within it. */
export type BuyerCounts = {
  /** No purchase recorded before the period (needs the earlier sales, see addEarlier). */
  newCustomers: number;
  existingCustomers: number;
  /** Two or more purchases within the period. */
  repeatCustomers: number;
};

export type CustomerMapShopCount = ChannelCount & {
  key: CallConversionShopKey;
  label: string;
  lat: number;
  lng: number;
};

/** Online customers in one town, for the city-level heatmap. */
export type CustomerMapCityCount = ChannelCount & {
  city: string;
  district: District;
  lat: number;
  lng: number;
};

export type CustomerMapResult = {
  /** Online customers by town (only towns with a position on the map). */
  cities: CustomerMapCityCount[];
  /** Online customers in a district whose town is not known: shown at the district centre. */
  uncitied: Array<ChannelCount & { district: District }>;
  districts: Array<{
    district: District;
    online: ChannelCount;
    shop: ChannelCount;
    /** Online and shop together, each customer once. */
    combined: ChannelCount;
  }>;
  /**
   * True unique customers (each counted once, whatever districts they appear in):
   * online = customers with an online sale; all = online and shop together.
   */
  totals: { online: ChannelCount; all: ChannelCount };
  buyers: { online: BuyerCounts; all: BuyerCounts };
  /** One entry per shop that has customers. */
  shops: CustomerMapShopCount[];
  /** Of the unique customers, how many have no sale matched to any district. */
  customersWithoutDistrict: number;
  /** Sales with no way to tell who bought; not in any customer count. */
  salesWithoutCustomer: Record<CustomerMapChannel, number>;
  unmatched: Array<{
    channel: CustomerMapChannel;
    address: string;
    sales: number;
    customers: number;
  }>;
};

type ReversibleOrder = {
  cancelledAt: Date | null;
  financialStatus: string | null;
  fulfillmentStage: string | null;
  /** Newest return first. */
  returns: Array<{ actionType: string | null }>;
};

/** Cancelled, voided, refunded and returned orders are not sales. */
export function isSaleCounted(order: ReversibleOrder): boolean {
  if (isOrderReversed(order)) return false;
  if (order.financialStatus?.trim().toLowerCase() === "refunded") return false;
  // A return that was re-arranged went back out to the customer.
  const latest = order.returns[0];
  return !latest || latest.actionType === "rearrange";
}

export type ContactIdentity = {
  id: string;
  isLoyalty: boolean;
  phones: Array<string | null>;
  emails: Array<string | null>;
};

const phoneKey = (raw: string | null | undefined) => {
  const value = raw?.trim();
  if (!value) return null;
  return canonicalPhoneForErpCustomerId(value) ?? value;
};

const emailKey = (raw: string | null | undefined) => raw?.trim().toLowerCase() || null;

/**
 * Who bought: the contact matched by phone, else by email; with no contact,
 * the phone / email / customer record itself.
 */
export function createCustomerResolver() {
  type Match = { id: string; isLoyalty: boolean };
  const byId = new Map<string, Match>();
  const byPhone = new Map<string, Match>();
  const byEmail = new Map<string, Match>();

  // Duplicate contacts can share a number: loyalty on any of them counts.
  const index = (map: Map<string, Match>, key: string | null, match: Match) => {
    if (!key) return;
    const current = map.get(key);
    if (!current) map.set(key, match);
    else if (match.isLoyalty && !current.isLoyalty) {
      // Sales by this phone / email belong to the loyalty contact.
      current.isLoyalty = true;
      current.id = match.id;
    }
  };

  return {
    addContact(contact: ContactIdentity) {
      const match = { id: contact.id, isLoyalty: contact.isLoyalty };
      byId.set(contact.id, match);
      for (const phone of contact.phones) index(byPhone, phoneKey(phone), { ...match });
      for (const email of contact.emails) index(byEmail, emailKey(email), { ...match });
    },

    resolve(sale: {
      contactId?: string | null;
      phone?: string | null;
      email?: string | null;
      customerId?: string | null;
    }): { customerKey: string | null; isLoyalty: boolean } {
      const phone = phoneKey(sale.phone);
      const email = emailKey(sale.email);
      const match =
        (sale.contactId ? byId.get(sale.contactId) : undefined) ??
        (phone ? byPhone.get(phone) : undefined) ??
        (email ? byEmail.get(email) : undefined);
      if (match) {
        // Same person whether the sale carried a contact id, phone or email.
        return { customerKey: `contact:${match.id}`, isLoyalty: match.isLoyalty };
      }
      const customerKey = phone
        ? `phone:${phone}`
        : email
          ? `email:${email}`
          : sale.customerId
            ? `customer:${sale.customerId}`
            : null;
      return { customerKey, isLoyalty: false };
    },
  };
}

const matchesLoyalty = (isLoyalty: boolean, filter: LoyaltyFilter) =>
  filter === "all" || (filter === "loyalty") === isLoyalty;

export function createCustomerMapTally(
  loyalty: LoyaltyFilter = "all",
  /** Customer keys whose sales are left out altogether. */
  excluded: ReadonlySet<string> = new Set()
) {
  type Sets = { all: Set<string>; loyal: Set<string> };
  const sets = (): Sets => ({ all: new Set(), loyal: new Set() });
  const byDistrict = new Map(DISTRICTS.map((d) => [d, { online: sets(), shop: sets(), combined: sets() }]));
  const everyone = sets();
  const onlineEveryone = sets();
  const byShop = new Map<CallConversionShopKey, Sets>();
  const placed = new Set<string>();
  const byCity = new Map<string, Sets>();
  const uncitied = new Map(DISTRICTS.map((d) => [d, sets()]));
  // First reason a customer's sale could not be placed (for the "who are they" list).
  const salesWithoutCustomer = { online: 0, shop: 0 };
  const unmatched = new Map<
    string,
    { channel: CustomerMapChannel; address: string; sales: number; customers: Set<string> }
  >();

  const add = (target: Sets, key: string, isLoyalty: boolean) => {
    target.all.add(key);
    if (isLoyalty) target.loyal.add(key);
  };
  const count = (s: Sets): ChannelCount => ({
    customers: s.all.size,
    loyaltyCustomers: s.loyal.size,
  });

  // Purchases per customer, and who had already bought before the period.
  const purchases = { all: new Map<string, number>(), online: new Map<string, number>() };
  const earlier = new Set<string>();
  const buyers = (bought: Map<string, number>): BuyerCounts => {
    let existingCustomers = 0;
    let repeatCustomers = 0;
    for (const [key, times] of bought) {
      if (earlier.has(key)) existingCustomers += 1;
      if (times >= 2) repeatCustomers += 1;
    }
    return { newCustomers: bought.size - existingCustomers, existingCustomers, repeatCustomers };
  };

  return {
    /** A sale from before the period, on any channel: its customer is not a new one. */
    addEarlier({ customerKey }: Pick<CustomerMapSale, "customerKey">) {
      if (customerKey) earlier.add(customerKey);
    },

    add(sale: CustomerMapSale) {
      if (!matchesLoyalty(sale.isLoyalty, loyalty)) return;
      if (sale.customerKey && excluded.has(sale.customerKey)) return;
      const { customerKey: key } = sale;
      const n = sale.count ?? 1;

      if (!sale.district) {
        const address = sale.unmatchedLabel?.trim() || "(blank)";
        const id = `${sale.channel}|${address.toLowerCase()}`;
        const row =
          unmatched.get(id) ??
          { channel: sale.channel, address, sales: 0, customers: new Set<string>() };
        row.sales += n;
        if (key) {
          row.customers.add(key);
        }
        unmatched.set(id, row);
      }

      if (!key) {
        salesWithoutCustomer[sale.channel] += n;
        return;
      }
      add(everyone, key, sale.isLoyalty);
      purchases.all.set(key, (purchases.all.get(key) ?? 0) + n);
      if (sale.channel === "online") purchases.online.set(key, (purchases.online.get(key) ?? 0) + n);
      if (sale.channel === "online") add(onlineEveryone, key, sale.isLoyalty);
      if (sale.channel === "shop" && sale.shop) {
        const shopSets = byShop.get(sale.shop) ?? sets();
        add(shopSets, key, sale.isLoyalty);
        byShop.set(sale.shop, shopSets);
      }
      if (!sale.district) return;
      placed.add(key);
      add(byDistrict.get(sale.district)![sale.channel], key, sale.isLoyalty);
      add(byDistrict.get(sale.district)!.combined, key, sale.isLoyalty);
      if (sale.channel === "online") {
        if (sale.city && CITY_COORDS[sale.city]) {
          const citySets = byCity.get(sale.city) ?? sets();
          add(citySets, key, sale.isLoyalty);
          byCity.set(sale.city, citySets);
        } else {
          add(uncitied.get(sale.district)!, key, sale.isLoyalty);
        }
      }
    },

    result(): CustomerMapResult {
      return {
        cities: [...byCity]
          .flatMap(([city, citySets]) => {
          const district = DISTRICTS.find((d) => d === districtOfTown(city));
          if (!district) return [];
          const [lat, lng] = CITY_COORDS[city];
          return [{ city, district, lat, lng, ...count(citySets) }];
        })
          .sort((a, b) => b.customers - a.customers || a.city.localeCompare(b.city)),
        uncitied: DISTRICTS.map((district) => ({ district, ...count(uncitied.get(district)!) })).filter(
          (row) => row.customers > 0
        ),
        districts: DISTRICTS.map((district) => {
          const row = byDistrict.get(district)!;
          return {
            district,
            online: count(row.online),
            shop: count(row.shop),
            combined: count(row.combined),
          };
        }),
        totals: { online: count(onlineEveryone), all: count(everyone) },
        buyers: { online: buyers(purchases.online), all: buyers(purchases.all) },
        shops: [...byShop].map(([key, shopSets]) => ({
          key,
          label: CUSTOMER_MAP_SHOPS[key].label,
          lat: CUSTOMER_MAP_SHOPS[key].lat,
          lng: CUSTOMER_MAP_SHOPS[key].lng,
          ...count(shopSets),
        })),
        customersWithoutDistrict: everyone.all.size - placed.size,
        salesWithoutCustomer: { ...salesWithoutCustomer },
        unmatched: [...unmatched.values()]
          .map((row) => ({ ...row, customers: row.customers.size }))
          .sort((a, b) => b.sales - a.sales || a.address.localeCompare(b.address)),
      };
    },
  };
}
