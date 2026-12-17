import { NextResponse } from "next/server";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { loadPriceUpdatePageData, savePriceUpdate } from "@/lib/price-updates/workflow";
import { draftSchema } from "@/lib/price-updates/shared";
import { priceUpdateError } from "@/lib/price-updates/http";
export async function GET() {
    try {
        const a = await priceUpdateAccess();
        return NextResponse.json(await loadPriceUpdatePageData(a));
    }
    catch (e) {
        return priceUpdateError(e);
    }
}
export async function POST(request: Request) {
    try {
        const a = await priceUpdateAccess();
        const result = await savePriceUpdate(a, draftSchema.parse(await request.json()));
        return NextResponse.json({ id: result.id });
    }
    catch (e) {
        return priceUpdateError(e);
    }
}
