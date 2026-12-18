import "server-only";
import { priceUpdateId } from "./identifier";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { upsertItemPrice } from "@/lib/item-creation/automation";
import { resolveTransferSlots } from "@/lib/material-transfer/erp";
import type { PriceUpdateAccess } from "./access";
import { isPriceUpdateAdmin, allPricesVerified, taskComplete, type PriceUpdateDraft, type PriceUpdateAction } from "./shared";
import { previewPriceUpdate, readItemPrices, readPriceUpdateItem, readTaskStock, type StockWarehouse } from "./erp";
import { sendPriceUpdateEmail } from "./mail";
import type { PriceUpdateBatchDraft } from "./types";
import { linkedStickerQuantity } from "./sticker-draft";
import { parseDDMMYYYY } from "@/lib/sticker-dates";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
const include = { items: { include: { prices: true, tasks: { include: { dispatches: true } } } }, activities: { orderBy: { createdAt: "asc" as const } } };
function batchNamePrefix(outletName: string, requestNumber: number) {
    const shop = outletName.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "Outlet";
    return `PU-${shop}-${priceUpdateId(requestNumber).slice(3)}`;
}
function nextBatchNumber(request: { items: { tasks: { dispatches: unknown[] }[] }[] }) {
    return request.items.reduce((total, item) => total + item.tasks.reduce((count, task) => count + task.dispatches.length, 0), 0) + 1;
}

type Tx = Prisma.TransactionClient;
async function audit(tx: Tx, a: PriceUpdateAccess, requestId: string, action: string, detail: string) {
    await tx.priceUpdateActivity.create({ data: { requestId, actorId: a.userId, actorName: a.actorName, action, detail } });
}
/** Prepare the existing sticker form without creating a batch or dispatch. */
export async function getPriceUpdateBatchDraft(a: PriceUpdateAccess, requestId: string, taskId: string): Promise<PriceUpdateBatchDraft> {
    if (isVaultOsDeployment()) throw new Error("NOT_FOUND");
    if (!a.permissions.complete) throw new Error("FORBIDDEN");
    const request = await prisma.priceUpdateRequest.findFirst({ where: { id: requestId, companyId: a.companyId }, include });
    if (!request || request.status !== "ACTIVE") throw new Error("This price update is no longer active");
    const item = request.items.find(i => i.tasks.some(t => t.id === taskId));
    const task = item?.tasks.find(t => t.id === taskId);
    if (!task || !item || taskComplete(task.status)) throw new Error("This outlet task is unavailable or already complete");
    if (!a.permissions.manage && !isPriceUpdateAdmin(a.context) && !a.assignedOutletIds.includes(task.outletId)) throw new Error("FORBIDDEN");
    if (!allPricesVerified(request.items)) throw new Error("Purchasing must verify all prices before preparing stickers");
    const allocatedQuantity = task.dispatches.reduce((sum, dispatch) => sum + dispatch.quantity, 0);
    const quantity = task.requiredQuantity - allocatedQuantity;
    if (quantity <= 0) throw new Error("No additional stickers required");
    const price = item.prices.find(p => p.priceList === task.priceList);
    if (!price) throw new Error("The outlet price is unavailable");
    const location = await prisma.companyLocation.findFirst({ where: { id: task.companyLocationId, companyId: a.companyId }, select: { name: true } });
    if (!location) throw new Error("The outlet location is no longer available");
    return {
        requestId, taskId, supplierId: "", supplierName: "", supplierCode: "",
        batchName: `${batchNamePrefix(task.outletName, request.requestNumber)}-${nextBatchNumber(request)}`,
        remark: `Price update ${request.title} / ${task.outletName}`, printCosmeticsLogo: true,
        companyLocationId: task.companyLocationId, locationName: location.name, outletName: task.outletName,
        sku: item.sku, itemName: item.itemName, unitPrice: Number(price.rate), quantity, allocatedQuantity,
    };
}
/** Called immediately before opening the existing sticker print flow. No writes. */
export async function verifyPriceUpdateBatchForPrint(companyId: string, batchId: string) {
    const dispatch = await prisma.priceUpdateDispatch.findFirst({
        where: { batchId, task: { item: { request: { companyId } } } },
        include: { task: { include: { item: { include: { prices: true, request: { include: { items: { include: { prices: true } } } } } } } } },
    });
    if (!dispatch || dispatch.task.item.request.status !== "ACTIVE")
        throw new Error("Only active price updates can print stickers");
    if (!allPricesVerified(dispatch.task.item.request.items))
        throw new Error("Purchasing must verify all prices before printing");
}
export async function loadPriceUpdates(a: PriceUpdateAccess) {
    const requests = await prisma.priceUpdateRequest.findMany({
        where: { companyId: a.companyId, ...(!a.fullAccess ? { status: { not: "DRAFT" }, items: { some: { tasks: { some: { outletId: { in: a.outlets.map(o => o.id) } } } } } } : {}) },
        include, orderBy: { createdAt: "desc" },
    });
    return requests.map(r => a.fullAccess ? r : { ...r, emailError: null, activities: [], items: r.items.map(i => ({ ...i, prices: i.prices.map(p => ({ ...p, error: null })), tasks: i.tasks.filter(t => a.outlets.some(o => o.id === t.outletId)) })).filter(i => i.tasks.length) });
}
export async function loadPriceUpdatePageData(a: PriceUpdateAccess) {
    const requests = await loadPriceUpdates(a);
    return { requests, suppliers: [], outlets: a.outlets.map(o => ({ id: o.id, name: o.name })), permissions: a.permissions, assignedOutletIds: a.assignedOutletIds, adminMerchantView: a.permissions.manage || isPriceUpdateAdmin(a.context) };
}
export async function savePriceUpdate(a: PriceUpdateAccess, input: PriceUpdateDraft, id?: string) {
    if (isVaultOsDeployment()) throw new Error("NOT_FOUND");
    if (!a.permissions.manage && !a.permissions.create)
        throw new Error("FORBIDDEN");
    // Validate tenant ownership without issuing ERP writes.
    const outlets = await prisma.outlet.count({ where: { companyId: a.companyId, id: { in: input.outletIds } } });
    if (outlets !== new Set(input.outletIds).size)
        throw new Error("Invalid outlet");
    return prisma.$transaction(async (tx) => {
        if (id) {
            const r = await tx.priceUpdateRequest.updateMany({ where: { id, companyId: a.companyId, status: "DRAFT", busyAt: null }, data: { title: input.title, reason: input.reason, outletIds: [...new Set(input.outletIds)] } });
            if (r.count !== 1)
                throw new Error("Only idle drafts can be edited");
            await tx.priceUpdateItem.deleteMany({ where: { requestId: id } });
        }
        const r = id ? await tx.priceUpdateRequest.findUniqueOrThrow({ where: { id } }) : await tx.priceUpdateRequest.create({ data: { companyId: a.companyId, title: input.title, reason: input.reason, outletIds: [...new Set(input.outletIds)], createdById: a.userId, createdByName: a.actorName } });
        for (const item of input.items)
            await tx.priceUpdateItem.create({ data: { requestId: r.id, sku: item.sku, itemName: item.itemName, prices: { create: item.prices.map(p => ({ ...p, rate: new Prisma.Decimal(p.rate) })) } } });
        await audit(tx, a, r.id, id ? "DRAFT_UPDATED" : "CREATED", input.reason);
        return r;
    }, { timeout: 60000 });
}
export async function actOnPriceUpdate(a: PriceUpdateAccess, id: string, input: PriceUpdateAction) {
    if (isVaultOsDeployment()) throw new Error("NOT_FOUND");
    const manage = ["cancel", "revise"].includes(input.action);
    if (manage && !a.permissions.manage)
        throw new Error("FORBIDDEN");
    if (["submit", "email"].includes(input.action) && !a.permissions.manage && !a.permissions.create)
        throw new Error("FORBIDDEN");
    if (input.action === "refresh_stock" && !a.permissions.stores && !a.permissions.complete)
        throw new Error("FORBIDDEN");
    if (input.action === "prices" && !a.permissions.purchasing)
        throw new Error("FORBIDDEN");
    if (["printed", "sent"].includes(input.action) && !a.permissions.stores)
        throw new Error("FORBIDDEN");
    if (["prepare", "batch", "complete", "no_stock"].includes(input.action) && !a.permissions.complete)
        throw new Error("FORBIDDEN");
    const claimAt = new Date();
    const claim = await prisma.priceUpdateRequest.updateMany({ where: { id, companyId: a.companyId, OR: [{ busyAt: null }, { busyAt: { lt: new Date(claimAt.getTime() - 15 * 60 * 1000) } }] }, data: { busyAt: claimAt } });
    if (claim.count !== 1)
        throw new Error("Request unavailable or another operation is running; refresh before retrying");
    try {
        if (input.action === "cancel") {
            // Cancellation needs only the status, not every item, price, task and dispatch.
            const request = await prisma.priceUpdateRequest.findUniqueOrThrow({ where: { id }, select: { status: true } });
            if (!["DRAFT", "ACTIVE"].includes(request.status) || !input.note.trim())
                throw new Error("Cancellation requires an open request and a reason");
            const cancellationActivity = await prisma.$transaction(async (tx) => {
                await tx.priceUpdateRequest.update({ where: { id }, data: { status: "CANCELLED" } });
                await tx.priceUpdateLock.deleteMany({ where: { requestId: id } });
                return tx.priceUpdateActivity.create({
                    data: { requestId: id, actorId: a.userId, actorName: a.actorName, action: "CANCELLED", detail: `${input.note}. ERP prices already updated are retained; unused stickers must be discarded.` },
                    select: { id: true, actorName: true, action: true, detail: true, createdAt: true },
                });
            });
            return { cancelledId: id, cancellationActivity };
        }
        const r = await prisma.priceUpdateRequest.findUniqueOrThrow({ where: { id }, include });
        const task = r.items.flatMap(i => i.tasks.map(t => ({ ...t, item: i }))).find(t => t.id === input.taskId);
        const dispatch = r.items.flatMap(i => i.tasks.flatMap(t => t.dispatches.map(d => ({ ...d, task: t })))).find(d => d.id === input.dispatchId);
        if (!a.fullAccess && (!task || !a.outlets.some(o => o.id === task.outletId)))
            throw new Error("FORBIDDEN");
        if (input.action === "refresh_stock" && !a.permissions.manage && !a.permissions.stores && (!task || !a.assignedOutletIds.includes(task.outletId)))
            throw new Error("FORBIDDEN");
        if (["prepare", "batch", "complete", "no_stock"].includes(input.action) && (!task || (!a.permissions.manage && !isPriceUpdateAdmin(a.context) && !a.assignedOutletIds.includes(task.outletId))))
            throw new Error("FORBIDDEN");
        if (["submit"].includes(input.action) && r.status !== "DRAFT")
            throw new Error("Request has already been submitted");
        if (!["submit", "cancel", "revise"].includes(input.action) && r.status !== "ACTIVE")
            throw new Error("Request is not active");
        // Batch creation and dispatch use Purchasing's saved verification.
        // Retain the existing live verification only for no-stock completion.
        if (input.action === "no_stock") {
            const item = task?.item ?? r.items.find(i => i.tasks.some(t => t.id === dispatch?.task.id));
            if (!item)
                throw new Error("Select an outlet task or batch");
            const slots = await resolveTransferSlots(a.companyId);
            for (const price of item.prices) {
                const source = slots[price.slot as "erp1" | "erp2"];
                if (!source)
                    throw new Error("ERP is not configured");
                const [live, identity] = await Promise.all([readItemPrices(source.cfg, item.sku, price.priceList), readPriceUpdateItem(source.cfg, item.sku)]);
                if (!live || Number(live.price_list_rate) !== Number(price.rate) || (live.uom && live.uom !== identity.stock_uom)) {
                    await prisma.priceUpdatePrice.update({ where: { id: price.id }, data: { status: "FAILED", verifiedAt: null, error: "ERP price changed after verification. Purchasing must verify it again." } });
                    await prisma.$transaction(tx => audit(tx, a, id, "PRICE_CHANGED", `${item.sku} / ${price.slot} / ${price.priceList}: sticker action blocked`));
                    throw new Error("ERP price changed. Ask purchasing to verify prices again.");
                }
            }
        }
        if (input.action === "submit") {
            const draft = { title: r.title, reason: r.reason, outletIds: r.outletIds, items: r.items.map(i => ({ sku: i.sku, itemName: i.itemName, prices: i.prices.map(p => ({ slot: p.slot as "erp1" | "erp2", priceList: p.priceList as "Standard Selling" | "OGF Price List" | "GCC PRICE LIST", rate: Number(p.rate) })) })) };
            const preview = await previewPriceUpdate(a.companyId, draft);
            const error = preview.flatMap(i => [...i.prices.map(p => p.error), ...i.tasks.map(t => t.error)]).find(Boolean);
            if (error)
                throw new Error(error);
            await prisma.$transaction(async (tx) => {
                if (r.revisionOfId) {
                    const old = await tx.priceUpdateRequest.updateMany({ where: { id: r.revisionOfId, companyId: a.companyId, status: "ACTIVE", busyAt: null }, data: { status: "SUPERSEDED" } });
                    if (old.count !== 1)
                        throw new Error("Original request must be active and idle to submit this revision");
                    await tx.priceUpdateLock.deleteMany({ where: { requestId: r.revisionOfId } });
                    await audit(tx, a, r.revisionOfId, "SUPERSEDED", `Replaced by ${id}; old stickers must not be used`);
                }
                for (const item of r.items) {
                    const p = preview.find(i => i.sku === item.sku)!;
                    for (const price of item.prices) {
                        await tx.priceUpdateLock.create({ data: { requestId: id, companyId: a.companyId, sku: item.sku.toUpperCase(), slot: price.slot, priceList: price.priceList } });
                        const old = p.prices.find(v => v.slot === price.slot && v.priceList === price.priceList)!;
                        await tx.priceUpdatePrice.update({ where: { id: price.id }, data: { oldRate: old.oldRate } });
                    }
                    await tx.priceUpdateTask.createMany({ data: p.tasks.map(t => ({ itemId: item.id, outletId: t.outletId, outletName: t.outletName, companyLocationId: t.companyLocationId, priceList: t.priceList, stockAtSubmission: t.stock!, currentStock: t.stock!, stockCheckedAt: new Date(), warehouses: t.warehouses, requiredQuantity: Math.max(0, Math.ceil(t.stock!)) })) });
                }
                await tx.priceUpdateRequest.update({ where: { id }, data: { status: "ACTIVE", submittedAt: new Date() } });
                await audit(tx, a, id, "SUBMITTED", r.reason);
            }, { timeout: 60000 });
            await sendPriceUpdateEmail(a, id);
        }
        else if (input.action === "email") {
            if (r.emailStatus === "SENT")
                throw new Error("Announcement already sent");
            await sendPriceUpdateEmail(a, id);
        }
        else if (input.action === "prices") {
            const item = r.items.find(i => i.prices.some(p => p.id === input.priceId));
            const price = item?.prices.find(p => p.id === input.priceId);
            if (!price || !item)
                throw new Error("Select a price operation");
            const slots = await resolveTransferSlots(a.companyId);
            const instance = slots[price.slot as "erp1" | "erp2"];
            let expectedUom: string | undefined;
            try {
                if (!instance)
                    throw new Error("ERP is not configured");
                expectedUom = (await readPriceUpdateItem(instance.cfg, item.sku)).stock_uom;
                const current = await readItemPrices(instance.cfg, item.sku, price.priceList);
                if (current?.uom && current.uom !== expectedUom)
                    throw new Error("Item Price unit differs from the stock unit; resolve it in ERP first");
                if (!current || Number(current.price_list_rate) !== Number(price.rate))
                    await upsertItemPrice({ cfg: instance.cfg, itemCode: item.sku, priceList: price.priceList, rate: price.rate, uom: current?.uom || expectedUom, createdByEmail: a.context.user?.email ?? undefined });
                const verified = await readItemPrices(instance.cfg, item.sku, price.priceList);
                if (!verified || Number(verified.price_list_rate) !== Number(price.rate) || (verified.uom && verified.uom !== expectedUom))
                    throw new Error("ERP saved price or unit does not match the request");
                await prisma.priceUpdatePrice.update({ where: { id: price.id }, data: { status: "UPDATED", error: null, verifiedAt: new Date() } });
                await prisma.$transaction(tx => audit(tx, a, id, "PRICE_VERIFIED", `${item.sku} / ${price.slot} / ${price.priceList}: ${price.rate}`));
            }
            catch (e) {
                // A timed-out write may have succeeded. Read back before offering retry.
                let verified = false;
                if (instance && expectedUom)
                    try {
                        const now = await readItemPrices(instance.cfg, item.sku, price.priceList);
                        verified = Boolean(now && Number(now.price_list_rate) === Number(price.rate) && (!now.uom || now.uom === expectedUom));
                    }
                    catch { }
                const message = e instanceof Error ? e.message : "ERP price update failed";
                await prisma.priceUpdatePrice.update({ where: { id: price.id }, data: { status: verified ? "UPDATED" : "FAILED", error: verified ? null : message.slice(0, 1000), verifiedAt: verified ? new Date() : null } });
                await prisma.$transaction(tx => audit(tx, a, id, verified ? "PRICE_VERIFIED" : "PRICE_FAILED", `${item.sku}: ${verified ? "Verified after uncertain response" : message.slice(0, 1000)}`));
            }
        }
        else if (input.action === "refresh_stock") {
            if (!task)
                throw new Error("Select an outlet task to refresh");
            try {
                const total = await readTaskStock(a.companyId, task.item.sku, task.warehouses as StockWarehouse[]);
                await prisma.priceUpdateTask.update({ where: { id: task.id }, data: { currentStock: total, stockCheckedAt: new Date(), stockError: null } });
            }
            catch {
                await prisma.priceUpdateTask.update({ where: { id: task.id }, data: { currentStock: null, stockError: "Stock unavailable; retry refresh" } });
            }
        }
        else if (input.action === "prepare") {
            if (!task || taskComplete(task.status) || input.quantity === undefined)
                throw new Error("Select a pending task and quantity");
            if (!input.note)
                throw new Error("A reason is required for quantity adjustments");
            const allocated = task.dispatches.reduce((sum, d) => sum + d.quantity, 0);
            if (input.quantity < allocated)
                throw new Error("Required quantity cannot be below the quantity already allocated to batches");
            await prisma.$transaction(async (tx) => { await tx.priceUpdateTask.update({ where: { id: task.id }, data: { requiredQuantity: input.quantity, note: input.note } }); await audit(tx, a, id, "QUANTITY_ADJUSTED", `${task.outletName} / ${task.item.sku}: ${input.quantity}. ${input.note}`); });
        }
        else if (input.action === "batch") {
            if (!task || taskComplete(task.status) || !allPricesVerified(r.items))
                throw new Error("Verify all ERP prices before creating a print batch");
            const already = task.dispatches.reduce((sum, d) => sum + d.quantity, 0);
            const qty = task.requiredQuantity - already;
            if (qty <= 0)
                throw new Error("No additional stickers required");
            if (!input.batchName || input.allocatedQuantity === undefined || !input.items?.length)
                throw new Error("Open the sticker batch creation page and save the filled-out batch there");
            if (input.allocatedQuantity !== already)
                throw new Error("Sticker quantities changed while this form was open. Reopen it from Price Updates before saving");
            // Recalculate generated names under the request lock: another outlet
            // may have saved a batch after this form was opened. Keep custom names.
            const prefix = batchNamePrefix(task.outletName, r.requestNumber);
            const generatedSuffix = input.batchName.startsWith(prefix + "-") ? input.batchName.slice(prefix.length + 1) : "";
            const batchName = /^\d+$/.test(generatedSuffix) ? `${prefix}-${nextBatchNumber(r)}` : input.batchName;
            const price = task.item.prices.find(p => p.priceList === task.priceList)!;
            const supplierId = input.supplierId?.trim();
            if (!supplierId) throw new Error("Select a supplier for this sticker batch");
            const batchDate = input.batchDate ? parseDDMMYYYY(input.batchDate) : new Date();
            if (!batchDate) throw new Error("Enter a valid batch date");
            const items = input.items;
            // Assignment to the source task does not authorize other outlet rows,
            // even for staff who also have stores/admin visibility.
            if (items.some(row => row.locationId !== task.companyLocationId))
                throw new Error("Every sticker row must use this task's assigned outlet location");
            const linkedQuantity = linkedStickerQuantity(items, { sku: task.item.sku, locationId: task.companyLocationId, rate: Number(price.rate), remainingQuantity: qty });
            return await prisma.$transaction(async (tx) => {
                if (!await tx.supplier.findFirst({ where: { id: supplierId, companyId: a.companyId }, select: { id: true } }))
                    throw new Error("Supplier not found in your company");
                {
                    const locationIds = [...new Set(items.map(row => row.locationId))];
                    const locations = await tx.companyLocation.findMany({ where: { companyId: a.companyId, id: { in: locationIds } }, select: { id: true } });
                    if (locations.length !== locationIds.length) throw new Error("Select a location in your company for every sticker row");
                }
                const batch = await tx.stickerBatch.create({ data: { companyId: a.companyId, supplierId, batchName, batchDate, remark: input.remark ?? `Price update ${r.title} / ${task.outletName}`, printCosmeticsLogo: input.printCosmeticsLogo ?? true, printSignatureMark: input.printSignatureMark ?? false, items: { create: items.map(row => ({ companyId: a.companyId, companyLocationId: row.locationId, itemCode: row.itemCode, itemName: row.itemName, unitPrice: new Prisma.Decimal(row.unitPrice), quantity: row.quantity, manufactureDate: row.manufactureDate ? parseDDMMYYYY(row.manufactureDate) : null, expireDate: row.expireDate ? parseDDMMYYYY(row.expireDate) : null })) } } });
                await tx.priceUpdateDispatch.create({ data: { taskId: task.id, batchId: batch.id, batchName: batch.batchName, quantity: linkedQuantity, unitPrice: price.rate } });
                await audit(tx, a, id, "BATCH_CREATED", `${batch.batchName}: ${linkedQuantity} linked stickers for ${task.outletName}; ${items.length} batch rows. Supplier: ${supplierId}; batch date: ${input.batchDate ?? batchDate.toISOString().slice(0, 10)}`);
                return { batchId: batch.id, batchName: batch.batchName, createdAt: batch.createdAt, remark: batch.remark };
            });
        }
        else if (input.action === "printed" || input.action === "sent") {
            if (input.dispatchIds) {
                if (!task || !allPricesVerified(r.items))
                    throw new Error("Select an outlet task with verified prices");
                const ids = [...new Set(input.dispatchIds)];
                const selected = task.dispatches.filter(d => ids.includes(d.id));
                if (selected.length !== ids.length)
                    throw new Error("Every selected batch must belong to this outlet task");
                if (input.action === "sent" && selected.some(d => !d.printedAt))
                    throw new Error("Mark all selected batches printed before sending");
                const pending = selected.filter(d => input.action === "printed" ? !d.printedAt && !d.sentAt : !d.sentAt);
                if (!pending.length) return;
                const now = new Date();
                await prisma.$transaction(async (tx) => {
                    await tx.priceUpdateDispatch.updateMany({
                        where: { taskId: task.id, id: { in: pending.map(d => d.id) } },
                        data: input.action === "printed" ? { printedAt: now, printedById: a.userId } : { sentAt: now, sentById: a.userId },
                    });
                    await audit(tx, a, id, input.action.toUpperCase(), `${task.outletName}: ${pending.map(d => `${d.batchName} (${d.quantity})`).join(", ")}`);
                });
                return;
            }
            if (!dispatch || !allPricesVerified(r.items))
                throw new Error("Batch is unavailable or pricing is incomplete");
            if (input.action === "sent" && !dispatch.printedAt)
                throw new Error("Mark batch printed before sending");
            if (input.action === "printed" && dispatch.printedAt || input.action === "sent" && dispatch.sentAt)
                return;
            await prisma.$transaction(async (tx) => { await tx.priceUpdateDispatch.update({ where: { id: dispatch.id }, data: input.action === "printed" ? { printedAt: new Date(), printedById: a.userId } : { sentAt: new Date(), sentById: a.userId } }); await audit(tx, a, id, input.action.toUpperCase(), `${dispatch.batchName}: ${dispatch.quantity}`); });
        }
        else if (input.action === "complete" || input.action === "no_stock") {
            if (!task || taskComplete(task.status) || !allPricesVerified(r.items))
                throw new Error("Task already completed or purchasing still pending");
            if (!a.permissions.manage && !isPriceUpdateAdmin(a.context) && !a.assignedOutletIds.includes(task.outletId))
                throw new Error("FORBIDDEN");
            const sent = task.dispatches.filter(d => d.sentAt).reduce((sum, d) => sum + d.quantity, 0);
            if (input.action === "no_stock") {
                const liveStock = await readTaskStock(a.companyId, task.item.sku, task.warehouses as StockWarehouse[]);
                task.currentStock = new Prisma.Decimal(liveStock);
                await prisma.priceUpdateTask.update({ where: { id: task.id }, data: { currentStock: liveStock, stockCheckedAt: new Date(), stockError: null } });
            }
            if (input.action === "no_stock" && (Number(task.currentStock) > 0 || !input.note))
                throw new Error("No stock requires zero current stock and an explanation");
            if (input.action === "complete" && (input.quantity === undefined || input.quantity > sent))
                throw new Error("Enter the quantity updated; it cannot exceed stickers sent");
            if (input.action === "complete" && input.quantity !== task.requiredQuantity && !input.note)
                throw new Error("Explain the quantity difference");
            await prisma.$transaction(async (tx) => { await tx.priceUpdateTask.update({ where: { id: task.id }, data: { status: input.action === "no_stock" ? "NO_STOCK" : "COMPLETED", completedAt: new Date(), completedById: a.userId, completedQuantity: input.action === "no_stock" ? 0 : input.quantity, note: input.note } }); await audit(tx, a, id, input.action.toUpperCase(), `${task.outletName} / ${task.item.sku}: ${input.quantity ?? 0}. ${input.note}`); });
        }
        else if (input.action === "revise") {
            if (r.status !== "ACTIVE" || !input.note)
                throw new Error("Revision requires an active request and a reason");
            const revision = await prisma.$transaction(async (tx) => {
                const next = await tx.priceUpdateRequest.create({ data: { companyId: a.companyId, title: `${r.title.slice(0, 105)} (revision)`, reason: input.note, outletIds: r.outletIds, createdById: a.userId, createdByName: a.actorName, revisionOfId: r.id, items: { create: r.items.map(i => ({ sku: i.sku, itemName: i.itemName, supplierId: i.supplierId, prices: { create: i.prices.map(p => ({ slot: p.slot, priceList: p.priceList, rate: p.rate })) } })) } } });
                await audit(tx, a, next.id, "REVISION_CREATED", `Revision of ${priceUpdateId(r.requestNumber)}; original stays active until this revision is submitted`);
                return next;
            });
            return { revisionId: revision.id };
        }
        const fresh = await prisma.priceUpdateRequest.findUniqueOrThrow({ where: { id }, include });
        if (fresh.status === "ACTIVE" && allPricesVerified(fresh.items) && fresh.items.every(i => i.tasks.length && i.tasks.every(t => taskComplete(t.status)))) {
            await prisma.$transaction(async (tx) => { await tx.priceUpdateRequest.update({ where: { id }, data: { status: "COMPLETED", completedAt: new Date() } }); await tx.priceUpdateLock.deleteMany({ where: { requestId: id } }); await audit(tx, a, id, "COMPLETED", "All ERP prices and outlet tasks are complete"); });
        }
    }
    finally {
        await prisma.priceUpdateRequest.updateMany({ where: { id, companyId: a.companyId, busyAt: claimAt }, data: { busyAt: null } });
    }
}
