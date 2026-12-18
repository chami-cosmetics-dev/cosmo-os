/** Reads the district outlines in @svg-maps/sri-lanka (only "m" / "z" path commands). Pure. */

type Point = [number, number];

function rings(path: string): Point[][] {
  const tokens = path.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const out: Point[][] = [];
  let ring: Point[] | null = null;
  let command = "";
  let x = 0;
  let y = 0;
  for (let i = 0; i < tokens.length; ) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      command = tokens[i];
      i += 1;
      if (command === "z" || command === "Z") ring = null;
      continue;
    }
    const dx = Number(tokens[i]);
    const dy = Number(tokens[i + 1]);
    i += 2;
    const relative = command === command.toLowerCase();
    x = relative ? x + dx : dx;
    y = relative ? y + dy : dy;
    if (!ring) {
      ring = [];
      out.push(ring);
    }
    ring.push([x, y]);
  }
  return out;
}

function area(ring: Point[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** Centre of mass of the district's largest piece (islands off the coast are ignored). */
export function districtCenter(path: string): { x: number; y: number } {
  const largest = rings(path).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0];
  if (!largest || largest.length === 0) return { x: 0, y: 0 };
  const a = area(largest);
  if (Math.abs(a) < 1e-6) {
    const x = largest.reduce((sum, p) => sum + p[0], 0) / largest.length;
    const y = largest.reduce((sum, p) => sum + p[1], 0) / largest.length;
    return { x, y };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < largest.length; i += 1) {
    const [x1, y1] = largest[i];
    const [x2, y2] = largest[(i + 1) % largest.length];
    const cross = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/** Whether a point (map coordinates) lies inside any piece of a district's outline. */
export function pathContains(path: string, x: number, y: number): boolean {
  return rings(path).some((ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}
