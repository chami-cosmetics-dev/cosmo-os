import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

type GrnStageReadiness = {
  handoverAt: Date | string | null;
  valuedAt: Date | string | null;
  valuationConfirmedAt: Date | string | null;
  requiresValuationConfirmation: boolean;
  receivedAt: Date | string | null;
  hasLinkedPurchaseInvoice?: boolean;
};

/** Mutually exclusive Cosmo review categories; issues are a separate overlay. */
export function getCosmoGrnReviewStatus(row: GrnStageReadiness, isIntercompanySupplier = false): "pricing_review" | "completed" {
  if (isIntercompanySupplier) return row.hasLinkedPurchaseInvoice ? "completed" : "pricing_review";
  if (row.requiresValuationConfirmation && !isIntercompanySupplier) {
    return row.valuationConfirmedAt ? "completed" : "pricing_review";
  }
  return row.valuedAt ? "completed" : "pricing_review";
}

/** Whether a GRN may proceed to margin and payment stages. */
export function isGrnReadyForDownstream(row: GrnStageReadiness, isIntercompanySupplier = false): boolean {
  if (isVaultOsDeployment()) return Boolean(row.receivedAt);
  return getCosmoGrnReviewStatus(row, isIntercompanySupplier) === "completed";
}
