import { describe, expect, it } from "vitest";

import { bubbleRadius, districtFromSvgName, heatColor, heatFraction, projectToMap, spreadCircles,
} from "@/lib/customer-map/heat";
import { CUSTOMER_MAP_SHOPS } from "@/lib/customer-map/shops";

describe("heat colours", () => {
  it("runs blue, green, yellow, orange, red", () => {
    expect(heatColor(0)).toBe("rgb(59, 130, 246)");
    expect(heatColor(0.25)).toBe("rgb(34, 197, 94)");
    expect(heatColor(0.5)).toBe("rgb(250, 204, 21)");
    expect(heatColor(0.75)).toBe("rgb(249, 115, 22)");
    expect(heatColor(1)).toBe("rgb(220, 38, 38)");
  });

  it("clamps out-of-range values", () => {
    expect(heatColor(-1)).toBe(heatColor(0));
    expect(heatColor(5)).toBe(heatColor(1));
  });

  it("gives no heat to zero and full heat to the maximum, and spreads small counts", () => {
    expect(heatFraction(0, 100)).toBe(0);
    expect(heatFraction(100, 100)).toBe(1);
    expect(heatFraction(6, 984, 6)).toBe(0);
    expect(heatFraction(984, 984, 6)).toBe(1);
    expect(heatFraction(20, 984, 6)).toBeGreaterThan(0.1);
    expect(heatFraction(10, 100)).toBeGreaterThan(heatFraction(5, 100));
    expect(heatFraction(7, 7, 7)).toBe(1);
  });

  it("sizes bubbles between the minimum and the maximum", () => {
    expect(bubbleRadius(0, 100, 4, 20)).toBe(0);
    expect(bubbleRadius(100, 100, 4, 20)).toBe(20);
    expect(bubbleRadius(1, 100, 4, 20)).toBeGreaterThan(4);
  });
});

describe("map positions", () => {
  it("matches the map's district names, including Moneragala", () => {
    expect(districtFromSvgName("Nuwara Eliya")).toBe("Nuwara Eliya");
    expect(districtFromSvgName("Moneragala")).toBe("Monaragala");
    expect(districtFromSvgName("Nowhere")).toBeNull();
  });

  it("puts Galle on the south-west and Negombo north of Colombo", () => {
    const galle = CUSTOMER_MAP_SHOPS.galle;
    const negombo = CUSTOMER_MAP_SHOPS.negombo;
    const g = projectToMap(galle.lat, galle.lng);
    const n = projectToMap(negombo.lat, negombo.lng);
    expect(g.y).toBeGreaterThan(700);
    expect(n.y).toBeLessThan(g.y);
    expect(g.x).toBeGreaterThan(n.x);
  });
});

describe("district centres", () => {
  it("puts each district's centre inside the island's box and Colombo near its coast", async () => {
    const { default: map } = await import("@svg-maps/sri-lanka");
    const { districtCenter } = await import("@/lib/customer-map/svg");
    const centers = Object.fromEntries(map.locations.map((l) => [l.id, districtCenter(l.path)]));
    for (const c of Object.values(centers)) {
      expect(c.x).toBeGreaterThan(0);
      expect(c.x).toBeLessThan(450);
      expect(c.y).toBeGreaterThan(0);
      expect(c.y).toBeLessThan(793);
    }
    expect(centers.jaffna.y).toBeLessThan(centers.colombo.y);
    expect(centers.colombo.y).toBeLessThan(centers.galle.y);
    expect(centers.colombo.x).toBeLessThan(centers.kandy.x);
  });
});

describe("spreadCircles", () => {
  it("separates circles that sit on each other and leaves the rest alone", () => {
    const [a, b, c, far] = spreadCircles([
      { x: 10, y: 10, r: 8 },
      { x: 10, y: 10, r: 8 },
      { x: 11, y: 12, r: 8 },
      { x: 200, y: 200, r: 8 },
    ]);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) {
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(16);
    }
    expect(far).toEqual({ x: 200, y: 200, r: 8 });
  });
});
