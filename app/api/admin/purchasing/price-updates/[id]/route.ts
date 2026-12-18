import { NextResponse } from "next/server";
import { cuidSchema } from "@/lib/validation";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { actOnPriceUpdate, savePriceUpdate } from "@/lib/price-updates/workflow";
import { actionSchema, draftSchema } from "@/lib/price-updates/shared";
import { priceUpdateError } from "@/lib/price-updates/http";
export const maxDuration = 300;
type Params = {
    params: Promise<{
        id: string;
    }>;
};
export async function POST(request: Request, { params }: Params) {
    try {
        const a = await priceUpdateAccess();
        const id = cuidSchema.parse((await params).id);
        return NextResponse.json({ ok: true, ...await actOnPriceUpdate(a, id, actionSchema.parse(await request.json())) });
    }
    catch (e) {
        return priceUpdateError(e, false);
    }
}
export async function PATCH(request: Request, { params }: Params) {
    try {
        const a = await priceUpdateAccess();
        const id = cuidSchema.parse((await params).id);
        await savePriceUpdate(a, draftSchema.parse(await request.json()), id);
        return NextResponse.json({ id });
    }
    catch (e) {
        return priceUpdateError(e);
    }
}
