import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

type GrnStageReadiness = {
  handoverAt: Date | string | null;
  valuedAt: Date | string | null;
  valuationConfirmedAt: Date | string | null;
  requiresValuationConfirmation: boolean;
  receivedAt: Date | string | null;
};

/** Whether valuation is complete and the final GRN receipt can be marked. */
export function isGrnReadyForReceipt(row: GrnStageReadiness, isIntercompanySupplier = false): boolean {
  if (row.receivedAt) return true;
  if (isVaultOsDeployment()) return Boolean(row.valuedAt);
  return Boolean(
    row.handoverAt &&
    row.valuedAt &&
    (!row.requiresValuationConfirmation || isIntercompanySupplier || row.valuationConfirmedAt),
  );
}

/** Margin and payment stages require the final manual GRN receipt mark. */
export function isGrnReadyForDownstream(row: GrnStageReadiness, _isIntercompanySupplier = false): boolean {
  return Boolean(row.receivedAt);
}
