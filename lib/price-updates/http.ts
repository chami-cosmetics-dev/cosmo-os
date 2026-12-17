import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { priceUpdateValidation } from "./validation";
export function priceUpdateError(error: unknown, inlineFields = true) {
    if (error instanceof ZodError)
        return NextResponse.json(priceUpdateValidation(error, inlineFields), { status: 400 });
    const message = error instanceof Error ? error.message : "Price update failed";
    if (message === "NOT_AUTHENTICATED")
        return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    if (message === "ACCESS_UNAVAILABLE")
        return NextResponse.json({ error: "Unable to load your access permissions. Please retry." }, { status: 503 });
    if (message === "NOT_FOUND")
        return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (message === "FORBIDDEN")
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2002" && (error.meta?.modelName === "StickerBatch" || String(error.meta?.target ?? "").includes("batchName")))
            return NextResponse.json({ error: "That sticker batch name already exists. Choose a different batch name." }, { status: 409 });
        return NextResponse.json({ error: error.code === "P2002" ? "An active request already owns this SKU and price list. Complete, cancel or revise that request first." : "Unable to save the request. Refresh and try again." }, { status: 409 });
    }
    return NextResponse.json({ error: message.slice(0, 1000) }, { status: 409 });
}
