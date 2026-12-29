import { z } from "zod";

const text = z.string().max(1000);
const quantity = z.number().int().min(0).max(2147483647);
const warehouseType = z.enum(["Shop", "Online", "Excluded"]);
const priority = z.enum(["Top", "Low", "Newly Added", "Discontinue", ""]);
const percentages = z.record(text, z.number().min(0).max(100));
export const newBatchSchema = z.object({
  requestId: z.uuid(), name: z.string().trim().min(1).max(200), end: z.string().length(7),
  choices: z.record(text, warehouseType), percentages,
});
export const reviewSchema = z.object({
  settings: z.object({
    multiplier: z.number().positive(), multiple: quantity.positive(), newThreshold: z.number().nonnegative(),
    percent: z.number().nonnegative(), difference: z.number().nonnegative(), decline: z.number().nonnegative(),
    includeNew: z.boolean(), resetDiscontinued: z.boolean(),
  }),
  wh: z.record(text, z.object({type: warehouseType})), onlinePercentages: percentages,
  rules: z.record(text,z.object({priority})), moves: z.record(text,text), manual: z.record(text,quantity),
  decisions: z.record(text,z.object({fingerprint: z.string(), remarks: z.string().trim().min(1).max(4000),
    excluded: z.boolean(), time: z.iso.datetime(), by: text.optional()})),
  manualReview: z.record(text,z.boolean()), brand: text, supplier: text, priority, skuScope: text,
});
