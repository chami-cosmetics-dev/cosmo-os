import { beforeEach, describe, expect, it, vi } from "vitest";

const deployment = vi.hoisted(() => ({ vault: vi.fn(() => false) }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: deployment.vault }));

import { isGrnReadyForDownstream, isGrnReadyForReceipt } from "@/lib/grn-stage-readiness";

const complete = {
  handoverAt: new Date("2026-12-01"),
  valuedAt: new Date("2026-12-02"),
  valuationConfirmedAt: new Date("2026-12-03"),
  requiresValuationConfirmation: true,
  receivedAt: null,
};

describe("GRN downstream readiness", () => {
  beforeEach(() => deployment.vault.mockReturnValue(false));

  it("allows final Cosmo receipt marking after valuation and pricing review without intermediate receive", () => {
    expect(isGrnReadyForReceipt(complete)).toBe(true);
    expect(isGrnReadyForReceipt({ ...complete, valuationConfirmedAt: null })).toBe(false);
    expect(isGrnReadyForReceipt({ ...complete, valuedAt: null })).toBe(false);
    expect(isGrnReadyForDownstream(complete)).toBe(false);
    expect(isGrnReadyForDownstream({ ...complete, receivedAt: new Date("2026-12-04") })).toBe(true);
  });

  it("preserves previously received records even with incomplete legacy stage fields", () => {
    const legacy = { ...complete, handoverAt: null, valuedAt: null, valuationConfirmedAt: null, receivedAt: new Date("2026-09-15") };
    expect(isGrnReadyForReceipt(legacy)).toBe(true);
    expect(isGrnReadyForDownstream(legacy)).toBe(true);
  });

  it("skips pricing review for Cosmo intercompany receipts", () => {
    const unconfirmed = { ...complete, valuationConfirmedAt: null };
    expect(isGrnReadyForReceipt(unconfirmed, true)).toBe(true);
    expect(isGrnReadyForReceipt({ ...unconfirmed, handoverAt: null }, true)).toBe(false);
    expect(isGrnReadyForReceipt({ ...unconfirmed, valuedAt: null }, true)).toBe(false);
  });

  it("keeps Vault gated by GRN receipt", () => {
    deployment.vault.mockReturnValue(true);
    expect(isGrnReadyForDownstream(complete)).toBe(false);
    expect(isGrnReadyForDownstream({ ...complete, receivedAt: new Date("2026-12-04") })).toBe(true);
  });
});
