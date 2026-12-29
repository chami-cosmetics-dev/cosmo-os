import { beforeEach, describe, expect, it, vi } from "vitest";

const deployment = vi.hoisted(() => ({ vault: vi.fn(() => false) }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: deployment.vault }));

import { getCosmoGrnReviewStatus, isGrnReadyForDownstream, isGrnReadyForReceipt } from "@/lib/grn-stage-readiness";

const complete = {
  handoverAt: new Date("2026-12-01"),
  valuedAt: new Date("2026-12-02"),
  valuationConfirmedAt: new Date("2026-12-03"),
  requiresValuationConfirmation: true,
  receivedAt: null,
};

describe("GRN downstream readiness", () => {
  beforeEach(() => deployment.vault.mockReturnValue(false));

  it("keeps received manual-book receipts complete without a linked invoice", () => {
    const row = { ...complete, grnDate: "2026-09-14T23:59:59Z", receivedAt: complete.valuedAt, hasLinkedPurchaseInvoice: false };
    expect(getCosmoGrnReviewStatus(row, true)).toBe("completed");
    expect(getCosmoGrnReviewStatus({ ...row, receivedAt: null }, true)).toBe("pricing_review");
    expect(getCosmoGrnReviewStatus({ ...row, grnDate: "2026-09-15T00:00:00Z" }, true)).toBe("pricing_review");
  });

  it("allows receipt marking after pricing review without old manual stages", () => {
    expect(isGrnReadyForReceipt(complete)).toBe(true);
    expect(isGrnReadyForReceipt({ ...complete, valuationConfirmedAt: null })).toBe(false);
    expect(isGrnReadyForReceipt({ ...complete, handoverAt: null, valuedAt: null })).toBe(true);
  });

  it("completes intercompany receipts only when a purchase invoice is linked", () => {
    const unconfirmed = { ...complete, valuationConfirmedAt: null, hasLinkedPurchaseInvoice: true };
    expect(isGrnReadyForReceipt(unconfirmed, true)).toBe(true);
    expect(isGrnReadyForReceipt({ ...unconfirmed, handoverAt: null }, true)).toBe(true);
    expect(isGrnReadyForReceipt({ ...unconfirmed, valuedAt: null }, true)).toBe(true);
    expect(isGrnReadyForReceipt({ ...unconfirmed, hasLinkedPurchaseInvoice: false }, true)).toBe(false);
    expect(getCosmoGrnReviewStatus({ ...unconfirmed, hasLinkedPurchaseInvoice: false }, true)).toBe("pricing_review");
  });

  it("keeps Vault gated by GRN receipt", () => {
    deployment.vault.mockReturnValue(true);
    expect(isGrnReadyForDownstream(complete)).toBe(false);
    expect(isGrnReadyForDownstream({ ...complete, receivedAt: new Date("2026-12-04") })).toBe(true);
  });

  it("accounts for every Cosmo receipt in review or completed without overlap", () => {
    const counts = { pricing_review: 0, completed: 0 };
    for (const isIntercompany of [false, true]) {
      for (const requiresValuationConfirmation of [false, true]) {
        for (const valuedAt of [null, complete.valuedAt]) {
          for (const valuationConfirmedAt of [null, complete.valuationConfirmedAt]) {
            const row = { ...complete, handoverAt: null, requiresValuationConfirmation, valuedAt, valuationConfirmedAt };
            const status = getCosmoGrnReviewStatus(row, isIntercompany);
            counts[status]++;
            expect(isGrnReadyForReceipt(row, isIntercompany)).toBe(status === "completed");
            expect(isGrnReadyForDownstream(row, isIntercompany)).toBe(false);
            expect(isGrnReadyForDownstream({ ...row, receivedAt: new Date() }, isIntercompany)).toBe(true);
          }
        }
      }
    }
    expect(counts).toEqual({ pricing_review: 12, completed: 4 });
  });

  it("includes unfinished review-exempt receipts in review without advancing them downstream", () => {
    const row = { ...complete, valuedAt: null, valuationConfirmedAt: null };
    expect(getCosmoGrnReviewStatus(row, true)).toBe("pricing_review");
    expect(getCosmoGrnReviewStatus({ ...row, requiresValuationConfirmation: false })).toBe("pricing_review");
    expect(getCosmoGrnReviewStatus(row)).toBe("pricing_review");
  });
});
