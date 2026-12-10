import { beforeEach, describe, expect, it, vi } from "vitest";

const deployment = vi.hoisted(() => ({ vault: vi.fn(() => false) }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: deployment.vault }));

import { isGrnReadyForDownstream } from "@/lib/grn-stage-readiness";

const complete = {
  handoverAt: new Date("2026-12-01"),
  valuedAt: new Date("2026-12-02"),
  valuationConfirmedAt: new Date("2026-12-03"),
  requiresValuationConfirmation: true,
  receivedAt: null,
};

describe("GRN downstream readiness", () => {
  beforeEach(() => deployment.vault.mockReturnValue(false));

  it("allows Cosmo after pricing review without a receipt mark", () => {
    expect(isGrnReadyForDownstream(complete)).toBe(true);
    expect(isGrnReadyForDownstream({ ...complete, valuationConfirmedAt: null })).toBe(false);
    expect(isGrnReadyForDownstream({ ...complete, valuedAt: null, receivedAt: new Date("2026-12-04") })).toBe(false);
  });

  it("skips pricing review for Cosmo intercompany receipts", () => {
    const unconfirmed = { ...complete, valuationConfirmedAt: null };
    expect(isGrnReadyForDownstream(unconfirmed, true)).toBe(true);
    expect(isGrnReadyForDownstream({ ...unconfirmed, handoverAt: null }, true)).toBe(false);
    expect(isGrnReadyForDownstream({ ...unconfirmed, valuedAt: null }, true)).toBe(false);
  });

  it("keeps Vault gated by GRN receipt", () => {
    deployment.vault.mockReturnValue(true);
    expect(isGrnReadyForDownstream(complete)).toBe(false);
    expect(isGrnReadyForDownstream({ ...complete, receivedAt: new Date("2026-12-04") })).toBe(true);
  });
});
