import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SALES_REPORT_DEFAULTS } from "./defaults";

export function validateSalesReportConfig(settings: Record<string, unknown>): string | null {
  const rows = settings.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) return "The template needs 1 to 200 merchant rows";
  const originalRows = new Map(SALES_REPORT_DEFAULTS.rows.map((row) => [row.row, row.outlet.toLowerCase()]));
  const positions = new Set<number>(), names = new Set<string>();
  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return "Invalid merchant row";
    const row = item as Record<string, unknown>;
    const position = Number(row.row), outlet = String(row.outlet ?? "").trim(), name = String(row.name ?? "").trim(), key = String(row.key ?? "").trim();
    if (!Number.isInteger(position) || position < 0 || !outlet || !name || !key) return "Each merchant needs an outlet, name, and sale name";
    if (position > 0 && originalRows.get(position) !== outlet.toLowerCase()) return "Existing template rows cannot be moved to another outlet";
    if (position > 0 && positions.has(position)) return "Duplicate template row";
    if (position > 0) positions.add(position);
    const identity = `${outlet.toLowerCase()}|${name.toLowerCase()}`;
    if (names.has(identity)) return "A merchant appears twice under the same outlet";
    names.add(identity);
    for (const field of ["showroomTarget", "onlineTarget", "vatTarget", "palmersTarget"]) {
      const value = row[field];
      if (value != null && value !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0)) return "Targets must be nonnegative numbers";
    }
  }
  const maps = settings.maps && typeof settings.maps === "object" && !Array.isArray(settings.maps) ? settings.maps as Record<string, unknown> : {};
  const workingDays = maps.workingDays ?? settings.workingDays ?? [];
  if (!Array.isArray(workingDays)) return "Invalid outlet working days";
  const dayKeys = new Set<string>();
  for (const item of workingDays) {
    if (!Array.isArray(item)) return "Invalid outlet working days row";
    const [outlet, total, completed] = item;
    if (!String(outlet ?? '').trim() || total === '' || completed === '' || total == null || completed == null || !Number.isFinite(Number(total)) || !Number.isFinite(Number(completed)) || Number(total) <= 0 || Number(total) > 31 || Number(completed) < 0 || Number(completed) > Number(total)) return "Enter an outlet, total working days (1–31), and completed days between zero and the total";
    const identity = String(outlet).trim().toLowerCase();
    if (dayKeys.has(identity)) return "Duplicate working days for an outlet";
    dayKeys.add(identity);
  }
  const warehouses = Array.isArray(maps.outletWarehouses) ? maps.outletWarehouses as unknown[][] : [];
  for (const item of rows as Array<Record<string, unknown>>) {
    const outlet = String(item.outlet).trim();
    if (Number(item.row) === 0 && outlet.toLowerCase() !== "online" && ![...originalRows.values()].includes(outlet.toLowerCase()) && !warehouses.some((pair) => String(pair?.[0] ?? "").toLowerCase() === outlet.toLowerCase() && String(pair?.[1] ?? "").trim())) return `Add a warehouse for ${outlet}`;
  }
  const allocations = settings.saleAllocations;
  if (allocations !== undefined) {
    if (!Array.isArray(allocations) || allocations.length > 100) return "Use up to 100 sale allocations";
    for (const item of allocations) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return "Invalid sale allocation";
      const allocation = item as Record<string, unknown>;
      if (allocation.scope !== undefined && !["normal", "vatPalmers", "all"].includes(String(allocation.scope))) return "Invalid allocation sales selection";
      const from = String(allocation.from ?? "").trim(), to = String(allocation.to ?? "").trim();
      const fromDate = String(allocation.fromDate ?? ""), toDate = String(allocation.toDate ?? "");
      const percent = Number(allocation.mode === "amount" ? allocation.amount : allocation.percent ?? 100);
      if (!from || !to || from.toLowerCase() === to.toLowerCase() || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate || !Number.isFinite(percent) || percent <= 0 || (allocation.mode !== "amount" && percent > 100)) return "Each sale allocation needs two different merchants, a valid date range, and a positive amount or percentage from 1 to 100";
    }
  }
  return null;
}

export async function loadSalesReportConfig(companyId: string): Promise<Record<string, unknown> | undefined> {
  const config = await prisma.salesReportConfig.findUnique({ where: { companyId }, select: { settings: true } });
  return config?.settings && typeof config.settings === "object" && !Array.isArray(config.settings)
    ? config.settings as Record<string, unknown>
    : undefined;
}

export async function saveSalesReportConfig(companyId: string, settings: Record<string, unknown>) {
  return prisma.salesReportConfig.upsert({
    where: { companyId },
    create: { companyId, settings: settings as Prisma.InputJsonValue },
    update: { settings: settings as Prisma.InputJsonValue },
  });
}
