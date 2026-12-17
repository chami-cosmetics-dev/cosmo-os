import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import type { PriceUpdateAccess } from "./access";
const mocks = vi.hoisted(() => ({
  request: { findFirst: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  supplier: { findFirst: vi.fn() }, location: { findFirst: vi.fn(), findMany: vi.fn() },
  price: { update: vi.fn() }, task: { update: vi.fn(), create: vi.fn() }, dispatch: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
  activity: { create: vi.fn() }, lock: { create: vi.fn(), deleteMany: vi.fn() }, batch: { create: vi.fn() },
  upsert: vi.fn(), readPrice: vi.fn(), readItem: vi.fn(), readStock: vi.fn(), preview: vi.fn(), send: vi.fn(), slots: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/item-creation/automation", () => ({ upsertItemPrice: mocks.upsert }));
vi.mock("@/lib/material-transfer/erp", () => ({ resolveTransferSlots: mocks.slots }));
vi.mock("./erp", () => ({ readItemPrices: mocks.readPrice, readPriceUpdateItem: mocks.readItem, readTaskStock: mocks.readStock, previewPriceUpdate: mocks.preview }));
vi.mock("./mail", () => ({ sendPriceUpdateEmail: mocks.send }));
vi.mock("@/lib/prisma", () => {
  const db = { priceUpdateRequest: mocks.request, supplier: mocks.supplier, companyLocation: mocks.location, priceUpdatePrice: mocks.price, priceUpdateTask: mocks.task, priceUpdateDispatch: mocks.dispatch, priceUpdateActivity: mocks.activity, priceUpdateLock: mocks.lock, stickerBatch: mocks.batch };
  return { prisma: { ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) } };
});
import { actOnPriceUpdate, loadPriceUpdates, verifyPriceUpdateBatchForPrint, getPriceUpdateBatchDraft } from "./workflow";
const batchRow = (quantity = 3) => ({ locationId: "location", itemCode: "SKU1", itemName: "Item", unitPrice: "100", quantity, manufactureDate: "", expireDate: "" });
const actor = () => ({ companyId: "company-a", userId: "user", actorName: "Merchant", context: { user: { email: "merchant@example.test" } }, fullAccess: true, permissions: { manage: true, purchasing: true, stores: true, complete: true }, outlets: [{ id: "outlet-a", name: "Outlet A" }], assignedOutletIds: ["outlet-a"] }) as unknown as PriceUpdateAccess;
function fixture() {
  return {
    id: "request", requestNumber: 1, companyId: "company-a", title: "Price change", reason: "Updated prices", status: "ACTIVE", revisionOfId: null, emailStatus: "PENDING", outletIds: ["outlet-a"], activities: [],
    items: [{ id: "item", sku: "SKU1", itemName: "Item", supplierId: "supplier", prices: [{ id: "price", slot: "erp1", priceList: "Standard Selling", rate: new Prisma.Decimal(100), status: "UPDATED" }],
      tasks: [{ id: "task", itemId: "item", outletId: "outlet-a", outletName: "Outlet A", companyLocationId: "location", priceList: "Standard Selling", status: "PENDING", requiredQuantity: 5, currentStock: new Prisma.Decimal(5), stockError: null, warehouses: [{ slot: "erp1", warehouse: "Shop A", companyLocationId: "location" }], dispatches: [{ id: "dispatch", batchId: "batch", batchName: "PU-1", quantity: 5, printedAt: new Date() as Date | null, sentAt: new Date() as Date | null }] }],
    }],
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.request.updateMany.mockResolvedValue({ count: 1 });
  mocks.request.findUniqueOrThrow.mockResolvedValue(fixture());
  mocks.slots.mockResolvedValue({ erp1: { cfg: {} }, erp2: null });
  mocks.readPrice.mockResolvedValue({ price_list_rate: 100 });
  mocks.readStock.mockResolvedValue(5);
  mocks.readItem.mockResolvedValue({ stock_uom: "Nos" });
  mocks.supplier.findFirst.mockResolvedValue({ id: "supplier" });
  mocks.location.findMany.mockResolvedValue([{ id: "location" }]);
  mocks.batch.create.mockResolvedValue({ id: "batch2", batchName: "PU-2" });
});
describe("price update workflow boundaries", () => {
  it("Updates Create can reach submission without Admin Manage", async () => {
    const a = actor();
    a.permissions = { read: false, create: true, manage: false, purchasing: false, stores: false, complete: false };
    const r = fixture(); r.status = "DRAFT";
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.preview.mockResolvedValue([{ prices: [{ error: "Preview validation" }], tasks: [] }]);
    await expect(actOnPriceUpdate(a, "request", { action: "submit", note: "" })).rejects.toThrow("Preview validation");
    expect(mocks.preview).toHaveBeenCalled();
  });
  it.each(["prices", "printed", "complete", "cancel"] as const)("Updates Create cannot perform %s", async action => {
    const a = actor();
    a.permissions = { read: false, create: true, manage: false, purchasing: false, stores: false, complete: false };
    await expect(actOnPriceUpdate(a, "request", { action, taskId: "task", note: "test" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.updateMany).not.toHaveBeenCalled();
  });
  it.each(["submit", "prices", "printed", "sent", "prepare", "batch", "complete", "no_stock", "refresh_stock", "cancel", "revise", "email"] as const)("Admin Read cannot perform %s", async action => {
    const a = actor();
    a.permissions = { read: true, create: false, manage: false, purchasing: false, stores: false, complete: false };
    await expect(actOnPriceUpdate(a, "request", { action, taskId: "task", note: "test" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.updateMany).not.toHaveBeenCalled();
  });
  it("Admin Manage can complete an unassigned outlet without an admin role", async () => {
    const a = actor(); a.assignedOutletIds = []; a.context.roleNames = [];
    await actOnPriceUpdate(a, "request", { action: "complete", taskId: "task", quantity: 5, note: "" });
    expect(mocks.task.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "COMPLETED" }) }));
  });
  it("Admin Read plus Merchants does not allow refreshing another outlet", async () => {
    const a = actor(); a.assignedOutletIds = [];
    a.permissions = { read: true, create: false, manage: false, purchasing: false, stores: false, complete: true };
    await expect(actOnPriceUpdate(a, "request", { action: "refresh_stock", taskId: "task", note: "" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.readStock).not.toHaveBeenCalled();
  });
  it.each(["printed", "sent"] as const)("marks outlet batches %s in one write without ERP", async action => {
    const r = fixture();
    const first = r.items[0].tasks[0].dispatches[0];
    first.sentAt = null; first.printedAt = action === "printed" ? null : new Date();
    r.items[0].tasks[0].dispatches.push({ ...first, id: "second", batchName: "Second" });
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.slots.mockRejectedValue(new Error("ERP unavailable"));
    await actOnPriceUpdate(actor(), "request", { action, taskId: "task", dispatchIds: ["dispatch", "second"], note: "" });
    expect(mocks.dispatch.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.dispatch.updateMany).toHaveBeenCalledWith({ where: { taskId: "task", id: { in: ["dispatch", "second"] } }, data: action === "printed" ? { printedAt: expect.any(Date), printedById: "user" } : { sentAt: expect.any(Date), sentById: "user" } });
    expect(mocks.slots).not.toHaveBeenCalled();
  });
  it("rejects batches outside the selected outlet task without partial updates", async () => {
    await expect(actOnPriceUpdate(actor(), "request", { action: "sent", taskId: "task", dispatchIds: ["dispatch", "foreign"], note: "" })).rejects.toThrow("belong to this outlet task");
    expect(mocks.dispatch.updateMany).not.toHaveBeenCalled();
  });
  it("rejects bulk sending when any selected batch is unprinted", async () => {
    const r = fixture(); r.items[0].tasks[0].dispatches[0].printedAt = null;
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    await expect(actOnPriceUpdate(actor(), "request", { action: "sent", taskId: "task", dispatchIds: ["dispatch"], note: "" })).rejects.toThrow("printed before sending");
    expect(mocks.dispatch.updateMany).not.toHaveBeenCalled();
  });
  it("requires Stores permission for bulk dispatch", async () => {
    const a = actor(); a.permissions.stores = false;
    await expect(actOnPriceUpdate(a, "request", { action: "sent", taskId: "task", dispatchIds: ["dispatch"], note: "" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.dispatch.updateMany).not.toHaveBeenCalled();
  });
  it("does not overwrite timestamps for already sent batches", async () => {
    await actOnPriceUpdate(actor(), "request", { action: "sent", taskId: "task", dispatchIds: ["dispatch"], note: "" });
    expect(mocks.dispatch.updateMany).not.toHaveBeenCalled();
  });
  it("marks a batch printed using saved verification without ERP calls", async () => {
    const r = fixture(); r.items[0].tasks[0].dispatches[0].printedAt = null;
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.slots.mockRejectedValue(new Error("ERP unavailable"));
    await actOnPriceUpdate(actor(), "request", { action: "printed", dispatchId: "dispatch", note: "" });
    expect(mocks.dispatch.update).toHaveBeenCalledWith(expect.objectContaining({ data: { printedAt: expect.any(Date), printedById: "user" } }));
    expect(mocks.slots).not.toHaveBeenCalled();
    expect(mocks.readItem).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
  });
  it("allows Stores-only staff to mark a printed batch sent without an outlet assignment", async () => {
    const a = actor();
    a.permissions = { read: false, create: false, manage: false, purchasing: false, stores: true, complete: false };
    a.assignedOutletIds = [];
    const request = fixture();
    request.items[0].tasks[0].dispatches[0].sentAt = null;
    mocks.request.findUniqueOrThrow.mockResolvedValue(request);
    await actOnPriceUpdate(a, "request", { action: "sent", dispatchId: "dispatch", note: "" });
    expect(mocks.dispatch.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "dispatch" }, data: { sentAt: expect.any(Date), sentById: a.userId },
    }));
  });
  it("rejects marking a batch sent without Stores permission", async () => {
    const a = actor(); a.permissions.stores = false;
    await expect(actOnPriceUpdate(a, "request", { action: "sent", dispatchId: "dispatch", note: "" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.dispatch.update).not.toHaveBeenCalled();
  });
  it("denies purchasing writes before acquiring a lock for read-only users", async () => {
    const a = actor(); a.permissions.purchasing = false;
    await expect(actOnPriceUpdate(a, "request", { action: "prices", priceId: "price", note: "" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.updateMany).not.toHaveBeenCalled();
  });
  it("scopes reads to company and the merchant's assigned outlets", async () => {
    const a = actor(); a.fullAccess = false;
    mocks.request.findMany.mockResolvedValue([]);
    await loadPriceUpdates(a);
    expect(mocks.request.findMany.mock.calls[0][0].where).toMatchObject({ companyId: "company-a", items: { some: { tasks: { some: { outletId: { in: ["outlet-a"] } } } } } });
  });
  it("does not write a price that is already correct in ERP", async () => {
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.price.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "UPDATED" }) }));
  });
  it("updates only Item Price for a disabled item and does not require stock", async () => {
    mocks.readItem.mockResolvedValue({ item_code: "SKU1", disabled: 1, stock_uom: "Nos" });
    mocks.readPrice.mockResolvedValueOnce({ price_list_rate: 90 }).mockResolvedValue({ price_list_rate: 100 });
    mocks.readStock.mockRejectedValue(new Error("No stock is needed for price maintenance"));
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledWith({ cfg: {}, itemCode: "SKU1", priceList: "Standard Selling", rate: new Prisma.Decimal(100), uom: "Nos", createdByEmail: "merchant@example.test" });
    expect(mocks.readStock).not.toHaveBeenCalled();
    expect(mocks.price.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "UPDATED" }) }));
  });
  it("reads back a timed-out ERP write and recognizes its success", async () => {
    mocks.readPrice.mockResolvedValueOnce({ price_list_rate: 90 }).mockResolvedValueOnce({ price_list_rate: 100 });
    mocks.upsert.mockRejectedValue(new Error("Timeout"));
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0].createdByEmail).toBe("merchant@example.test");
    expect(mocks.price.update.mock.calls[0][0].data.status).toBe("UPDATED");
  });
  it("records a failed operation without falsely marking it updated", async () => {
    mocks.readPrice.mockResolvedValue({ price_list_rate: 90 }); mocks.upsert.mockRejectedValue(new Error("ERP rejected price"));
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.price.update.mock.calls[0][0].data).toMatchObject({ status: "FAILED", error: "ERP rejected price" });
  });
  it("rejects concurrent requests before calling ERP", async () => {
    mocks.request.updateMany.mockResolvedValue({ count: 0 });
    await expect(actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" })).rejects.toThrow("another operation");
    expect(mocks.readPrice).not.toHaveBeenCalled();
  });
  it("does not allow full-access staff to complete another outlet's task", async () => {
    const a = actor(); a.permissions.manage = false; a.assignedOutletIds = [];
    await expect(actOnPriceUpdate(a, "request", { action: "complete", taskId: "task", quantity: 5, note: "" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.task.update).not.toHaveBeenCalled();
  });
  it("accepts manual completion without any ERP lookup even when ERP is unavailable", async () => {
    mocks.readStock.mockRejectedValue(new Error("Unable to find item TEST-123 (404)"));
    mocks.readItem.mockRejectedValue(new Error("ERP unavailable"));
    mocks.readPrice.mockRejectedValue(new Error("ERP unavailable"));
    const request = fixture();
    request.items[0].tasks[0].currentStock = new Prisma.Decimal(9);
    mocks.request.findUniqueOrThrow.mockResolvedValue(request);
    await actOnPriceUpdate(actor(), "request", { action: "complete", taskId: "task", quantity: 5, note: "" });
    expect(mocks.task.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "COMPLETED", completedQuantity: 5 }) }));
    expect(mocks.readStock).not.toHaveBeenCalled();
    expect(mocks.readItem).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
  });
  it("does not convert an unavailable stock lookup into no stock", async () => {
    mocks.readStock.mockRejectedValue(new Error("Stock unavailable"));
    await expect(actOnPriceUpdate(actor(), "request", { action: "no_stock", taskId: "task", note: "Sold out" })).rejects.toThrow("Stock unavailable");
    expect(mocks.task.update).not.toHaveBeenCalled();
  });
  it("allows explained no-stock completion only after checking ERP", async () => {
    mocks.readStock.mockResolvedValue(0);
    await actOnPriceUpdate(actor(), "request", { action: "no_stock", taskId: "task", note: "All units sold" });
    expect(mocks.task.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "NO_STOCK", completedQuantity: 0 }) }));
  });
  it("marks a printed batch sent without any ERP calls", async () => {
    const r = fixture(); r.items[0].tasks[0].dispatches[0].sentAt = null;
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.slots.mockRejectedValue(new Error("ERP unavailable"));
    await actOnPriceUpdate(actor(), "request", { action: "sent", dispatchId: "dispatch", note: "" });
    expect(mocks.dispatch.update).toHaveBeenCalledWith(expect.objectContaining({ data: { sentAt: expect.any(Date), sentById: "user" } }));
    expect(mocks.slots).not.toHaveBeenCalled();
    expect(mocks.readItem).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
    expect(mocks.readStock).not.toHaveBeenCalled();
    expect(mocks.price.update).not.toHaveBeenCalled();
  });
  it("blocks sending an unprinted batch", async () => {
    const r = fixture(); r.items[0].tasks[0].dispatches[0].printedAt = null as unknown as Date;
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    await expect(actOnPriceUpdate(actor(), "request", { action: "sent", dispatchId: "dispatch", note: "" })).rejects.toThrow("Mark batch printed");
  });
  it("does not duplicate sticker batches when the required quantity is already allocated", async () => {
    await expect(actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", note: "" })).rejects.toThrow("No additional stickers");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
  it("creates only the additional quantity using the verified price", async () => {
    const r = fixture(); r.items[0].tasks[0].requiredQuantity = 8;
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    await actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", note: "", supplierId: "supplier", items: [batchRow()], batchName: "Reviewed batch", remark: "For outlet A", printCosmeticsLogo: false, quantity: 3, allocatedQuantity: 5 });
    const data = mocks.batch.create.mock.calls[0][0].data;
    expect(mocks.dispatch.create).toHaveBeenCalled(); expect(data.items.create[0].quantity).toBe(3); expect(Number(data.items.create[0].unitPrice)).toBe(100);
  });
  it("cancels without reverting prices or deleting ERP invoices", async () => {
    const activity = { id: "cancel-event", actorName: "Merchant", action: "CANCELLED", detail: "No longer required", createdAt: new Date() };
    mocks.activity.create.mockResolvedValue(activity);
    expect(await actOnPriceUpdate(actor(), "request", { action: "cancel", note: "No longer required" }))
      .toEqual({ cancelledId: "request", cancellationActivity: activity });
    expect(mocks.request.update).toHaveBeenCalledWith({ where: { id: "request" }, data: { status: "CANCELLED" } });
    expect(mocks.lock.deleteMany).toHaveBeenCalledWith({ where: { requestId: "request" } });
    expect(mocks.request.findUniqueOrThrow).toHaveBeenCalledTimes(1);
    expect(mocks.request.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "request" }, select: { status: true } });
    expect(mocks.request.findMany).not.toHaveBeenCalled();
    expect(mocks.request.updateMany.mock.calls.at(-1)?.[0]).toMatchObject({ where: { id: "request", companyId: "company-a", busyAt: expect.any(Date) }, data: { busyAt: null } });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
    expect(mocks.readStock).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("requires cancellation permission before acquiring the operation lock", async () => {
    const a = actor(); a.permissions.manage = false;
    await expect(actOnPriceUpdate(a, "request", { action: "cancel", note: "Cancel" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.updateMany).not.toHaveBeenCalled();
  });
  it("does not cancel a request locked by another operation", async () => {
    mocks.request.updateMany.mockResolvedValue({ count: 0 });
    await expect(actOnPriceUpdate(actor(), "request", { action: "cancel", note: "Cancel" })).rejects.toThrow("another operation");
    expect(mocks.request.update).not.toHaveBeenCalled();
    expect(mocks.activity.create).not.toHaveBeenCalled();
  });
  it.each(["COMPLETED", "CANCELLED", "SUPERSEDED"])("cannot cancel a %s request", async status => {
    mocks.request.findUniqueOrThrow.mockResolvedValue({ status });
    await expect(actOnPriceUpdate(actor(), "request", { action: "cancel", note: "Cancel" })).rejects.toThrow("open request");
    expect(mocks.request.update).not.toHaveBeenCalled();
    expect(mocks.request.updateMany.mock.calls.at(-1)?.[0].data).toEqual({ busyAt: null });
  });
  it("rejects a blank cancellation reason and releases the operation lock", async () => {
    await expect(actOnPriceUpdate(actor(), "request", { action: "cancel", note: " " })).rejects.toThrow("reason");
    expect(mocks.request.update).not.toHaveBeenCalled();
    expect(mocks.request.updateMany.mock.calls.at(-1)?.[0].data).toEqual({ busyAt: null });
  });
});



// No live database or ERP calls: exercise submission/print boundaries as well as updates.
describe("submission and printing", () => {
  it("rejects preview errors before reserving prices or sending mail", async () => {
    const r = fixture(); r.status = "DRAFT";
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.preview.mockResolvedValue([{ sku: "SKU1", prices: [{ error: "Warehouse unavailable" }], tasks: [] }]);
    await expect(actOnPriceUpdate(actor(), "request", { action: "submit", note: "" })).rejects.toThrow("Warehouse unavailable");
    expect(mocks.lock.create).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("respects an existing active reservation and never creates tasks on collision", async () => {
    const r = fixture(); r.status = "DRAFT";
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.preview.mockResolvedValue([{ sku: "SKU1", prices: [{ slot: "erp1", priceList: "Standard Selling", oldRate: 90, error: null }], tasks: [] }]);
    mocks.lock.create.mockRejectedValue(new Error("unique constraint"));
    await expect(actOnPriceUpdate(actor(), "request", { action: "submit", note: "" })).rejects.toThrow("unique constraint");
    expect(mocks.lock.create).toHaveBeenCalledWith({ data: { requestId: "request", companyId: "company-a", sku: "SKU1", slot: "erp1", priceList: "Standard Selling" } });
    expect(mocks.task.create).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("does not overwrite an existing non-stock-unit price even when its amount is correct", async () => {
    mocks.readPrice.mockResolvedValue({ price_list_rate: 100, uom: "Box" });
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.price.update.mock.calls[0][0].data.status).toBe("FAILED");
  });
  it("passes the existing stock unit to the shared price updater", async () => {
    mocks.readItem.mockResolvedValue({ stock_uom: "Unit" });
    mocks.readPrice.mockResolvedValueOnce({ price_list_rate: 90, uom: "Unit" }).mockResolvedValue({ price_list_rate: 100, uom: "Unit" });
    await actOnPriceUpdate(actor(), "request", { action: "prices", priceId: "price", note: "" });
    expect(mocks.upsert.mock.calls[0][0].uom).toBe("Unit");
  });
});


describe("actual print verification", () => {
  function dispatch(status = "ACTIVE") {
    const r = fixture(); r.status = status;
    return { task: { item: { ...r.items[0], request: r } } };
  }
  it("rejects completed historical batches before opening the printer", async () => {
    mocks.dispatch.findFirst.mockResolvedValue(dispatch("COMPLETED"));
    await expect(verifyPriceUpdateBatchForPrint("company-a", "batch")).rejects.toThrow("Only active");
    expect(mocks.readPrice).not.toHaveBeenCalled();
  });
  it("prints using saved Purchasing verification without contacting ERP", async () => {
    mocks.dispatch.findFirst.mockResolvedValue(dispatch());
    mocks.slots.mockRejectedValue(new Error("ERP unavailable"));
    await verifyPriceUpdateBatchForPrint("company-a", "batch");
    expect(mocks.slots).not.toHaveBeenCalled();
    expect(mocks.readItem).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("still blocks printing when Purchasing has not verified all prices", async () => {
    const d = dispatch(); d.task.item.request.items[0].prices[0].status = "PENDING";
    mocks.dispatch.findFirst.mockResolvedValue(d);
    await expect(verifyPriceUpdateBatchForPrint("company-a", "batch")).rejects.toThrow("Purchasing must verify");
  });
  it("scopes the batch to its owning company and verifies without writing", async () => {
    mocks.dispatch.findFirst.mockResolvedValue(dispatch());
    await verifyPriceUpdateBatchForPrint("company-a", "batch");
    expect(mocks.dispatch.findFirst.mock.calls[0][0].where).toEqual({ batchId: "batch", task: { item: { request: { companyId: "company-a" } } } });
    expect(mocks.upsert).not.toHaveBeenCalled(); expect(mocks.price.update).not.toHaveBeenCalled();
  });
});


describe("sticker batch form handoff", () => {
  it("creates a verified batch without contacting ERP", async () => {
    mocks.slots.mockRejectedValue(new Error("ERP unavailable"));
    await actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", supplierId: "supplier", items: [batchRow()], batchName: "Verified batch", quantity: 3, allocatedQuantity: 5, note: "" });
    expect(mocks.batch.create).toHaveBeenCalledTimes(1);
    expect(mocks.slots).not.toHaveBeenCalled();
    expect(mocks.readItem).not.toHaveBeenCalled();
    expect(mocks.readPrice).not.toHaveBeenCalled();
    expect(mocks.readStock).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    const request = fixture(); request.items[0].tasks[0].requiredQuantity = 8;
    mocks.request.findFirst.mockResolvedValue(request);
    mocks.request.findUniqueOrThrow.mockResolvedValue(request);
    mocks.supplier.findFirst.mockResolvedValue({ name: "Supplier A", code: "SUP1" });
    mocks.location.findFirst.mockResolvedValue({ name: "Outlet location" });
  });
  it("returns a prefilled form without creating anything or contacting ERP", async () => {
    const draft = await getPriceUpdateBatchDraft(actor(), "request", "task");
    expect(draft).toMatchObject({ requestId: "request", taskId: "task", supplierId: "", supplierName: "", supplierCode: "", companyLocationId: "location", sku: "SKU1", unitPrice: 100, quantity: 3, allocatedQuantity: 5 });
    expect(mocks.request.findFirst.mock.calls[0][0].where).toEqual({ id: "request", companyId: "company-a" });
    expect(mocks.batch.create).not.toHaveBeenCalled(); expect(mocks.dispatch.create).not.toHaveBeenCalled();
    expect(mocks.request.updateMany).not.toHaveBeenCalled(); expect(mocks.readPrice).not.toHaveBeenCalled();
  });
  it("requires merchant completion permission even for managers", async () => {
    const access = actor(); access.permissions.complete = false;
    await expect(getPriceUpdateBatchDraft(access, "request", "task")).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.findFirst).not.toHaveBeenCalled();
  });
  it("blocks direct creation without the reviewed form metadata", async () => {
    await expect(actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", note: "" })).rejects.toThrow("creation page");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
  it("saves reviewed metadata and links the existing batch atomically", async () => {
    const saved = await actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", supplierId: "supplier", items: [batchRow()], batchName: "Reviewed name", remark: "Send with delivery", printCosmeticsLogo: false, quantity: 3, allocatedQuantity: 5, note: "" });
    expect(saved).toMatchObject({ batchId: "batch2", batchName: "PU-2" });
    expect(mocks.batch.create.mock.calls[0][0].data).toMatchObject({ batchName: "Reviewed name", remark: "Send with delivery", printCosmeticsLogo: false, items: { create: [{ quantity: 3, companyLocationId: "location", itemCode: "SKU1" }] } });
    expect(mocks.dispatch.create.mock.calls[0][0].data).toMatchObject({ taskId: "task", batchId: "batch2", quantity: 3 });
  });
  it("rejects stale quantities rather than silently changing the reviewed batch", async () => {
    await expect(actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", supplierId: "supplier", items: [batchRow()], batchName: "Reviewed name", quantity: 8, allocatedQuantity: 0, note: "" })).rejects.toThrow("quantities changed");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
  it("saves changed supplier, date and multiple rows but links only matching quantities", async () => {
    mocks.supplier.findFirst.mockResolvedValue({ id: "changed-supplier" });
    mocks.location.findMany.mockResolvedValue([{ id: "location" }]);
    const saved = await actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", batchName: "Edited batch", supplierId: "changed-supplier", batchDate: "14/12/2026", quantity: 3, allocatedQuantity: 5, note: "", items: [
      { locationId: "location", itemCode: "SKU1", itemName: "Edited display name", unitPrice: "100.00", quantity: 2, manufactureDate: "01/12/2026", expireDate: "01/12/2028" },
      { locationId: "location", itemCode: "SKU2", itemName: "Additional item", unitPrice: "150.00", quantity: 10, manufactureDate: "", expireDate: "" },
    ] });
    expect(saved).toMatchObject({ batchId: "batch2" });
    expect(mocks.supplier.findFirst.mock.calls[0][0].where).toEqual({ id: "changed-supplier", companyId: "company-a" });
    expect(mocks.location.findMany.mock.calls[0][0].where).toEqual({ companyId: "company-a", id: { in: ["location"] } });
    const data = mocks.batch.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ supplierId: "changed-supplier", batchDate: new Date(2026, 11, 14) });
    expect(data.items.create).toHaveLength(2);
    expect(data.items.create[0]).toMatchObject({ itemName: "Edited display name", quantity: 2, manufactureDate: new Date(2026, 11, 1), expireDate: new Date(2028, 11, 1) });
    expect(mocks.dispatch.create.mock.calls[0][0].data.quantity).toBe(2);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("rejects a supplier outside the company before creating the batch", async () => {
    mocks.supplier.findFirst.mockResolvedValue(null);
    await expect(actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", batchName: "Edited batch", supplierId: "foreign", items: [batchRow()], quantity: 3, allocatedQuantity: 5, note: "" })).rejects.toThrow("Supplier not found");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
  it("rejects row locations outside the company", async () => {
    mocks.location.findMany.mockResolvedValue([{ id: "location" }]);
    await expect(actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", batchName: "Edited batch", supplierId: "supplier", quantity: 3, allocatedQuantity: 5, note: "", items: [
      { locationId: "location", itemCode: "SKU1", itemName: "Item", unitPrice: "100", quantity: 2, manufactureDate: "", expireDate: "" },
      { locationId: "foreign", itemCode: "SKU2", itemName: "Item 2", unitPrice: "50", quantity: 1, manufactureDate: "", expireDate: "" },
    ] })).rejects.toThrow("assigned outlet location");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
  it("does not offer prefills for cancelled requests", async () => {
    const request = fixture(); request.status = "CANCELLED";
    mocks.request.findFirst.mockResolvedValue(request);
    await expect(getPriceUpdateBatchDraft(actor(), "request", "task")).rejects.toThrow("no longer active");
  });
});


describe("merchant batch ownership and supplier splits", () => {
  const merchant = () => {
    const a = actor(); a.fullAccess = false;
    a.permissions = { read: false, create: false, manage: false, purchasing: false, stores: false, complete: true };
    return a;
  };
  it("allocates required five as supplier A three then supplier B two, blocking a third", async () => {
    const r = fixture(); r.items[0].tasks[0].dispatches = [];
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.dispatch.create.mockImplementation(async ({ data }) => {
      r.items[0].tasks[0].dispatches.push({ ...data, id: `dispatch-${r.items[0].tasks[0].dispatches.length}`, printedAt: null, sentAt: null });
      return data;
    });
    const save = (supplierId: string, quantity: number, allocatedQuantity: number) => actOnPriceUpdate(merchant(), "request", {
      action: "batch", taskId: "task", note: "", batchName: supplierId, supplierId,
      quantity, allocatedQuantity, items: [batchRow(quantity)],
    });
    await save("supplier-A", 3, 0);
    await save("supplier-B", 2, 3);
    expect(mocks.batch.create.mock.calls.map(([arg]) => arg.data.supplierId)).toEqual(["supplier-A", "supplier-B"]);
    expect(mocks.dispatch.create.mock.calls.map(([arg]) => arg.data.quantity)).toEqual([3, 2]);
    expect(r.items[0].tasks[0].dispatches.reduce((total, d) => total + d.quantity, 0)).toBe(5);
    await expect(save("supplier-C", 1, 5)).rejects.toThrow("No additional stickers");
    expect(mocks.batch.create).toHaveBeenCalledTimes(2);
  });
  it.each(["batch", "prepare"] as const)("rejects stores-only %s before locking", async action => {
    const a = actor(); a.permissions.complete = false;
    await expect(actOnPriceUpdate(a, "request", { action, taskId: "task", note: "adjust", quantity: 8 })).rejects.toThrow("FORBIDDEN");
    expect(mocks.request.updateMany).not.toHaveBeenCalled();
  });
  it.each(["batch", "prepare"] as const)("rejects mixed full-access staff's unassigned %s", async action => {
    const a = actor(); a.permissions.manage = false; a.assignedOutletIds = [];
    await expect(actOnPriceUpdate(a, "request", { action, taskId: "task", note: "adjust", quantity: 8 })).rejects.toThrow("FORBIDDEN");
    expect(mocks.batch.create).not.toHaveBeenCalled(); expect(mocks.task.update).not.toHaveBeenCalled();
  });
  it("checks assigned outlets for batch draft access even with fullAccess", async () => {
    mocks.request.findFirst.mockResolvedValue(fixture());
    const a = actor(); a.permissions.manage = false; a.assignedOutletIds = [];
    await expect(getPriceUpdateBatchDraft(a, "request", "task")).rejects.toThrow("FORBIDDEN");
  });
  it("allows assigned merchants to adjust required quantity", async () => {
    await actOnPriceUpdate(merchant(), "request", { action: "prepare", taskId: "task", quantity: 8, note: "New stock" });
    expect(mocks.task.update).toHaveBeenCalledWith(expect.objectContaining({ data: { requiredQuantity: 8, note: "New stock" } }));
  });
  it.each(["supplier", "items"])("requires manually supplied %s without falling back to request data", async missing => {
    const r = fixture(); r.items[0].tasks[0].dispatches = [];
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    await expect(actOnPriceUpdate(merchant(), "request", {
      action: "batch", taskId: "task", batchName: "Manual batch", note: "", allocatedQuantity: 0, quantity: 3,
      ...(missing === "supplier" ? {} : { supplierId: "supplier" }),
      ...(missing === "items" ? {} : { items: [batchRow()] }),
    })).rejects.toThrow(missing === "supplier" ? "Select a supplier" : "creation page");
    expect(mocks.batch.create).not.toHaveBeenCalled();
  });
});


describe("administrator outlet actions", () => {
  it.each(["admin", "super_admin"])("allows %s to open and create an unassigned outlet batch", async role => {
    const a = actor(); a.context.roleNames = [role]; a.assignedOutletIds = [];
    const r = fixture(); r.items[0].tasks[0].requiredQuantity = 8;
    mocks.request.findFirst.mockResolvedValue(r);
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.location.findFirst.mockResolvedValue({ name: "Outlet A" });
    expect(await getPriceUpdateBatchDraft(a, "request", "task")).toMatchObject({ taskId: "task", quantity: 3 });
    await actOnPriceUpdate(a, "request", { action: "batch", taskId: "task", supplierId: "supplier", batchName: "Admin batch", allocatedQuantity: 5, items: [batchRow()], note: "" });
    expect(mocks.batch.create).toHaveBeenCalledTimes(1);
    expect(mocks.batch.create.mock.calls[0][0].data.companyId).toBe("company-a");
  });
  it.each(["admin", "super_admin"])("allows %s to complete an unassigned outlet task", async role => {
    const a = actor(); a.context.roleNames = [role]; a.assignedOutletIds = [];
    await actOnPriceUpdate(a, "request", { action: "complete", taskId: "task", quantity: 5, note: "" });
    expect(mocks.task.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "COMPLETED", completedById: "user" }) }));
  });
  it("still blocks admin completion quantities exceeding sent stickers", async () => {
    const a = actor(); a.context.roleNames = ["admin"]; a.assignedOutletIds = [];
    mocks.readStock.mockResolvedValue(9);
    await expect(actOnPriceUpdate(a, "request", { action: "complete", taskId: "task", quantity: 6, note: "" })).rejects.toThrow("cannot exceed stickers sent");
    expect(mocks.readStock).not.toHaveBeenCalled();
  });
});


describe("readable request-wide sticker batch names", () => {
  it("includes the shop and full PU ID and counts batches across outlet tasks", async () => {
    const r = fixture();
    r.items[0].tasks[0].requiredQuantity = 8;
    r.items[0].tasks[0].outletName = "Pepiliyana";
    r.items[0].tasks.push({ ...r.items[0].tasks[0], id: "other-task", outletId: "other", dispatches: [...r.items[0].tasks[0].dispatches, ...r.items[0].tasks[0].dispatches] });
    mocks.request.findFirst.mockResolvedValue(r);
    mocks.request.findUniqueOrThrow.mockResolvedValue(r);
    mocks.location.findFirst.mockResolvedValue({ name: "Pepiliyana" });
    expect((await getPriceUpdateBatchDraft(actor(), "request", "task")).batchName).toBe("PU-Pepiliyana-000001-4");
    await actOnPriceUpdate(actor(), "request", { action: "batch", taskId: "task", supplierId: "supplier", batchName: "PU-Pepiliyana-000001-2", allocatedQuantity: 5, items: [batchRow()], note: "" });
    expect(mocks.batch.create.mock.calls[0][0].data.batchName).toBe("PU-Pepiliyana-000001-4");
  });
});
