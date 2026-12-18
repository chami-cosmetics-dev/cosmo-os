import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), vault: vi.fn(), linked: vi.fn(), intercompany: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: m.vault }));
vi.mock("@/lib/grn", () => ({ autoMatchIntercompanyGrn: vi.fn(), tallyPurchaseInvoicePrices: vi.fn() }));
vi.mock("@/lib/erp-payment-entry-owner", () => ({ erpDocumentOwner: vi.fn() }));
vi.mock("@/lib/osf/erp-purchases", () => ({ isIntercompanyPurchaseSupplier: m.intercompany }));
vi.mock("@/lib/grn-linked-invoices", () => ({ grnInvoiceReceiptKey: () => "receipt", loadGrnLinkedInvoiceKeys: m.linked }));
vi.mock("@/lib/rbac", () => ({ requirePermission: async () => ({ ok: true }), getCurrentUserContext: async () => ({ user: { id: "actor", companyId: "company" } }) }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  companyLocation: { findMany: async () => [] },
  grnPurchaseReceipt: { findUnique: m.find, update: m.update },
  grnBackfillPurchaseReceipt: { findUnique: m.find, update: m.update },
  grnMarginApproval: { count: m.count }, grnPaymentApproval: { count: m.count },
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ grnPurchaseReceipt: { update: m.update } }),
} }));
import { POST } from "@/app/api/admin/purchasing/grn/purchase-receipts/[name]/mark/route";
const row = { docstatus: 1, supplier: "supplier", supplierName: null, handoverAt: null, handoverReceivedAt: null, valuedAt: null, valuationConfirmedAt: new Date(), requiresValuationConfirmation: true, receivedAt: null };
const send = (isBackfill: boolean, action = "mark", field = "receivedAt") => POST(new NextRequest("https://app.test/mark", { method: "POST", body: JSON.stringify({ isBackfill, action, field }) }), { params: Promise.resolve({ name: "PR-1" }) });
beforeEach(() => { vi.resetAllMocks(); m.find.mockResolvedValue(row); m.count.mockResolvedValue(0); m.linked.mockResolvedValue(new Set(["receipt"])); });
describe.each([false, true])("GRN receipt marking (backfill=%s)", (backfill) => {
  it("marks a reviewed Cosmo receipt without removed handover stages", async () => {
    expect((await send(backfill)).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ receivedAt: expect.any(Date), receivedById: "actor" }) }));
  });
  it("blocks an unfinished review", async () => {
    m.find.mockResolvedValue({ ...row, valuationConfirmedAt: null });
    expect((await send(backfill)).status).toBe(409); expect(m.update).not.toHaveBeenCalled();
  });
  it("requires a linked invoice for intercompany receipt marking", async () => {
    m.intercompany.mockReturnValue(true); m.linked.mockResolvedValue(new Set());
    expect((await send(backfill)).status).toBe(409);
    m.linked.mockResolvedValue(new Set(["receipt"])); expect((await send(backfill)).status).toBe(200);
  });
  it("preserves Vault's intermediate verification requirement", async () => {
    m.vault.mockReturnValue(true); expect((await send(backfill)).status).toBe(409);
  });
  it("does not revert receipt marking while downstream approvals exist", async () => {
    m.find.mockResolvedValue({ ...row, receivedAt: new Date() }); m.count.mockResolvedValue(1);
    expect((await send(backfill, "revert")).status).toBe(409); expect(m.update).not.toHaveBeenCalled();
  });
});
