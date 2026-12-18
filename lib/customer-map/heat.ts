/** Customer Map: heat-map colours, sizes and shop positions on the SVG map. Pure. */

import { DISTRICTS, type District } from "@/lib/customer-map/district";

/** Blue (few) > green > yellow > orange > red (most). */
const HEAT_STOPS: Array<[number, [number, number, number]]> = [
  [0, [59, 130, 246]],
  [0.25, [34, 197, 94]],
  [0.5, [250, 204, 21]],
  [0.75, [249, 115, 22]],
  [1, [220, 38, 38]],
];

export const HEAT_GRADIENT_CSS = `linear-gradient(to right, ${HEAT_STOPS.map(
  ([at, [r, g, b]]) => `rgb(${r}, ${g}, ${b}) ${at * 100}%`
).join(", ")})`;

/**
 * Position on the colour scale, 0 to 1: the smallest non-zero district is blue,
 * the largest red. Log scale: counts are very uneven (the biggest district can
 * have 50x the smallest), and a straight scale would paint all the others blue.
 */
export function heatFraction(count: number, max: number, min = 1): number {
  if (!(count > 0) || !(max > 0)) return 0;
  const low = Math.log1p(Math.min(min, max));
  const span = Math.log1p(max) - low;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (Math.log1p(count) - low) / span));
}

export function heatColor(fraction: number): string {
  const t = Math.min(1, Math.max(0, fraction));
  for (let i = 1; i < HEAT_STOPS.length; i += 1) {
    const [end, to] = HEAT_STOPS[i];
    if (t > end) continue;
    const [start, from] = HEAT_STOPS[i - 1];
    const k = (t - start) / (end - start);
    const [r, g, b] = from.map((channel, c) => Math.round(channel + (to[c] - channel) * k));
    return `rgb(${r}, ${g}, ${b})`;
  }
  const [, [r, g, b]] = HEAT_STOPS[HEAT_STOPS.length - 1];
  return `rgb(${r}, ${g}, ${b})`;
}

/** Radius of a marker or heat blob that grows with the square root of the count. */
export function bubbleRadius(count: number, max: number, min: number, maxRadius: number): number {
  if (!(count > 0) || !(max > 0)) return 0;
  return min + (maxRadius - min) * Math.sqrt(Math.min(1, count / max));
}

/** Names in @svg-maps/sri-lanka that differ from ours. */
const SVG_NAME_ALIASES: Record<string, District> = { moneragala: "Monaragala" };

export function districtFromSvgName(name: string): District | null {
  const key = name.trim().toLowerCase();
  return SVG_NAME_ALIASES[key] ?? DISTRICTS.find((d) => d.toLowerCase() === key) ?? null;
}

/**
 * Latitude / longitude to the map's own coordinates (viewBox 0 0 450 793). The
 * map is a plain latitude/longitude projection; the scale and the 3 px shift come
 * from fitting the island's extremes, and every shop falls inside its district.
 */
const PIXELS_PER_DEGREE = 202.6;

export function projectToMap(lat: number, lng: number): { x: number; y: number } {
  return {
    x: 449.4 - (81.88 - lng) * PIXELS_PER_DEGREE + 3,
    y: (9.83 - lat) * PIXELS_PER_DEGREE,
  };
}

/**
 * Moves overlapping circles apart so that each one can be seen and hovered
 * (shops a few hundred metres from each other land on the same spot). Circles
 * that do not overlap stay exactly where they are.
 */
export function spreadCircles<T extends { x: number; y: number; r: number }>(
  circles: T[],
  gap = 1
): T[] {
  const moved = circles.map((c) => ({ ...c }));
  for (let pass = 0; pass < 200; pass += 1) {
    let overlapping = false;
    for (let i = 0; i < moved.length; i += 1) {
      for (let j = i + 1; j < moved.length; j += 1) {
        const a = moved[i];
        const b = moved[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        const short = a.r + b.r + gap - distance;
        if (short <= 0.01) continue;
        overlapping = true;
        // Two circles on the exact same point have no direction, so pick one.
        const ux = distance ? dx / distance : 1;
        const uy = distance ? dy / distance : 0;
        a.x -= (ux * short) / 2;
        a.y -= (uy * short) / 2;
        b.x += (ux * short) / 2;
        b.y += (uy * short) / 2;
      }
    }
    if (!overlapping) break;
  }
  return moved;
}
