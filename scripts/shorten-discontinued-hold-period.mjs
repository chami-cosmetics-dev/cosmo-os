/**
 * One-time: the Item Drafting hold changed from 1 month to 4 days after the final piece sold out.
 * Resets hold_until on lines currently on hold to stock-out date + 4 days (Sri Lanka dates) and
 * logs a HOLD_STARTED event on each ("System change"). Does not release anything itself: the
 * nightly stock check ends holds whose date has been reached.
 * Run: node scripts/shorten-discontinued-hold-period.mjs          (dry run, default)
 *      node scripts/shorten-discontinued-hold-period.mjs --apply  (writes)
 */
import { PrismaClient } from "@prisma/client";

const HOLD_DAYS = 4;
const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();

const colomboDate = (d) => new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const midnight = (ymd) => new Date(`${ymd}T00:00:00+05:30`);

const lines = await prisma.discontinuedItem.findMany({
  where: { onHold: true, isLatestCycle: true, closedReason: null },
  select: { id: true, sku: true, stockoutDate: true, holdUntil: true },
  orderBy: { stockoutDate: "asc" },
});

const today = colomboDate(new Date());
let changed = 0;
for (const line of lines) {
  if (!line.stockoutDate) {
    console.log(`skip ${line.sku}: no stock-out date`);
    continue;
  }
  const stockout = colomboDate(line.stockoutDate);
  const oldUntil = line.holdUntil ? colomboDate(line.holdUntil) : "-";
  const newUntil = addDays(stockout, HOLD_DAYS);
  if (oldUntil === newUntil) continue;
  console.log(`${line.sku}: stock-out ${stockout}, hold until ${oldUntil} -> ${newUntil}${newUntil <= today ? " (released by the next nightly run)" : ""}`);
  changed += 1;
  if (!apply) continue;
  await prisma.$transaction([
    prisma.discontinuedItem.update({ where: { id: line.id }, data: { holdUntil: midnight(newUntil) } }),
    prisma.discontinuedItemHoldEvent.create({
      data: {
        itemId: line.id,
        at: new Date(),
        event: "HOLD_STARTED",
        oldValue: `stock-out ${stockout}, hold until ${oldUntil}`,
        newValue: `stock-out ${stockout}, hold until ${newUntil}`,
        note: "System change: hold period shortened from 1 month to 4 days after the stock-out",
      },
    }),
  ]);
}
console.log(`${apply ? "Updated" : "Would update"} ${changed} of ${lines.length} lines on hold.`);
await prisma.$disconnect();
