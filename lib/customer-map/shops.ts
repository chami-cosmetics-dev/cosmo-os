import type { CallConversionShopKey } from "@/lib/customer-insight/call-conversion-channel";

export type CustomerMapShop = {
  label: string;
  district: string;
  /** Approximate shop position, for the marker on the map. Check against Google Maps. */
  lat: number;
  lng: number;
};

/** The retail shops: their district (confirmed) and where they stand. */
export const CUSTOMER_MAP_SHOPS: Record<CallConversionShopKey, CustomerMapShop> = {
  ogf: { label: "One Galle Face (OGF)", district: "Colombo", lat: 6.9265, lng: 79.8447 },
  cool_planet: { label: "Cool Planet Nugegoda", district: "Colombo", lat: 6.8656, lng: 79.8999 },
  maharagama: { label: "Maharagama", district: "Colombo", lat: 6.848, lng: 79.9265 },
  pepiliyana: { label: "Pepiliyana", district: "Colombo", lat: 6.858, lng: 79.901 },
  kiribathgoda: { label: "Kiribathgoda", district: "Gampaha", lat: 6.9785, lng: 79.9275 },
  negombo: { label: "Negombo", district: "Gampaha", lat: 7.209, lng: 79.8358 },
  galle: { label: "Galle", district: "Galle", lat: 6.0535, lng: 80.221 },
};
