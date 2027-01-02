import "server-only";
import { prisma } from "@/lib/prisma";
import { resolveTransferSlots, listTransferWarehouses } from "@/lib/material-transfer/erp";
import { warehouseMatchesOutlet, outletErp2CompanyCodes, warehouseHasErp2CompanyCode } from "@/lib/material-transfer/receive";
import { isShopWarehouseName } from "@/lib/item-trends/shop-warehouse-name";
import { fetchBinActualQty, type OsfErpCredentials } from "@/lib/osf/erp-stock";
import { outletPriceList, type PriceUpdateDraft } from "./shared";
type Slot = "erp1" | "erp2";
export type StockWarehouse = {
    slot: Slot;
    warehouse: string;
    companyLocationId: string;
};
function stockQuantity(bins: Map<string, number>, warehouse: string, sku: string) {
    const prefix = `${warehouse}::`;
    const matches = [...bins].filter(([key]) => key.startsWith(prefix) && key.slice(prefix.length).trim().toUpperCase() === sku.trim().toUpperCase());
    if (matches.length > 1)
        throw new Error(`Ambiguous SKU stock in ${warehouse}`);
    const quantity = matches[0]?.[1] ?? 0;
    if (!Number.isFinite(quantity) || quantity < 0)
        throw new Error(`Invalid or negative stock in ${warehouse}; resolve the ERP stock discrepancy first`);
    return quantity;
}
function options(cfg: OsfErpCredentials) {
    return { headers: { Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}` }, cache: "no-store" as const, signal: AbortSignal.timeout(20000) };
}
export async function readItemPrices(cfg: OsfErpCredentials, sku: string, priceList: string) {
    const q = new URLSearchParams({ filters: JSON.stringify([["item_code", "=", sku], ["price_list", "=", priceList]]), fields: JSON.stringify(["name", "price_list_rate", "currency", "uom"]), limit_page_length: "100" });
    const response = await fetch(`${cfg.baseUrl}/api/resource/Item%20Price?${q}`, options(cfg));
    if (!response.ok)
        throw new Error(`Unable to read ${sku} / ${priceList} (${response.status})`);
    const data = (await response.json()).data as Array<{
        name: string;
        price_list_rate: number;
        currency: string;
        uom?: string;
    }>;
    if (!Array.isArray(data))
        throw new Error("Invalid ERP price response");
    if (data.length > 1)
        throw new Error(`Multiple Item Prices exist for ${sku} / ${priceList}; resolve these in ERP first`);
    if (data[0] && data[0].currency !== "LKR")
        throw new Error(`Unexpected currency for ${sku} / ${priceList}`);
    return data[0] ?? null;
}
export async function readPriceUpdateItem(cfg: OsfErpCredentials, sku: string) {
    const response = await fetch(`${cfg.baseUrl}/api/resource/Item/${encodeURIComponent(sku)}`, options(cfg));
    if (!response.ok)
        throw new Error(`Unable to find item ${sku} (${response.status})`);
    const data = (await response.json()).data as {
        item_code?: string;
        item_name?: string;
        disabled?: number;
        stock_uom?: string;
    };
    // A disabled Item can still have its selling prices maintained. This flow
    // reads Item metadata only; it never changes disabled or stock settings.
    if (!data || !data.stock_uom)
        throw new Error(`${sku} is unavailable or has no unit of measure in ERP`);
    return data;
}
export async function readTaskStock(companyId: string, sku: string, warehouses: StockWarehouse[]) {
    if (!warehouses.length)
        throw new Error("No stock warehouses are mapped");
    const slots = await resolveTransferSlots(companyId);
    let total = 0;
    for (const slot of ["erp1", "erp2"] as const) {
        const names = [...new Set(warehouses.filter(w => w.slot === slot).map(w => w.warehouse))];
        if (!names.length)
            continue;
        const instance = slots[slot];
        if (!instance)
            throw new Error(`${slot} is not configured`);
        const canonical = (await readPriceUpdateItem(instance.cfg, sku)).item_code || sku;
        const bins = await fetchBinActualQty({ cfg: instance.cfg, warehouses: names, itemCodes: [canonical] });
        for (const name of names)
            total += stockQuantity(bins, name, sku);
    }
    return total;
}
export async function previewPriceUpdate(companyId: string, draft: PriceUpdateDraft) {
    const [slots, outlets, locations] = await Promise.all([
        resolveTransferSlots(companyId), prisma.outlet.findMany({ where: { companyId, id: { in: draft.outletIds } } }),
        prisma.companyLocation.findMany({ where: { companyId }, select: { id: true, erpnextCompany: true, erpnextInstanceId: true } }),
    ]);
    if (outlets.length !== new Set(draft.outletIds).size)
        throw new Error("Outlet is outside your company");
    const sources = await Promise.all((["erp1", "erp2"] as const).map(async (slot) => {
        const instance = slots[slot];
        if (!instance)
            return { slot, instance, rows: [], bins: new Map<string, number>(), error: null };
        try {
            const rows = (await listTransferWarehouses(instance.cfg)).filter(w => isShopWarehouseName(w.name));
            const bins = await fetchBinActualQty({ cfg: instance.cfg, warehouses: rows.map(w => w.name), itemCodes: draft.items.map(i => i.sku) });
            return { slot, instance, rows, bins, error: null };
        }
        catch {
            return { slot, instance, rows: [], bins: new Map<string, number>(), error: `Unable to read ${slot} shop warehouses or stock` };
        }
    }));
    const mappedOutlets = outlets.map(outlet => {
        let error: string | null = sources.find(s => s.error)?.error ?? null;
        const warehouses: StockWarehouse[] = [];
        for (const source of sources) {
            if (!source.instance)
                continue;
            const codes = outletErp2CompanyCodes(outlet.name);
            const matches = source.rows.filter(w => source.slot === "erp1" ? warehouseMatchesOutlet(w.name, outlet.name) : codes.some(code => warehouseHasErp2CompanyCode(w.name, code)));
            for (const w of matches) {
                const loc = locations.filter(l => l.erpnextInstanceId === source.instance!.id && l.erpnextCompany === w.company);
                if (loc.length !== 1) {
                    error = `Ambiguous or missing company location for ${w.company}`;
                    continue;
                }
                warehouses.push({ slot: source.slot, warehouse: w.name, companyLocationId: loc[0].id });
            }
        }
        if (!warehouses.length)
            error ||= `No shop warehouse mapped for ${outlet.name}`;
        return { outlet, warehouses, error };
    });
    for (const mapped of mappedOutlets) {
        if (mapped.warehouses.some(w => mappedOutlets.some(other => other !== mapped && other.warehouses.some(x => x.slot === w.slot && x.warehouse === w.warehouse))))
            mapped.error = `A warehouse maps to more than one selected outlet; correct outlet mappings for ${mapped.outlet.name}`;
    }
    const results = [];
    for (const item of draft.items) {
        const identities = new Map<Slot, Awaited<ReturnType<typeof readPriceUpdateItem>> | string>();
        await Promise.all([...new Set(item.prices.map(p => p.slot))].map(async (slot) => {
            try {
                if (!slots[slot])
                    throw new Error(`${slot} is not configured`);
                identities.set(slot, await readPriceUpdateItem(slots[slot]!.cfg, item.sku));
            }
            catch (e) {
                identities.set(slot, e instanceof Error ? e.message : "Item lookup failed");
            }
        }));
        // The catalog or a typed SKU can differ in casing from the ERP identifier.
        // Re-query canonical names when necessary even on case-sensitive ERP sites.
        for (const source of sources) {
            const identity = identities.get(source.slot);
            if (source.instance && identity && typeof identity !== "string" && identity.item_code && identity.item_code !== item.sku) {
                try {
                    const canonicalBins = await fetchBinActualQty({ cfg: source.instance.cfg, warehouses: source.rows.map(w => w.name), itemCodes: [identity.item_code] });
                    for (const [key, quantity] of canonicalBins)
                        source.bins.set(key, quantity);
                }
                catch {
                    source.error = `Unable to read canonical stock for ${item.sku}`;
                }
            }
        }
        const prices = await Promise.all(item.prices.map(async (p) => {
            try {
                const identity = identities.get(p.slot);
                if (typeof identity === "string")
                    throw new Error(`${p.slot}: ${identity}`);
                const old = await readItemPrices(slots[p.slot]!.cfg, item.sku, p.priceList);
                if (old?.uom && old.uom !== identity?.stock_uom)
                    throw new Error(`${item.sku} / ${p.priceList} price unit differs from the stock unit; resolve it in ERP first`);
                return { ...p, oldRate: old?.price_list_rate ?? null, error: null };
            }
            catch (e) {
                return { ...p, oldRate: null, error: e instanceof Error ? e.message : "Price lookup failed" };
            }
        }));
        const tasks = mappedOutlets.map(({ outlet, warehouses, error: mappingError }) => {
            const priceList = outletPriceList(outlet.name);
            let error = mappingError || sources.find(s => s.error)?.error || null;
            if (!prices.some(p => p.priceList === priceList))
                error ||= `Add ${priceList} for ${outlet.name}`;
            let qty = 0;
            for (const w of warehouses) {
                if (item.prices.some(p => p.slot === w.slot) && !prices.some(p => p.slot === w.slot && p.priceList === priceList))
                    error ||= `Add ${w.slot} ${priceList} for ${outlet.name}`;
                try {
                    qty += stockQuantity(sources.find(s => s.slot === w.slot)!.bins, w.warehouse, item.sku);
                }
                catch (e) {
                    error = e instanceof Error ? e.message : "Stock unavailable";
                }
            }
            if (new Set(prices.filter(p => p.priceList === priceList).map(p => p.rate)).size > 1)
                error = `${priceList} must have the same outlet sticker price across ERPs`;
            const uoms = [...identities.values()].filter(v => typeof v !== "string").map(v => typeof v === "string" ? "" : v.stock_uom).filter(Boolean);
            if (new Set(uoms).size > 1)
                error = `${item.sku} has different stock units across ERPs; resolve this before creating sticker quantities`;
            return { outletId: outlet.id, outletName: outlet.name, priceList, stock: error ? null : qty, error, warehouses, companyLocationId: warehouses[0]?.companyLocationId ?? "" };
        });
        results.push({ ...item, prices, tasks });
    }
    return results;
}
