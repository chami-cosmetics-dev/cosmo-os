/** Turns an order or an Adapt invoice into one placed Customer Map sale. Shared by the live count and the snapshot sync. */

import type { Prisma } from "@prisma/client";

import { adaptSaleTotalWhere } from "@/lib/customer-insight/lifetime-total";
import { isSaleCounted, type createCustomerResolver, type CustomerMapSale } from "@/lib/customer-map/calc";
import {
  asDistrict,
  districtFromContact,
  districtFromDeliveryAddress,
  districtFromPickupShop,
  districtFromShop,
  isPickupOnlyAddress,
  shopKeyForSale,
  townFromContact,
  townFromDeliveryAddress,
} from "@/lib/customer-map/district";
import { placedByHand } from "@/lib/customer-map/overrides";
import { CUSTOMER_MAP_SHOPS } from "@/lib/customer-map/shops";
import { splitAdaptLines } from "@/lib/reports/adapt-history-dump";
import { isPosOrderSource } from "@/lib/fulfillment-queue-filters";

type Resolver = ReturnType<typeof createCustomerResolver>;

export const ORDER_SELECT = {
  id: true,
  createdAt: true,
  updatedAt: true,
  sourceName: true,
  shippingAddress: true,
  shippingLines: true,
  customerPhone: true,
  customerEmail: true,
  customerId: true,
  cancelledAt: true,
  financialStatus: true,
  fulfillmentStage: true,
  deliveryCompleteAt: true,
  posProfile: true,
  erpnextWarehouse: true,
  companyLocation: { select: { name: true, address: true } },
  returns: {
    select: { actionType: true },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
} satisfies Prisma.OrderSelect;

export const ADAPT_SELECT = {
  id: true,
  updatedAt: true,
  invoiceDate: true,
  contactId: true,
  locationName: true,
  lineItems: true,
  companyLocation: { select: { name: true, address: true } },
  contact: { select: { district: true, address: true, city: true, town: true, phoneNumber: true } },
} satisfies Prisma.AdaptPurchaseHistorySelect;

export type OrderRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;
export type AdaptRow = Prisma.AdaptPurchaseHistoryGetPayload<{ select: typeof ADAPT_SELECT }>;

export { adaptSaleTotalWhere };

/**
 * Old invoices with no customer address that are counted as a showroom's own
 * customers, by the location named on the invoice.
 */
const OLD_HISTORY_SHOWROOMS = [
  { location: /head\s*office.*pepiliyana|pepiliyana\s*shop/i, shop: "pepiliyana" },
  { location: /kiribathgoda\s*showroom/i, shop: "kiribathgoda" },
  { location: /cosmetics\s*salon/i, shop: "negombo" },
] as const;

/** Staff numbers (last 9 digits): their sales are left out of the map entirely. */
const STAFF_PHONES = new Set(["881234567"]);

const isStaffPhone = (phone: string | null | undefined) =>
  STAFF_PHONES.has((phone ?? "").replace(/\D/g, "").slice(-9));

function addressLabel(address: unknown): string {
  if (!address || typeof address !== "object") return "(no delivery address)";
  const record = address as Record<string, unknown>;
  return ["address1", "address2", "city", "province", "country"]
    .map((key) => (typeof record[key] === "string" ? (record[key] as string).trim() : ""))
    .filter((value) => value && !/^sri\s*lanka$/i.test(value))
    .join(", ");
}

/** The order export's "Completed" or "Delivery Completed": a shop sale, or an online order delivered. */
const isCompleted = (order: OrderRow) =>
  isPosOrderSource(order.sourceName) || Boolean(order.deliveryCompleteAt);

/** The placed sale for an order; null when it does not count (not completed, cancelled, returned, ...). */
export function saleFromOrder(order: OrderRow, resolver: Resolver): CustomerMapSale | null {
  if (!isSaleCounted(order) || !isCompleted(order) || isStaffPhone(order.customerPhone)) return null;
  const buyer = resolver.resolve({
    phone: order.customerPhone,
    email: order.customerEmail,
    customerId: order.customerId,
  });
  const shopSale = {
    posProfile: order.posProfile,
    erpnextWarehouse: order.erpnextWarehouse,
    locationName: order.companyLocation.name,
    locationAddress: order.companyLocation.address,
  };
  if (!isPosOrderSource(order.sourceName)) {
    // The customer's address first; a pickup with none goes to the pickup shop,
    // or, when the address only says "Pickup", to where the order was placed.
    const district =
      districtFromDeliveryAddress(order.shippingAddress) ??
      districtFromPickupShop(order.shippingLines) ??
      (isPickupOnlyAddress(order.shippingAddress) ? districtFromShop(shopSale) : null);
    const byHand = district ? null : placedByHand(order.customerPhone);
    const placedIn = district ?? asDistrict(byHand?.district);
    return {
      ...buyer,
      channel: "online",
      district: placedIn,
      city: byHand?.city ?? townFromDeliveryAddress(order.shippingAddress, placedIn),
      unmatchedLabel: placedIn ? undefined : addressLabel(order.shippingAddress),
    };
  }
  return {
    ...buyer,
    channel: "shop",
    shop: shopKeyForSale(shopSale),
    district: districtFromShop(shopSale),
    unmatchedLabel: [order.companyLocation.name, order.erpnextWarehouse, order.posProfile]
      .filter(Boolean)
      .join(" / "),
  };
}

/**
 * The placed sale for an older Adapt invoice. Shop or online is decided as in the Adapt
 * report (pos_sale = 1 when the invoice has a store-pickup line). With no delivery address
 * on file, the customer's saved address is used; failing that, a shop sale's location.
 */
export function saleFromAdapt(row: AdaptRow, resolver: Resolver): CustomerMapSale | null {
  if (isStaffPhone(row.contact?.phoneNumber)) return null;
  const buyer = resolver.resolve({ contactId: row.contactId });
  const name = row.locationName?.trim() || row.companyLocation?.name || "";
  const isShop = splitAdaptLines(row.lineItems).posSale;
  const contactDistrict = districtFromContact(row.contact);
  const byHand = isShop || contactDistrict ? null : placedByHand(row.contact?.phoneNumber);
  if (!contactDistrict && !byHand) {
    const showroom = OLD_HISTORY_SHOWROOMS.find((s) => s.location.test(name))?.shop;
    if (showroom) {
      return {
        ...buyer,
        channel: "shop",
        shop: showroom,
        district: asDistrict(CUSTOMER_MAP_SHOPS[showroom].district),
        city: null,
      };
    }
  }
  const shopSale = {
    posProfile: null,
    erpnextWarehouse: null,
    locationName: name,
    locationAddress: row.companyLocation?.address ?? null,
  };
  return {
    ...buyer,
    channel: isShop ? "shop" : "online",
    shop: isShop ? shopKeyForSale(shopSale) : null,
    district:
      contactDistrict ?? asDistrict(byHand?.district) ?? (isShop ? districtFromShop(shopSale) : null),
    city: isShop ? null : (byHand?.city ?? townFromContact(row.contact, contactDistrict)),
    unmatchedLabel: `Old history, no customer address: ${name || "(no location)"}${isShop ? " (shop)" : ""}`,
  };
}
