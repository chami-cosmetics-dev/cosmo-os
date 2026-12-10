/** Item Drafting → Dashboard (read-only). Client-safe types. */

import type { ItemDraftingSummary } from "@/lib/discontinued-items/dashboard-summary";

export type ItemDraftingDashboardRow = {
  sku: string;
  commonSku: string;
  productTitle: string | null;
  /** Resolved Product Priority (ERP 1, else ERP 2). */
  priorityStatus: string | null;
  /** ERP Item list "Created On", "YYYY-MM-DD" (the earlier one when in both ERPs). */
  createdDate: string | null;
  /** ERP Item list "Created By" for that Created On: an ERP user, or "Guest". */
  createdBy: string | null;
  /** Every warehouse, every ERP. */
  currentStock: number;
  /** OSF ROP over the ROP columns; null when none is set. */
  rop: number | null;
  maxSaleQty: number | null;
  /** The SKU is on ERP 1's / ERP 2's Item list (the "Present in" columns). */
  inErp1: boolean;
  inErp2: boolean;
  /** Current ERP status, from the same ERP read as the rest of the row ("ERP data read …"). */
  erp1Status: ErpStatus;
  erp2Status: ErpStatus;
  /** The latest cycle's saved ERP 1 / ERP 2 history, for the tooltip. */
  erp1History: ErpCycleHistory;
  erp2History: ErpCycleHistory;
  /** Cycles of this SKU in which at least one ERP was disabled (0 = never). */
  timesDisabled: number;
};

export type ErpStatus = "enabled" | "disabled" | "absent";

export type ErpCycleHistory = {
  disabledDate: string | null;
  disabledBy: string | null;
  /** The Disable click ran in test mode (nothing was changed in that ERP). */
  dryRun: boolean;
  enabledAgainDate: string | null;
};

export const EMPTY_ERP_HISTORY: ErpCycleHistory = {
  disabledDate: null,
  disabledBy: null,
  dryRun: false,
  enabledAgainDate: null,
};

export const ERP_STATUS_LABELS: Record<ErpStatus, string> = {
  enabled: "Enabled",
  disabled: "Disabled",
  absent: "Not in ERP",
};

/** "Present in" mark of one ERP: not on its Item list / Disabled ticked / enabled. */
export function erpStatusOf(inErp: boolean, disabled: boolean | undefined): ErpStatus {
  if (!inErp) return "absent";
  return disabled ? "disabled" : "enabled";
}

/** Tooltip of an ERP mark, from the latest cycle. `fmt` formats an ISO date for display. */
export function erpStatusTooltip(
  status: ErpStatus,
  history: ErpCycleHistory,
  fmt: (iso: string) => string,
): string {
  if (status === "absent") return "Not in this ERP";
  const clicked = history.disabledDate && !history.dryRun;
  const disabledText = clicked ? `${fmt(history.disabledDate!)} by ${history.disabledBy ?? "-"}` : null;
  if (status === "disabled") {
    return disabledText ? `Disabled ${disabledText}` : "Disabled in the ERP (not through Item Drafting)";
  }
  if (history.enabledAgainDate) {
    return `Enabled again ${fmt(history.enabledAgainDate)}${disabledText ? ` (disabled ${disabledText})` : ""}`;
  }
  if (disabledText) return `Enabled in the ERP. Disabled ${disabledText}; enabled-again date not recorded yet`;
  return "Enabled";
}

/** ERPNext's "Created By" for items made without a logged-in user (e.g. by an integration). */
export function isGuestCreated(createdBy: string | null): boolean {
  return (createdBy ?? "").trim().toLowerCase() === "guest";
}

export type ItemDraftingDashboardData = {
  rows: ItemDraftingDashboardRow[];
  /** Doughnut / count-card numbers (same items as Purchasing Approval, saved statuses). */
  summary: ItemDraftingSummary;
  /** Lines on the one-month hold (Phase C), soonest hold end first. Dates are ISO strings. */
  held: Array<{ sku: string; productTitle: string | null; stockoutDate: string | null; holdUntil: string | null }>;
  /** When the ERP Items + stock were read. */
  fetchedAt: string;
};
