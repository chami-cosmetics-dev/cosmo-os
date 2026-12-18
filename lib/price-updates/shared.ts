import { z, cuidSchema } from "@/lib/validation";
import { priceUpdateBatchDateSchema, priceUpdateBatchRowSchema } from "./sticker-draft";
export const PRICE_UPDATE_PERMISSIONS = ["price_updates.read", "price_updates.manage", "price_updates.create", "price_updates.purchasing", "price_updates.stores", "price_updates.complete"] as const;
export const PRICE_LISTS = ["Standard Selling", "OGF Price List", "GCC PRICE LIST"] as const;
export const draftSchema = z.object({
    title: z.string().trim().min(1).max(120), reason: z.string().trim().min(1).max(2000),
    outletIds: z.array(cuidSchema).min(1).max(200),
    items: z.array(z.object({
        sku: z.string().trim().min(1).max(120), itemName: z.string().trim().min(1).max(500),
        prices: z.array(z.object({ slot: z.enum(["erp1", "erp2"]), priceList: z.enum(PRICE_LISTS), rate: z.coerce.number().positive().max(999999999).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 0.0001, "Use at most two decimal places") })).min(1).max(6),
    })).min(1).max(50),
}).superRefine((v, ctx) => {
    if (new Set(v.items.map(i => i.sku.toUpperCase())).size !== v.items.length)
        ctx.addIssue({ code: "custom", message: "Each SKU may appear only once" });
    for (const item of v.items)
        if (new Set(item.prices.map(p => `${p.slot}:${p.priceList}`)).size !== item.prices.length)
            ctx.addIssue({ code: "custom", message: `Duplicate ERP price list for ${item.sku}` });
});
export const actionSchema = z.object({
    action: z.enum(["submit", "prices", "email", "refresh_stock", "prepare", "batch", "printed", "sent", "complete", "no_stock", "cancel", "revise"]),
    priceId: cuidSchema.optional(), taskId: cuidSchema.optional(), dispatchId: cuidSchema.optional(),
    dispatchIds: z.array(cuidSchema).min(1).max(500).optional(),
    quantity: z.number().int().min(0).max(100000).optional(),
    note: z.string().trim().max(2000).default(""),
    batchName: z.string().trim().min(1).max(150).optional(),
    remark: z.string().trim().max(2000).optional(),
    printCosmeticsLogo: z.boolean().optional(),
    printSignatureMark: z.boolean().optional(),
    allocatedQuantity: z.number().int().min(0).optional(),
    supplierId: cuidSchema.optional(),
    batchDate: priceUpdateBatchDateSchema.optional(),
    items: z.array(priceUpdateBatchRowSchema).min(1).max(500).optional(),
});
export type PriceUpdateDraft = z.infer<typeof draftSchema>;
type DraftPrices = PriceUpdateDraft["items"][number]["prices"];
export type PriceUpdateErpSlot = "erp1" | "erp2";
export const PRICE_LIST_LABELS = { "Standard Selling": "Standard Selling", "OGF Price List": "OGF Selling", "GCC PRICE LIST": "GCC Selling" } as const;
/** One form value creates an independent operation for each ERP. */
export function setSharedPrice(prices: DraftPrices, priceList: typeof PRICE_LISTS[number], rate: number | null, slots: PriceUpdateErpSlot[] = ["erp1", "erp2"]): DraftPrices {
    return [...prices.filter(price => price.priceList !== priceList), ...(rate === null ? [] : [...new Set(slots)].map(slot => ({ slot, priceList, rate })))];
}
export function sharedDraftPrices(prices: DraftPrices, slots: PriceUpdateErpSlot[] = [...new Set(prices.map(price => price.slot))]): DraftPrices {
    return PRICE_LISTS.reduce<DraftPrices>((result, priceList) => {
        const existing = prices.filter(price => price.priceList === priceList);
        if (!existing.length) return result;
        // Older drafts could select just one ERP or specify different prices.
        // Conflicting prices need a new common value instead of choosing one silently.
        const rates = [...new Set(existing.map(price => price.rate))];
        return setSharedPrice(result, priceList, rates.length === 1 ? rates[0] : 0, slots);
    }, []);
}
export type PriceUpdateAction = z.infer<typeof actionSchema>;
export function outletPriceList(name: string): typeof PRICE_LISTS[number] {
    if (/one\s*galle\s*face|\bogf\b/i.test(name))
        return "OGF Price List";
    if (/\bgalle\b|\bgcc\b/i.test(name))
        return "GCC PRICE LIST";
    return "Standard Selling";
}
export function allPricesVerified(items: Array<{
    prices: Array<{
        status: string;
    }>;
}>) {
    return items.length > 0 && items.every(i => i.prices.length > 0 && i.prices.every(p => p.status === "UPDATED"));
}
export function taskComplete(status: string) { return status === "COMPLETED" || status === "NO_STOCK"; }

/** Role-based override; team permissions alone do not grant admin outlet access. */
export function isPriceUpdateAdmin(context: { roleNames?: readonly string[] } | null | undefined): boolean {
    return context?.roleNames?.some(role => role === "admin" || role === "super_admin") ?? false;
}
