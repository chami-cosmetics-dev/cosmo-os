import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { cuidSchema } from "@/lib/validation";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { priceUpdateError } from "@/lib/price-updates/http";
import { actOnPriceUpdate } from "@/lib/price-updates/workflow";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const access = await priceUpdateAccess();
        if (!access.permissions.stores) throw new Error("FORBIDDEN");
        const batchId = cuidSchema.parse((await params).id);
        const dispatch = await prisma.priceUpdateDispatch.findFirst({
            where: { batchId, task: { item: { request: { companyId: access.companyId } } } },
            select: { id: true, task: { select: { item: { select: { requestId: true } } } } },
        });
        if (!dispatch) throw new Error("NOT_FOUND");
        await actOnPriceUpdate(access, dispatch.task.item.requestId, { action: "printed", dispatchId: dispatch.id, note: "" });
        return NextResponse.json({ ok: true });
    } catch (error) {
        return priceUpdateError(error, false);
    }
}
