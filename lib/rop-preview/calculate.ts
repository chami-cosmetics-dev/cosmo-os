export type Priority = "Top" | "Low" | "Newly Added" | "Discontinue" | "";
export type WarehouseType = "Shop" | "Online" | "Excluded";
export type InputRow = {
  sku: string;
  name: string;
  brand: string;
  base: string;
  warehouse: string;
  warehouseId: string;
  type: WarehouseType;
  priority: Priority;
  allowed: "Yes" | "No" | "";
  supplier?: string;
  instance?: string;
  instanceId?: string;
  version?: string;
  sourceIssue?: string;
  sales: (number | null)[];
  movement: boolean | null;
  current: number | null;
};
export type Settings = {
  multiplier: number;
  multiple: number;
  newThreshold: number;
  percent: number;
  difference: number;
  decline: number;
  includeNew?: boolean;
  resetDiscontinued?: boolean;
};
export const defaults: Settings = {
  multiplier: 2,
  multiple: 3,
  newThreshold: 12,
  percent: 25,
  difference: 6,
  decline: 50,
  includeNew: false,
  resetDiscontinued: true,
};
export type Result = InputRow & {
  effective: (number | null)[];
  unrounded: number | null;
  generated: number | null;
  final: number | null;
  issues: string[];
  reviewReasons: string[];
};
export const rowKey = (r: InputRow) => JSON.stringify([r.sku, r.warehouseId]);
type Warehouse = Pick<InputRow, "warehouseId" | "warehouse" | "type">;
export function onlineAllocationFor(warehouses: Warehouse[], entered: Record<string, number>) {
  const online = [...new Map(warehouses.filter((w) => w.type === "Online").map((w) => [w.warehouseId, w])).values()];
  const percentages = Object.fromEntries(online.map((w) => [
    w.warehouseId, entered[w.warehouseId] ?? (online.length === 1 ? 100 : 0),
  ]));
  const total = Object.values(percentages).reduce((sum, p) => sum + p, 0);
  const valid = Object.values(percentages).every((p) => Number.isFinite(p) && p >= 0 && p <= 100) &&
    (!online.length || Math.abs(total - 100) < 1e-8);
  const cosmetics = online.find((w) => w.warehouse.trim().toLowerCase() === "main warehouse - cosmo");
  return { percentages, total, valid, cosmeticsId: cosmetics?.warehouseId };
}
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (!map.has(id)) map.set(id, []);
    map.get(id)!.push(row);
  }
  return map;
}
function months(rows: Result[], original = false) {
  return [0, 1, 2].map((i) =>
    rows.reduce((n, r) => n + ((original ? r.sales : r.effective)[i] ?? 0), 0),
  );
}
export function calculate(
  inputs: InputRow[],
  settings: Settings,
  overrides: Record<string, number> = {},
  transfers: Record<string, string> = {},
  allocation = onlineAllocationFor(inputs, {}),
): Result[] {
  if (
    [
      settings.multiplier,
      settings.multiple,
      settings.newThreshold,
      settings.percent,
      settings.difference,
      settings.decline,
    ].some((n) => !Number.isFinite(n) || n < 0) ||
    !Number.isInteger(settings.multiple) ||
    settings.multiple < 1 ||
    settings.multiplier <= 0
  )
    throw Error(
      "Enter a positive multiplier and a whole rounding multiple of at least 1.",
    );
  const rows: Result[] = inputs
    .filter((r) => r.type !== "Excluded")
    .map((r) => ({
      ...r,
      effective: [...r.sales],
      unrounded: null,
      generated: null,
      final: null,
      issues: [],
      reviewReasons: [],
    }));
  const skus = groupBy(rows, (r) => r.sku);
  // Each SKU pools online warehouses across the ERP instances that carry it.
  const onlineWarehouses = new Map<string | undefined, Set<string>>();
  for (const r of rows) {
    if (r.type !== "Online") continue;
    const ids = onlineWarehouses.get(r.instanceId) ?? new Set<string>();
    ids.add(r.warehouseId);
    onlineWarehouses.set(r.instanceId, ids);
  }
  const roundUp = (n: number) => Math.ceil(n / settings.multiple) * settings.multiple;
  function warn(list: Result[], issue: string, explanation: string) {
    for (const r of list) {
      if (r.issues.includes(issue)) continue;
      r.issues.push(issue);
      r.reviewReasons.push(explanation);
    }
  }
  for (const [from, to] of Object.entries(transfers)) {
    const source = skus.get(from),
      target = skus.get(to);
    if (
      !source ||
      !target ||
      from === to ||
      transfers[to] ||
      !source[0].base ||
      source[0].base !== target[0].base
    )
      throw Error(
        "Select a different active replacement under the same verified base SKU. Chained replacements are unsupported.",
      );
    if (
      source.length !== target.length ||
      target.some((r) => !["Top", "Low"].includes(r.priority))
    )
      throw Error(
        "Replacement requires the same warehouse scope and a Top or Low continuing SKU.",
      );
    for (const r of source) {
      const dest = target.find((t) => t.warehouseId === r.warehouseId);
      if (!dest || [...dest.effective, ...r.sales].some((v) => v === null))
        throw Error("Both variants need complete matching warehouse history.");
      dest.effective = dest.effective.map((v, i) => v! + r.sales[i]!);
      r.effective = [0, 0, 0];
      r.priority = "Discontinue";
    }
  }
  function excessive(list: Result[], peak: number, label: string, scope: string) {
    const reference = peak * settings.multiplier;
    const total = list.reduce((n, r) => n + (r.final ?? 0), 0),
      delta = total - reference;
    if (
      reference === 0
        ? total > 0
        : delta >= settings.difference &&
          (delta / reference) * 100 > settings.percent
    )
      warn(list, label, `${scope}: proposed ROP totals ${total} across warehouses. Peak combined monthly sales of ${peak} × ${settings.multiplier} gives ${reference}. ` +
        (reference === 0
          ? "Any positive proposal with a zero sales reference requires review."
          : `The excess is ${delta} units (${Number((100 * delta / reference).toFixed(2))}%). Review thresholds are at least ${settings.difference} units and more than ${settings.percent}%.`));
  }
  function allocateOnline(members: Result[], sites: Set<string | undefined>) {
    if (!members.length) return;
    if (members.some((r) => r.sourceIssue)) {
      warn(members, "Incomplete online group mapping", "Online allocation is blocked by " + members.filter(r => r.sourceIssue).map(r => `${r.warehouse} (${r.sourceIssue})`).join(", ") + ".");
      return;
    }
    let expected = 0;
    for (const site of sites) expected += onlineWarehouses.get(site)?.size ?? 0;
    if (members.length !== expected) {
      warn(members, "Missing warehouse rows for online group", `Online allocation requires ${expected} warehouse rows for this SKU. Only ${members.length} are present.`);
      return;
    }
    if (members.some((r) => r.priority !== members[0].priority)) {
      warn(members, "Resolve conflicting group priorities", "Online warehouses have different priorities for this SKU: " + members.map(r => `${r.warehouse} (${r.priority || "unset"})`).join(", ") + ".");
      return;
    }
    if (
      !["Top", "Low"].includes(members[0].priority) &&
      !(members[0].priority === "Newly Added" && settings.includeNew)
    )
      return;
    if (members.some((r) => r.effective.some((v) => v === null))) {
      warn(members, "Incomplete online group history", "Monthly sales are missing for " + members.filter(r => r.effective.includes(null)).map(r => r.warehouse).join(", ") + ". The online pool needs all three months.");
      return;
    }
    const pool = Math.max(0, ...months(members)) * settings.multiplier;
    if (!allocation.valid) {
      warn(members, "Incomplete online allocation percentages", `Online warehouse percentages total ${allocation.total}%. Each share must be between 0% and 100%, and the shares must total 100%.`);
      return;
    }
    const cosmetics = members.find((r) => r.warehouseId === allocation.cosmeticsId);
    const reserve = cosmetics && pool > 0 && pool < 30 ? 3 : 0;
    const remainder = Math.max(0, pool - reserve);
    const weights = members.map((r) => allocation.percentages[r.warehouseId] ?? 0);
    const total = weights.reduce((a, b) => a + b, 0);
    if (remainder > 0 && !total) {
      warn(members, "No positive allocation percentage for this item's online warehouses", `There are ${remainder} units left to allocate, but the online warehouses carrying this SKU have a combined share of 0%.`);
      return;
    }
    for (const [i, row] of members.entries()) {
      row.unrounded = (row === cosmetics ? reserve : 0) +
        (total ? (remainder * weights[i]) / total : 0);
      row.generated = roundUp(row.unrounded);
    }
  }
  for (const list of skus.values()) {
    const sites = new Set(list.map((r) => r.instanceId));
    for (const r of list) {
      if (r.sourceIssue) {
        warn([r], r.sourceIssue, `${r.warehouse}: ${r.sourceIssue}. Check the warehouse and item settings in ${r.instance || "ERP"}.`);
        continue;
      }
      if (!r.priority) {
        warn([r], "Confirm priority", `No ROP priority is set for ${r.sku} at ${r.warehouse}. Select a priority to calculate its ROP.`);
        continue;
      }
      if (r.priority === "Discontinue") {
        r.generated =
          settings.resetDiscontinued !== false &&
          r.current !== null &&
          r.current > 0
            ? 0
            : null;
        r.unrounded = r.generated;
        continue;
      }
      if (r.sales.includes(null)) warn([r], "Missing monthly sales", `Monthly sales at ${r.warehouse}, oldest first: ${r.sales.map(v => v ?? "missing").join(", ")}. All three months are required.`);
      if (r.type === "Shop" && r.priority === "Newly Added") {
        if (r.movement || r.sales.some((v) => v !== null && v > 0))
          warn([r], "Shop sales conflict", `This item is Newly Added, but ${r.warehouse} already recorded sales. Monthly net units: ${r.sales.map(v => v ?? "missing").join(", ")}.`);
        else if (r.movement === null) warn([r], "Confirm shop sales movement", `Sales movement for this Newly Added item at ${r.warehouse} is unknown. Confirm whether the shop has sold it.`);
      }
      if (r.priority === "Newly Added") {
        if (r.sales.some((v) => v !== null && v >= settings.newThreshold))
          warn([r], "Newly Added sales threshold", `Monthly sales reached ${Math.max(...r.sales.map(v => v ?? -Infinity))} units at ${r.warehouse}. Newly Added items require review at ${settings.newThreshold} units or more in a month.`);
        if (r.type === "Shop" && (r.current ?? 0) > 0)
          warn([r], "Review existing shop ROP", `This Newly Added item already has an ERP ROP of ${r.current} at ${r.warehouse}.`);
        if (!settings.includeNew) continue;
      }
      if (r.type === "Shop" && r.effective.every((v) => v !== null)) {
        r.unrounded = Math.max(0, ...r.effective) * settings.multiplier;
        r.generated = roundUp(r.unrounded);
      }
    }
    const online = list.filter((row) => row.type === "Online");
    allocateOnline(online, sites);
    for (const r of list) {
      r.final =
        r.generated === null ? null : (overrides[rowKey(r)] ?? r.generated);
      if (r.final !== null && (!Number.isSafeInteger(r.final) || r.final < 0))
        throw Error("Manual ROP must be a non-negative whole number.");
      if (r.final && r.priority === "Discontinue")
        warn([r], "Positive override conflicts with proposed eligibility", `The proposed ROP is ${r.final}, but ${r.sku} is marked Discontinue. Check the override or priority.`);
      if (r.final !== null && r.final % settings.multiple)
        warn([r], "Manual ROP outside rounding multiple", `The manual ROP of ${r.final} is outside the configured multiple of ${settings.multiple}.`);
    }
    const proposedOnline = online.reduce((n, r) => n + (r.final ?? 0), 0);
    const generatedOnline = online.reduce((n, r) => n + (r.generated ?? 0), 0);
    if (proposedOnline !== generatedOnline)
      warn(online, "Manual allocation differs from group ROP", `The online warehouses now total ${proposedOnline} proposed units after manual edits. Their generated ROPs total ${generatedOnline}.`);
    if (list.every((r) => r.effective.every((v) => v !== null)))
      excessive(
        list,
        Math.max(0, ...months(list)),
        "Excessive item ROP",
        "SKU " + list[0].sku,
      );
  }
  for (const list of groupBy(
    rows.filter((r) => r.base),
    (r) => r.base,
  ).values()) {
    const variants = groupBy(list, (r) => r.sku);
    if (variants.size < 2 || list.some((r) => r.sales.some((v) => v === null)))
      continue;
    excessive(
      list,
      Math.max(0, ...months(list, true)),
      "Excessive base SKU ROP",
      `Base SKU ${list[0].base} (${variants.size} variants)`,
    );
    for (const [sku, variant] of variants) {
      if (transfers[sku]) continue;
      const [first, , last] = months(variant, true);
      if (first <= 0 || ((first - last) / first) * 100 < settings.decline)
        continue;
      for (const [other, siblings] of variants) {
        const [start, , end] = months(siblings, true);
        if (other !== sku && end > start && end > last)
          warn(variant, "Possible replacement: " + other, `From the first to the last month, ${sku} fell from ${first} to ${last} units, meeting the ${settings.decline}% decline threshold. Related SKU ${other} rose from ${start} to ${end}. Check whether it replaced ${sku}.`);
      }
    }
  }
  const order = ["Top", "Low", "Newly Added", "Discontinue", ""];
  return rows.sort(
    (a, b) =>
      order.indexOf(a.priority) - order.indexOf(b.priority) ||
      a.sku.localeCompare(b.sku),
  );
}
