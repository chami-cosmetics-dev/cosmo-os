import { z } from "zod";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "Invalid calendar date");
export const reportInput = z.object({
  account: z.string().regex(/^act_\d+$/), from: date, to: date,
  summaryFrom: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
}).strict().refine(v => v.from <= v.to, "From date must not be after To date")
  .refine(v => (Date.parse(v.to) - Date.parse(v.from)) / 86400000 <= 366, "Use a reporting range of at most 367 days")
  .refine(v => v.summaryFrom <= v.from.slice(0, 7), "Monthly Summary must start on or before the reporting period")
  .refine(v => (Number(v.to.slice(0, 4)) - Number(v.summaryFrom.slice(0, 4))) * 12 + Number(v.to.slice(5, 7)) - Number(v.summaryFrom.slice(5, 7)) < 37, "Monthly Summary must be within 37 months");
