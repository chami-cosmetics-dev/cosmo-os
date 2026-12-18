import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { priceUpdateError } from "@/lib/price-updates/http";
export async function GET(request: Request) {
    try {
        const a = await priceUpdateAccess();
        if (!a.permissions.manage && !a.permissions.create)
            throw new Error("FORBIDDEN");
        const q = new URL(request.url).searchParams.get("q")?.trim().slice(0, 120) ?? "";
        if (!q)
            return NextResponse.json({ item: null, items: [] });
        // Price maintenance also applies to inactive catalogue items.
        const baseWhere = { companyId: a.companyId, sku: { not: null } };
        const select = { sku: true, productTitle: true } as const;
        const barcode = await prisma.productItem.findFirst({ where: { ...baseWhere, barcode: q }, select });
        const exact = barcode?.sku ? barcode : await prisma.productItem.findFirst({
            where: { ...baseWhere, sku: { equals: q, mode: "insensitive" } }, select,
        });
        if (exact?.sku)
            return NextResponse.json({ item: exact, items: [] });
        const items = await prisma.productItem.findMany({
            where: { ...baseWhere, OR: [{ sku: { contains: q, mode: "insensitive" } }, { productTitle: { contains: q, mode: "insensitive" } }, { barcode: { contains: q, mode: "insensitive" } }] },
            select, distinct: ["sku"], take: 30, orderBy: { sku: "asc" },
        });
        const matches = items.filter(item => item.sku);
        return NextResponse.json(matches.length === 1 ? { item: matches[0], items: [] } : { item: null, items: matches });
    }
    catch (e) {
        return priceUpdateError(e);
    }
}
