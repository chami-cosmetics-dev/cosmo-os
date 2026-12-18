import sriLanka from "@svg-maps/sri-lanka";
import { describe, expect, it } from "vitest";

import { districtOfTown } from "@/lib/address-district";
import { CITY_COORDS, mapCityName } from "@/lib/customer-map/cities";
import { createCustomerMapTally } from "@/lib/customer-map/calc";
import {
  districtFromDeliveryAddress,
  townFromContact,
  townFromDeliveryAddress,
} from "@/lib/customer-map/district";
import { districtFromSvgName, projectToMap } from "@/lib/customer-map/heat";
import { pathContains } from "@/lib/customer-map/svg";

describe("city positions", () => {
  it("every town has a district, and its position lies inside that district on the map", () => {
    const shapes = new Map(
      sriLanka.locations.flatMap((l) => {
        const d = districtFromSvgName(l.name);
        return d ? [[d, l.path] as const] : [];
      })
    );
    const outside: string[] = [];
    for (const [city, [lat, lng]] of Object.entries(CITY_COORDS)) {
      const district = districtOfTown(city);
      if (!district) {
        outside.push(`${city}: no district`);
        continue;
      }
      const at = projectToMap(lat, lng);
      if (!pathContains(shapes.get(district as never)!, at.x, at.y)) outside.push(`${city} (${district})`);
    }
    expect(outside).toEqual([]);
  });

  it("merges spellings and ignores towns with no position", () => {
    expect(mapCityName("Kegalla")).toBe("Kegalle");
    expect(mapCityName("Sri Jayawardenepura Kotte")).toBe("Kotte");
    expect(mapCityName("Nowhereville")).toBeNull();
  });
});

describe("town of an address", () => {
  it("reads the city field, then a single town named in the address lines", () => {
    expect(townFromDeliveryAddress({ city: "Nugegoda" }, "Colombo")).toBe("Nugegoda");
    expect(townFromDeliveryAddress({ city: "Colombo 5", address1: "12 Galle Road" }, "Colombo")).toBe("Colombo");
    expect(townFromDeliveryAddress({ city: "", address1: "5 Temple Rd, Maharagama" }, "Colombo")).toBe("Maharagama");
    expect(townFromDeliveryAddress({ address1: "Nugegoda, Maharagama" }, "Colombo")).toBeNull();
  });

  it("ignores a town that is not in the chosen district", () => {
    expect(townFromDeliveryAddress({ city: "Nugegoda" }, "Kandy")).toBeNull();
    expect(townFromDeliveryAddress({ city: "Nugegoda" }, null)).toBeNull();
  });

  it("uses a contact's saved town", () => {
    expect(townFromContact({ district: "Colombo", city: null, town: "Nugegoda", address: null }, "Colombo")).toBe(
      "Nugegoda"
    );
  });
});

describe("city counts", () => {
  it("counts each customer once per town and keeps unknown towns at the district", () => {
    const tally = createCustomerMapTally();
    const base = { channel: "online" as const, district: "Colombo" as const, isLoyalty: false };
    tally.add({ ...base, customerKey: "a", city: "Nugegoda" });
    tally.add({ ...base, customerKey: "a", city: "Nugegoda" });
    tally.add({ ...base, customerKey: "b", city: "Nugegoda", isLoyalty: true });
    tally.add({ ...base, customerKey: "c", city: null });
    tally.add({ ...base, customerKey: "d", city: "Maharagama" });
    tally.add({ ...base, channel: "shop", customerKey: "e", city: "Maharagama" });
    const result = tally.result();
    const nugegoda = result.cities.find((c) => c.city === "Nugegoda");
    expect(nugegoda).toMatchObject({ district: "Colombo", customers: 2, loyaltyCustomers: 1 });
    expect(result.cities.find((c) => c.city === "Maharagama")?.customers).toBe(1);
    expect(result.uncitied).toEqual([{ district: "Colombo", customers: 1, loyaltyCustomers: 0 }]);
  });
});

describe("district from the town an address ends with", () => {
  it.each([
    ["351/G1, Nirmala Mawatha, Raddolugama, Raddolugama", "Gampaha"],
    ["H/o, Papiliyana, Pickup", "Colombo"],
    ["h/o papiliyana, already paid via koko, pickup", "Colombo"],
    ["252A, Kinniyadi road, Addalaichenai 10, Addalaichenai", "Ampara"],
    ["12, Temple Road, Col 06", "Colombo"],
  ])("%s", (address1, district) => {
    expect(districtFromDeliveryAddress({ address1 })).toBe(district);
  });

  it("stays unplaced when no part is a known town", () => {
    expect(districtFromDeliveryAddress({ address1: "No 4, main street, 99999" })).toBeNull();
  });
});
