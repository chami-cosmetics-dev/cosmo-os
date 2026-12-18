import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ live: vi.fn(), backfill: vi.fn(), vault: vi.fn(() => false) }));
vi.mock("@/lib/prisma", () => ({ prisma: { grnPurchaseInvoice: { findMany: mocks.live }, grnBackfillPurchaseInvoice: { findMany: mocks.backfill } } }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
import { grnInvoiceReceiptKey, loadGrnLinkedInvoiceKeys } from "@/lib/grn-linked-invoices";

describe("GRN linked purchase invoices", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.vault.mockReturnValue(false); mocks.live.mockResolvedValue([]); mocks.backfill.mockResolvedValue([]); });
  it("resolves header and item links within the correct company and source", async () => {
    const receipt = { companyId: "a", name: "PR-1", isBackfill: false };
    mocks.live.mockResolvedValue([{ companyId: "a", purchaseReceiptName: null, items: [{ purchaseReceipt: "PR-1" }] }]);
    const keys = await loadGrnLinkedInvoiceKeys([receipt, { ...receipt, companyId: "b" }, { ...receipt, isBackfill: true }]);
    expect([...keys]).toEqual([grnInvoiceReceiptKey(receipt)]);
    expect(mocks.live.mock.calls[0][0].where).toMatchObject({ deletedAt: null, docstatus: { not: 2 }, AND: [{ OR: [{ isReturn: 0 }, { isReturn: null }] }] });
    mocks.backfill.mockResolvedValue([{ companyId: "a", purchaseReceiptName: "PR-1", items: [] }]);
    expect(await loadGrnLinkedInvoiceKeys([{ ...receipt, isBackfill: true }])).toEqual(new Set([grnInvoiceReceiptKey({ ...receipt, isBackfill: true })]));
  });
  it("does not query invoices for Vault", async () => {
    mocks.vault.mockReturnValue(true);
    expect(await loadGrnLinkedInvoiceKeys([{ companyId: "a", name: "PR-1", isBackfill: false }])).toEqual(new Set());
    expect(mocks.live).not.toHaveBeenCalled();
  });
});
