import { notFound } from "next/navigation";
import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { priceUpdateAccess } from "@/lib/price-updates/access";
import { loadPriceUpdatePageData } from "@/lib/price-updates/workflow";
import type { PriceUpdatePageData } from "@/lib/price-updates/types";
import { PriceUpdatesClient } from "./price-updates-client";
export default async function PriceUpdatesPage() {
    let initialData: PriceUpdatePageData;
    try {
        const access = await priceUpdateAccess();
        initialData = JSON.parse(JSON.stringify(await loadPriceUpdatePageData(access))) as PriceUpdatePageData;
    }
    catch (e) {
        if (e instanceof Error && e.message === "NOT_FOUND")
            notFound();
        if (e instanceof Error && e.message === "FORBIDDEN")
            return <PermissionDeniedCard />;
        throw e;
    }
    return <PriceUpdatesClient initialData={initialData}/>;
}
