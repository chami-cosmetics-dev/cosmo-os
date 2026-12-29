import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

type GrnStageReadiness = {
  grnDate?: string | null;
  handoverAt: Date | string | null;
  valuedAt: Date | string | null;
  valuationConfirmedAt: Date | string | null;
  requiresValuationConfirmation: boolean;
  receivedAt: Date | string | null;
  hasLinkedPurchaseInvoice?: boolean;
};

/** Mutually exclusive Cosmo review categories; issues are a separate overlay. */
export function getCosmoGrnReviewStatus(row: GrnStageReadiness, isIntercompanySupplier = false): "pricing_review" | "completed" {
  // Manual-book receipts already marked received have finished pricing review.
  if (row.receivedAt && row.grnDate && Date.parse(row.grnDate) < Date.UTC(2026, 8, 15)) return "completed";
  if (isIntercompanySupplier) return row.hasLinkedPurchaseInvoice ? "completed" : "pricing_review";
  if (row.requiresValuationConfirmation && !isIntercompanySupplier) {
    return row.valuationConfirmedAt ? "completed" : "pricing_review";
  }
  return row.valuedAt ? "completed" : "pricing_review";
}

/** Whether pricing review is complete and the final receipt can be marked. */
export function isGrnReadyForReceipt(row: GrnStageReadiness, isIntercompanySupplier = false): boolean {
  if (row.receivedAt) return true;
  if (isVaultOsDeployment()) return Boolean(row.valuedAt);
  return getCosmoGrnReviewStatus(row, isIntercompanySupplier) === "completed";
}

/** Margin and payment stages require the final manual GRN receipt mark. */
export function isGrnReadyForDownstream(row: GrnStageReadiness, _isIntercompanySupplier = false): boolean {
  void _isIntercompanySupplier; // Retain the shared caller signature; receipt is mandatory for every supplier.
  return Boolean(row.receivedAt);
}
