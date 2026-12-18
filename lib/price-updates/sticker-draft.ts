import { z, cuidSchema } from "@/lib/validation";
import { isManufactureDateAllowed, MANUFACTURE_DATE_TOO_OLD_MESSAGE, parseDDMMYYYY } from "@/lib/sticker-dates";

export const priceUpdateBatchDateSchema = z.string().trim().max(10).refine(value => Boolean(parseDDMMYYYY(value)), "Enter a valid batch date (DD/MM/YYYY).");
export const priceUpdateBatchRowSchema = z.object({
    locationId: cuidSchema,
    itemCode: z.string().trim().min(1).max(120),
    itemName: z.string().trim().min(1).max(500),
    unitPrice: z.string().trim().regex(/^\d+(\.\d{1,2})?$/).refine(value => Number(value) <= 999999999, "Sticker price is too large"),
    quantity: z.number().int().positive().max(100000),
    manufactureDate: z.string().trim().max(10).optional().default(""),
    expireDate: z.string().trim().max(10).optional().default(""),
}).superRefine((row, ctx) => {
    const manufacture = row.manufactureDate ? parseDDMMYYYY(row.manufactureDate) : null;
    const expiry = row.expireDate ? parseDDMMYYYY(row.expireDate) : null;
    if (row.manufactureDate && !manufacture) ctx.addIssue({ code: "custom", path: ["manufactureDate"], message: "Enter a valid manufacture date." });
    if (row.manufactureDate && !isManufactureDateAllowed(row.manufactureDate)) ctx.addIssue({ code: "custom", path: ["manufactureDate"], message: MANUFACTURE_DATE_TOO_OLD_MESSAGE });
    if (row.expireDate && !expiry) ctx.addIssue({ code: "custom", path: ["expireDate"], message: "Enter a valid expiry date." });
    if (manufacture && expiry && expiry < manufacture) ctx.addIssue({ code: "custom", path: ["expireDate"], message: "Expiry date must not be before manufacture date." });
});
export type PriceUpdateBatchRow = z.infer<typeof priceUpdateBatchRowSchema>;

/** Only labels for the originating task count toward that outlet's dispatch. */
export function linkedStickerQuantity(rows: PriceUpdateBatchRow[], task: { sku: string; locationId: string; rate: number; remainingQuantity: number }) {
    const linked = rows.filter(row => row.locationId === task.locationId && row.itemCode.toUpperCase() === task.sku.toUpperCase());
    if (!linked.length) throw new Error(`Keep at least one row for ${task.sku} at the request's outlet to link this batch.`);
    if (linked.some(row => Number(row.unitPrice) !== task.rate)) throw new Error(`The linked ${task.sku} rows must use the approved price ${task.rate}. Revise the Price Update request to change that price.`);
    const quantity = linked.reduce((total, row) => total + row.quantity, 0);
    if (quantity <= 0 || quantity > task.remainingQuantity) throw new Error(`Linked sticker quantity must be between 1 and ${task.remainingQuantity}. Adjust the required quantity in Price Updates if more stickers are needed.`);
    return quantity;
}
