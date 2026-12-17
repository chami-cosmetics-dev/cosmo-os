import { NextResponse } from "next/server";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { previewPriceUpdate } from "@/lib/price-updates/erp";
import { draftSchema } from "@/lib/price-updates/shared";
import { priceUpdateError } from "@/lib/price-updates/http";
export const maxDuration = 300;
export async function POST(request: Request) {
    try {
        const a = await priceUpdateAccess();
        if (!a.permissions.manage && !a.permissions.create)
            throw new Error("FORBIDDEN");
        return NextResponse.json({ items: await previewPriceUpdate(a.companyId, draftSchema.parse(await request.json())) });
    }
    catch (e) {
        return priceUpdateError(e);
    }
}
