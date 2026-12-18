/**
 * Customer Map: which of the 25 districts an address or shop belongs to.
 * Stricter than the order-ingest inference: when unsure, return null so the
 * address is listed for fixing instead of being guessed.
 */

import {
  districtOfTown,
  inferDistrictFromAddressText,
  inferTownFromAddressText,
  resolveAddressDistrict,
} from "@/lib/address-district";
import { mapCityName } from "@/lib/customer-map/cities";
import { CUSTOMER_MAP_SHOPS } from "@/lib/customer-map/shops";
import { districtFromLastTown } from "@/lib/customer-map/town-districts";
import {
  resolveOrderPlacement,
  shopFromName,
  type CallConversionShopKey,
} from "@/lib/customer-insight/call-conversion-channel";

export const DISTRICTS = [
  "Ampara",
  "Anuradhapura",
  "Badulla",
  "Batticaloa",
  "Colombo",
  "Galle",
  "Gampaha",
  "Hambantota",
  "Jaffna",
  "Kalutara",
  "Kandy",
  "Kegalle",
  "Kilinochchi",
  "Kurunegala",
  "Mannar",
  "Matale",
  "Matara",
  "Monaragala",
  "Mullaitivu",
  "Nuwara Eliya",
  "Polonnaruwa",
  "Puttalam",
  "Ratnapura",
  "Trincomalee",
  "Vavuniya",
] as const;

export type District = (typeof DISTRICTS)[number];

/** "Kandy Road", "Galle Rd" name a road, not where the customer lives. */
const ROAD_NAME = /[\p{L}\d'-]+\s+(road|rd|mawatha|mw|street|lane)\b\.?/giu;

function field(address: unknown, key: string): string {
  if (!address || typeof address !== "object") return "";
  const value = (address as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

const stripRoads = (value: string) => value.replace(ROAD_NAME, " ");

export function asDistrict(value: string | null | undefined): District | null {
  return DISTRICTS.find((d) => d === value) ?? null;
}

function isOutsideSriLanka(address: unknown): boolean {
  const code = field(address, "country_code").toUpperCase();
  return Boolean(code) && code !== "LK";
}

/** True when the address says nothing but "Pickup". */
export function isPickupOnlyAddress(address: unknown): boolean {
  const parts = ["address1", "address2", "city"]
    .flatMap((key) => field(address, key).split(","))
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => /^pick\s*-?\s*up$/i.test(part));
}

/**
 * District of a delivery address: district in `province`, else the city, else
 * the address lines (only when they point to a single district).
 */
export function districtFromDeliveryAddress(address: unknown): District | null {
  if (isOutsideSriLanka(address)) return null;

  const province = field(address, "province").toLowerCase();
  const fromProvince = DISTRICTS.find((d) => d.toLowerCase() === province);
  if (fromProvince) return fromProvince;

  const city = stripRoads(field(address, "city"));
  const fromCity = asDistrict(inferDistrictFromAddressText(city));
  if (fromCity) return fromCity;

  const hits = new Set<District>();
  const segments = `${field(address, "address1")},${field(address, "address2")}`.split(",");
  for (const segment of segments) {
    const hit = asDistrict(inferDistrictFromAddressText(stripRoads(segment)));
    if (hit) hits.add(hit);
  }
  if (hits.size === 1) return [...hits][0];

  // Last resort: the town the address ends with.
  const whole = ["address1", "address2", "city"].map((key) => field(address, key)).join(",");
  return asDistrict(districtFromLastTown(whole));
}

/** The mapped town only when it really lies in the district we already chose. */
function townInDistrict(town: string | null, district: District | null): string | null {
  if (!town || !district || districtOfTown(town) !== district) return null;
  return mapCityName(town);
}

/**
 * The town of a delivery address, for the city-level heatmap: the city field, else
 * an address line that names exactly one listed town. Null when none (the customer
 * is then counted at the district centre). `district` is the district already
 * chosen for the sale; a town in another district is ignored.
 */
export function townFromDeliveryAddress(address: unknown, district: District | null): string | null {
  if (!district || isOutsideSriLanka(address)) return null;
  const fromCity = townInDistrict(inferTownFromAddressText(stripRoads(field(address, "city"))), district);
  if (fromCity) return fromCity;

  const hits = new Set<string>();
  for (const segment of `${field(address, "address1")},${field(address, "address2")}`.split(",")) {
    const town = townInDistrict(inferTownFromAddressText(stripRoads(segment)), district);
    if (town) hits.add(town);
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/** Shop named by a location name; "One GalleFace" is OGF. */
function shopFromLocationName(name: string): CallConversionShopKey | null {
  return /one\s*galle\s*face/i.test(name) ? "ogf" : shopFromName(name);
}

export type ShopSale = {
  posProfile: string | null;
  erpnextWarehouse: string | null;
  locationName: string | null;
  locationAddress: string | null;
};

/**
 * The shop that made a sale: POS profile / warehouse, else the shop named by
 * the location. A web location is never a shop.
 */
export function shopKeyForSale(sale: ShopSale): CallConversionShopKey | null {
  const placement = resolveOrderPlacement({
    sourceName: "pos",
    posProfile: sale.posProfile,
    erpnextWarehouse: sale.erpnextWarehouse,
    merchantKey: null,
    merchantLabel: null,
  });
  if (placement?.group === "shop") return placement.key;

  const name = sale.locationName?.trim() ?? "";
  if (/\bweb\b|\bonline\b/i.test(name)) return null;
  return shopFromLocationName(name);
}

/**
 * District of the shop that made a sale; else the location's own address. A web
 * location's address is never used, because it is the office, not the shop.
 */
export function districtFromShop(sale: ShopSale): District | null {
  const key = shopKeyForSale(sale);
  if (key) return asDistrict(CUSTOMER_MAP_SHOPS[key].district);

  const name = sale.locationName?.trim() ?? "";
  if (/\bweb\b|\bonline\b/i.test(name)) return null;
  return asDistrict(resolveAddressDistrict({ address1: sale.locationAddress ?? "" }));
}

const CONTACT_DISTRICT_SPELLINGS: Record<string, District> = {
  anuradapura: "Anuradhapura",
  mulativu: "Mullaitivu",
  moneragala: "Monaragala",
  kegalla: "Kegalle",
};

export type ContactAddress = {
  district: string | null;
  address: string | null;
  city: string | null;
  town: string | null;
};

/**
 * District from a contact's saved profile: the district field (placeholders
 * such as "Default District" do not match), else the address / city / town.
 */
export function districtFromContact(contact: ContactAddress | null | undefined): District | null {
  if (!contact) return null;
  const label = contact.district?.trim().toLowerCase() ?? "";
  const fromLabel =
    DISTRICTS.find((d) => d.toLowerCase() === label) ?? CONTACT_DISTRICT_SPELLINGS[label];
  if (fromLabel) return fromLabel;
  return (
    districtFromDeliveryAddress({ city: contact.city, address1: contact.address }) ??
    districtFromDeliveryAddress({ city: contact.town })
  );
}

/** The town of a contact's saved address (town, then city, then address). */
export function townFromContact(
  contact: ContactAddress | null | undefined,
  district: District | null
): string | null {
  if (!contact) return null;
  return (
    townFromDeliveryAddress({ city: contact.town }, district) ??
    townFromDeliveryAddress({ city: contact.city, address1: contact.address }, district)
  );
}

/**
 * Pickup order with no customer address: the shop named on the shipping line
 * (for example "Pickup - DTD"). Null when it is not a pickup or the shop is unknown.
 */
export function districtFromPickupShop(shippingLines: unknown): District | null {
  if (!Array.isArray(shippingLines)) return null;
  for (const line of shippingLines) {
    const title =
      line && typeof line === "object" ? (line as Record<string, unknown>).title : null;
    if (typeof title !== "string" || !/pick\s*-?\s*up/i.test(title)) continue;
    const shop = shopFromName(title);
    if (shop) return asDistrict(CUSTOMER_MAP_SHOPS[shop].district);
  }
  return null;
}
