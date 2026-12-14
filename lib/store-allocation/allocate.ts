/**
 * Short-shipment allocation: weight = need × (1 + sales).
 * Whole-number qtys summing to takeQty; cap at need while others still need.
 */

export type AllocateLocationInput = {
  key: string;
  need: number;
  sales: number;
  priority?: number;
};

export type AllocateLocationResult = {
  key: string;
  qty: number;
};

/** Split by positive ROP gaps; outlets share equally and online fills by priority. */
export function allocateByRopCoverage(takeQty: number, locations: Array<{ key: string; rop: number; stock: number; priority?: number; warehouseType?: string | null }>): AllocateLocationResult[] {
  const rows = locations.map((row) => ({ ...row, gap: Math.max(0, row.rop - row.stock), qty: 0 }));
  // This applies only to suggestions; all locations remain available for manual entry.
  const stockedOrRop = rows.filter((row) => !(row.rop === 0 && row.stock === 0));
  // If every selected warehouse is empty with no ROP, use the normal allocation split.
  const eligible = stockedOrRop.length ? stockedOrRop : rows;
  const online = eligible.filter((row) => row.warehouseType === "ONLINE").sort((a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) || a.key.localeCompare(b.key));
  const outlets = eligible.filter((row) => row.warehouseType === "OUTLET");
  const onlineGap = online.reduce((sum, row) => sum + row.gap, 0);
  const outletGap = outlets.reduce((sum, row) => sum + row.gap, 0);
  const totalGap = onlineGap + outletGap;
  const total = Number.isFinite(takeQty) ? Math.max(0, Math.floor(takeQty)) : 0;
  const gapQty = Math.min(total, Math.ceil(totalGap));
  const onlineGapQty = totalGap > 0 ? Math.round(gapQty * onlineGap / totalGap) : 0;
  const outletGapQty = gapQty - onlineGapQty;
  const surplus = total - gapQty;
  const onlineSurplus = online.length && outlets.length ? Math.ceil(surplus / 2) : online.length ? surplus : 0;
  const outletSurplus = surplus - onlineSurplus;
  let onlineQty = onlineGapQty;
  for (const row of online) {
    row.qty = Math.min(onlineQty, Math.ceil(row.gap));
    onlineQty -= row.qty;
  }
  if (online.length) {
    const onlineExtra = onlineQty + onlineSurplus;
    const each = Math.floor(onlineExtra / online.length);
    const remainder = onlineExtra % online.length;
    online.forEach((row, index) => { row.qty += each + (index < remainder ? 1 : 0); });
  }
  const outletQty = outletGapQty + outletSurplus;
  if (outlets.length) {
    const each = Math.floor(outletQty / outlets.length);
    const extra = outletQty % outlets.length;
    [...outlets].sort((a, b) => a.stock - b.stock || a.key.localeCompare(b.key)).forEach((row, index) => {
      row.qty = each + (index < extra ? 1 : 0);
    });
  }
  const unallocated = total - rows.reduce((sum, row) => sum + row.qty, 0);
  if (unallocated > 0 && eligible.length) {
    const fallback = online.length ? online : [...outlets].sort((a, b) => a.stock - b.stock || a.key.localeCompare(b.key));
    const targets = fallback.length ? fallback : eligible;
    for (let index = 0; index < unallocated; index++) targets[index % targets.length].qty++;
  }
  return rows.map(({ key, qty }) => ({ key, qty }));
}

function priorityFactor(priority: number): number {
  if (priority <= 1) return 3;
  if (priority === 2) return 1.5;
  return 1;
}

function largestRemainder(
  takeQty: number,
  weights: Array<{ key: string; weight: number; cap: number | null }>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of weights) out.set(w.key, 0);
  if (takeQty <= 0 || weights.length === 0) return out;

  const totalWeight = weights.reduce((s, w) => s + w.weight, 0);
  if (totalWeight <= 0) {
    // Equal split among uncapped or all keys
    const keys = weights.map((w) => w.key);
    const base = Math.floor(takeQty / keys.length);
    let rem = takeQty - base * keys.length;
    for (const key of keys) {
      let q = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
      const cap = weights.find((w) => w.key === key)?.cap;
      if (cap != null) q = Math.min(q, cap);
      out.set(key, q);
    }
    // Fix sum if caps reduced total
    const sum = [...out.values()].reduce((a, b) => a + b, 0);
    if (sum < takeQty) {
      const order = [...weights].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
      let left = takeQty - sum;
      for (const w of order) {
        if (left <= 0) break;
        const cur = out.get(w.key) ?? 0;
        const room = w.cap == null ? left : Math.max(0, w.cap - cur);
        const add = Math.min(room, left);
        out.set(w.key, cur + add);
        left -= add;
      }
    }
    return out;
  }

  type Frac = { key: string; floor: number; frac: number; cap: number | null };
  const parts: Frac[] = weights.map((w) => {
    const raw = (takeQty * w.weight) / totalWeight;
    const floor = Math.floor(raw);
    return { key: w.key, floor, frac: raw - floor, cap: w.cap };
  });

  let assigned = 0;
  for (const p of parts) {
    let q = p.floor;
    if (p.cap != null) q = Math.min(q, p.cap);
    out.set(p.key, q);
    assigned += q;
  }

  let remaining = takeQty - assigned;
  const byFrac = [...parts].sort(
    (a, b) => b.frac - a.frac || a.key.localeCompare(b.key),
  );
  while (remaining > 0) {
    let progressed = false;
    for (const p of byFrac) {
      if (remaining <= 0) break;
      const cur = out.get(p.key) ?? 0;
      if (p.cap != null && cur >= p.cap) continue;
      out.set(p.key, cur + 1);
      remaining -= 1;
      progressed = true;
    }
    if (!progressed) break;
  }

  return out;
}

/**
 * Allocate takeQty across locations.
 * When any location has need > 0: weight = need * (1 + sales) * priority factor, cap at need.
 * When all needs are 0: sales-only weights (or equal if all sales 0), no caps.
 */
export function allocateTakeQty(
  takeQty: number,
  locations: AllocateLocationInput[],
  applyPriorityMinimum = true,
): AllocateLocationResult[] {
  const safeTake = Number.isFinite(takeQty) ? Math.max(0, Math.floor(takeQty)) : 0;
  const normalized = locations.map((loc) => ({
    key: loc.key,
    need: Number.isFinite(loc.need) ? Math.max(0, loc.need) : 0,
    sales: Number.isFinite(loc.sales) ? Math.max(0, loc.sales) : 0,
    priority:
      Number.isFinite(loc.priority) && loc.priority != null
        ? Math.min(3, Math.max(1, Math.floor(loc.priority)))
        : 2,
  }));

  if (safeTake === 0 || normalized.length === 0) {
    return normalized.map((l) => ({ key: l.key, qty: 0 }));
  }

  // Reserve up to three units for every selected Priority 1 location first.
  // The remaining quantity still follows the normal need/sales formula.
  if (applyPriorityMinimum) {
    const priorityOne = normalized.filter((location) => location.priority === 1);
    if (priorityOne.length > 0) {
      let remaining = safeTake;
      const reserved = new Map<string, number>();
      for (const location of priorityOne) {
        const qty = Math.min(3, remaining);
        reserved.set(location.key, qty);
        remaining -= qty;
        if (remaining === 0) break;
      }
      const remainder = allocateTakeQty(remaining, locations, false);
      return normalized.map((location) => ({
        key: location.key,
        qty: (reserved.get(location.key) ?? 0) + (remainder.find((row) => row.key === location.key)?.qty ?? 0),
      }));
    }
  }

  const anyNeed = normalized.some((l) => l.need > 0);

  if (anyNeed) {
    // Multi-pass: allocate with caps, redistribute leftover while needs remain
    const remainingNeed = new Map(normalized.map((l) => [l.key, l.need]));
    const allocated = new Map(normalized.map((l) => [l.key, 0]));
    let left = safeTake;

    while (left > 0) {
      const active = normalized.filter((l) => (remainingNeed.get(l.key) ?? 0) > 0);
      if (active.length === 0) {
        // Excess above all needs: sales-only among all locations
        const excessWeights = normalized.map((l) => ({
          key: l.key,
          weight: (l.sales > 0 ? l.sales : 1) * priorityFactor(l.priority),
          cap: null as number | null,
        }));
        const extra = largestRemainder(left, excessWeights);
        for (const [key, qty] of extra) {
          allocated.set(key, (allocated.get(key) ?? 0) + qty);
        }
        left = 0;
        break;
      }

      const weightsFixed = active.map((l) => ({
        key: l.key,
        weight: Math.max(0, l.need) * (1 + l.sales) * priorityFactor(l.priority),
        cap: remainingNeed.get(l.key) ?? 0,
      }));

      const round = largestRemainder(left, weightsFixed);
      let given = 0;
      for (const [key, qty] of round) {
        if (qty <= 0) continue;
        allocated.set(key, (allocated.get(key) ?? 0) + qty);
        remainingNeed.set(key, Math.max(0, (remainingNeed.get(key) ?? 0) - qty));
        given += qty;
      }
      if (given <= 0) break;
      left -= given;
    }

    return normalized.map((l) => ({ key: l.key, qty: allocated.get(l.key) ?? 0 }));
  }

  // All needs zero
  const salesWeights = normalized.map((l) => ({
    key: l.key,
    weight: (l.sales > 0 ? l.sales : 0) * priorityFactor(l.priority),
    cap: null as number | null,
  }));
  const totalSales = salesWeights.reduce((s, w) => s + w.weight, 0);
  const weights =
    totalSales > 0
      ? salesWeights
      : normalized.map((l) => ({
          key: l.key,
          weight: priorityFactor(l.priority),
          cap: null as number | null,
        }));
  const result = largestRemainder(safeTake, weights);
  return normalized.map((l) => ({ key: l.key, qty: result.get(l.key) ?? 0 }));
}
