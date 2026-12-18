import type { PriceUpdatePageData, PriceUpdateTaskView, PriceUpdateView } from "./types";

export type PriceUpdateTeamView = "admin" | "purchasing" | "stores" | "merchant" | "overview";
const TEAM_TABS = [
  { view: "admin", permission: "manage", label: "Admin", description: "Create requests and monitor progress" },
  { view: "purchasing", permission: "purchasing", label: "Purchasing", description: "Update and verify ERP prices" },
  { view: "stores", permission: "stores", label: "Stores", description: "Print and send sticker batches" },
  { view: "merchant", permission: "complete", label: "Merchant", description: "Create batches and complete your assigned outlet tasks" },
] as const;

export function priceUpdateViewTabs(permissions: PriceUpdatePageData["permissions"]): Array<{
  view: PriceUpdateTeamView; label: string; description: string;
}> {
  const tabs = TEAM_TABS.filter((tab) => permissions.read || permissions.manage || permissions[tab.permission] || (tab.view === "admin" && permissions.create));
  return tabs.length ? tabs : [{ view: "overview", label: "Overview", description: "View request progress" }];
}

/** Presentation scope only; the API remains responsible for authorization. */
export function priceUpdateRequestsForView(
  requests: PriceUpdateView[], view: PriceUpdateTeamView, assignedOutletIds: string[], adminMerchantView = false,
): PriceUpdateView[] {
  if (view === "admin" || view === "overview") return requests;
  const submitted = requests.filter((request) => request.status !== "DRAFT");
  if (view !== "merchant" || adminMerchantView) return submitted;
  const assigned = new Set(assignedOutletIds);
  return submitted.map((request) => ({
    ...request,
    outletIds: request.outletIds.filter((id) => assigned.has(id)),
    activities: [],
    emailError: null,
    items: request.items.map((item) => ({
      ...item, tasks: item.tasks.filter((task) => assigned.has(task.outletId)),
    })).filter((item) => item.tasks.length > 0),
  })).filter((request) => request.items.length > 0);
}

export function priceUpdateStickerBatchHref(requestId: string, taskId: string): string {
  return `/dashboard/sticker-batch?priceUpdateRequestId=${encodeURIComponent(requestId)}&priceUpdateTaskId=${encodeURIComponent(taskId)}`;
}

export function canOpenPriceUpdateStickerBatch(task: PriceUpdateTaskView, verified: boolean, busy: string): boolean {
  return !busy && verified && task.requiredQuantity > task.dispatches.reduce((sum, dispatch) => sum + dispatch.quantity, 0);
}
