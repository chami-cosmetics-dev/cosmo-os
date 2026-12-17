import { describe, expect, it } from "vitest";
import type { PriceUpdatePageData, PriceUpdateTaskView, PriceUpdateView } from "./types";
import { canOpenPriceUpdateStickerBatch, priceUpdateRequestsForView, priceUpdateStickerBatchHref, priceUpdateViewTabs } from "./views";

const noPermissions: PriceUpdatePageData["permissions"] = { manage: false, purchasing: false, stores: false, complete: false };
function task(id: string, outletId: string): PriceUpdateTaskView {
  return {
    id, outletId, outletName: outletId, priceList: "Standard Selling", status: "PENDING",
    stockAtSubmission: "5", currentStock: "5", stockError: null, stockCheckedAt: null,
    requiredQuantity: 5, completedQuantity: null, note: null, dispatches: [],
  };
}
function request(): PriceUpdateView {
  return {
    id: "request-1", requestNumber: 1, title: "Price revision", reason: "Supplier revision", status: "ACTIVE",
    outletIds: ["assigned", "other"], createdByName: "Admin", createdAt: "2026-12-15T00:00:00Z", submittedAt: null,
    emailStatus: "FAILED", emailError: "Internal email failure",
    activities: [{ id: "activity", actorName: "Admin", action: "SENT", detail: "Other outlet detail", createdAt: "2026-12-15T00:00:00Z" }],
    items: [
      { id: "item-1", sku: "SKU1", itemName: "Shared product", supplierId: "supplier-1", prices: [], tasks: [task("own-task", "assigned"), task("other-task", "other")] },
      { id: "item-2", sku: "SKU2", itemName: "Other product", supplierId: "supplier-2", prices: [], tasks: [task("other-only", "other")] },
    ],
  };
}

describe("Price Updates team views", () => {
  it.each([
    ["create", "admin", "Admin"], ["purchasing", "purchasing", "Purchasing"],
    ["stores", "stores", "Stores"], ["complete", "merchant", "Merchant"],
  ] as const)("shows only the %s permission's tab", (permission, view, label) => {
    expect(priceUpdateViewTabs({ ...noPermissions, [permission]: true })).toEqual([
      expect.objectContaining({ view, label }),
    ]);
  });

  it("shows every authorized team in workflow order for staff with multiple permissions", () => {
    expect(priceUpdateViewTabs({ ...noPermissions, read: true, stores: true }).map(tab => tab.view)).toEqual(["admin", "purchasing", "stores", "merchant"]);
    expect(priceUpdateViewTabs({ ...noPermissions, manage: true }).map(tab => tab.view)).toEqual(["admin", "purchasing", "stores", "merchant"]);
    expect(priceUpdateViewTabs({ manage: true, purchasing: true, stores: true, complete: true }).map(tab => tab.view))
      .toEqual(["admin", "purchasing", "stores", "merchant"]);
    expect(priceUpdateViewTabs({ ...noPermissions, stores: true, complete: true }).map(tab => tab.view))
      .toEqual(["stores", "merchant"]);
  });

  it("uses Overview only when there are no team permissions", () => {
    expect(priceUpdateViewTabs(noPermissions)).toEqual([
      expect.objectContaining({ view: "overview", label: "Overview" }),
    ]);
  });

  it("filters Merchant items, tasks, outlets and counts even from a full-access response", () => {
    const original = request();
    const [merchant] = priceUpdateRequestsForView([original], "merchant", ["assigned"]);
    expect(merchant.outletIds).toEqual(["assigned"]);
    expect(merchant.items.map(item => item.id)).toEqual(["item-1"]);
    expect(merchant.items.flatMap(item => item.tasks).map(task => task.id)).toEqual(["own-task"]);
    expect(merchant.activities).toEqual([]);
    expect(merchant.emailError).toBeNull();
    expect(original.items.flatMap(item => item.tasks)).toHaveLength(3);
    expect(original.activities).toHaveLength(1);
    expect(original.outletIds).toEqual(["assigned", "other"]);
  });

  it("shows all server-authorized outlet tasks to admins in Merchant without assignments", () => {
    const active = request();
    expect(priceUpdateRequestsForView([active, { ...request(), status: "DRAFT" }], "merchant", [], true)).toEqual([active]);
    expect(priceUpdateRequestsForView([active], "merchant", [], false)).toEqual([]);
  });

  it("does not show requests without assigned tasks or expose drafts in Merchant", () => {
    expect(priceUpdateRequestsForView([request()], "merchant", [])).toEqual([]);
    expect(priceUpdateRequestsForView([request()], "merchant", ["unassigned-id"])).toEqual([]);
    expect(priceUpdateRequestsForView([{ ...request(), status: "DRAFT" }], "merchant", ["assigned"])).toEqual([]);
  });

  it.each(["admin", "overview"] as const)("preserves the server's data scope in %s", (view) => {
    const source = [request(), { ...request(), id: "draft", status: "DRAFT" }];
    expect(priceUpdateRequestsForView(source, view, ["assigned"])).toBe(source);
  });

  it.each(["purchasing", "stores"] as const)("keeps submitted/history requests and all server-authorized outlets in %s", (view) => {
    const active = request();
    const completed = { ...request(), id: "completed", status: "COMPLETED" };
    expect(priceUpdateRequestsForView([active, completed, { ...request(), status: "DRAFT" }], view, ["assigned"]))
      .toEqual([active, completed]);
  });
});

describe("Price Updates sticker batch navigation", () => {
  it("links to prefill with request and task identifiers", () => {
    expect(priceUpdateStickerBatchHref("request-1", "task-1"))
      .toBe("/dashboard/sticker-batch?priceUpdateRequestId=request-1&priceUpdateTaskId=task-1");
    const url = new URL(priceUpdateStickerBatchHref("request&other=1", "task/with space"), "https://example.invalid");
    expect([...url.searchParams.keys()]).toEqual(["priceUpdateRequestId", "priceUpdateTaskId"]);
    expect(url.searchParams.get("priceUpdateRequestId")).toBe("request&other=1");
    expect(url.searchParams.get("priceUpdateTaskId")).toBe("task/with space");
  });

  it("retains busy and price verification disabled conditions", () => {
    expect(canOpenPriceUpdateStickerBatch(task("task", "assigned"), true, "")).toBe(true);
    expect(canOpenPriceUpdateStickerBatch(task("task", "assigned"), false, "")).toBe(false);
    expect(canOpenPriceUpdateStickerBatch(task("task", "assigned"), true, "prepare")).toBe(false);
  });

  it("counts unsent allocations as well as sent batches before allowing another batch", () => {
    const allocated = task("task", "assigned");
    allocated.dispatches = [{ id: "dispatch", batchId: "batch", batchName: "Existing batch", quantity: 5, unitPrice: "100", printedAt: null, sentAt: null }];
    expect(canOpenPriceUpdateStickerBatch(allocated, true, "")).toBe(false);
    allocated.requiredQuantity = 6;
    expect(canOpenPriceUpdateStickerBatch(allocated, true, "")).toBe(true);
    allocated.dispatches[0].sentAt = "2026-12-15T00:00:00Z";
    allocated.requiredQuantity = 4;
    expect(canOpenPriceUpdateStickerBatch(allocated, true, "")).toBe(false);
  });
});
