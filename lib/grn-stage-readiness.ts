import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

type GrnStageReadiness = {
  handoverAt: Date | string | null;
  valuedAt: Date | string | null;
  valuationConfirmedAt: Date | string | null;
  requiresValuationConfirmation: boolean;
  receivedAt: Date | string | null;
};

/** Whether a GRN may proceed to margin and payment stages. */
export function isGrnReadyForDownstream(row: GrnStageReadiness, isIntercompanySupplier = false): boolean {
  if (isVaultOsDeployment()) return Boolean(row.receivedAt);
  return Boolean(
    row.handoverAt &&
    row.valuedAt &&
    (!row.requiresValuationConfirmation || isIntercompanySupplier || row.valuationConfirmedAt),
  );
}
