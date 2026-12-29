import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildGrnPendingReportSnapshot } from "./grn-pending-email";

const mocks = vi.hoisted(() => ({ data: vi.fn() }));
vi.mock("@/lib/grn-page-data", () => ({ loadGrnPageData: mocks.data }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  company: { findUnique: async () => ({ id: "cosmo", name: "Cosmetics.lk" }) },
  emailTemplate: { findUnique: async () => null },
} }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => false }));

const receipt = {
  name: "PR-1", docstatus: 1, isCancelled: false, supplier: "Domestic",
  isIntercompanySupplier: false, tallyIssues: [], tallyIssueItems: [], items: [],
  adjustmentNos: [], purchaseInvoices: [], supplierStockReturnPurchaseInvoices: [],
  tallyStatus: "not_linked", grnDate: "2026-12-01",
};

describe("daily GRN issues", () => {
  it("counts receipts once, reports each issue category and includes the reasons in Excel", async () => {
    const invoiceItem = { itemCode: "SKU", purchaseReceipt: "PR-1", qty: 2, amount: 100 };
    mocks.data.mockResolvedValue({
      intercompanySuppliers: [{ supplier: "OUT" }],
      purchaseReceipts: [
        { ...receipt, adjustmentNo: "SSR-1", adjustmentNos: ["SSR-1"], tallyIssues: [{ itemCode: "SKU" }],
          purchaseInvoices: [{ name: "PI-1", items: [invoiceItem] }],
          supplierStockReturnPurchaseInvoices: [{ name: "PI-2", supplierStockReturnName: "SSR-1",
            items: [{ ...invoiceItem, supplierStockReturn: "SSR-1", qty: -2, amount: -80 }] }] },
        { ...receipt, name: "PR-2", supplier: "OUT020" },
        { ...receipt, name: "PR-3" },
        { ...receipt, name: "PR-cancelled", supplier: "OUT020", isCancelled: true },
        { ...receipt, name: "PR-paid", supplier: "OUT020", receivedAt: "2026-12-02", paymentApprovedAt: "2026-12-03" },
      ],
      supplierStockReturns: [{ name: "SSR-1", purchaseReceiptNames: ["PR-1"], items: [] }],
    });
    const report = await buildGrnPendingReportSnapshot("cosmo", "2026-12-29");
    expect(report.summary).toMatchObject({ pendingTotal: 3, issueCount: 2,
      issueCounts: { "Item quantity mismatch": 1, "Price mismatch": 1, "Missing intercompany SSR": 1 } });
    expect(report.htmlBody).toContain("2 pending GRNs have one or more issues.");
    expect(report.plainBody).toContain("Price mismatch: 1");
    const sheet = XLSX.read(report.attachment.buffer).Sheets["Pending GRN"];
    expect(XLSX.utils.sheet_to_json(sheet)).toContainEqual(expect.objectContaining({
      "PR No": "PR-1", Issues: "Item quantity mismatch, Price mismatch",
    }));
  });

  it("shows an explicit zero when no pending receipt has an issue", async () => {
    mocks.data.mockResolvedValue({ intercompanySuppliers: [], supplierStockReturns: [], purchaseReceipts: [receipt] });
    const report = await buildGrnPendingReportSnapshot("cosmo", "2026-12-29");
    expect(report.htmlBody).toContain("No pending GRNs have issues.");
    expect(report.summary.pendingTotal).toBe(1);
  });
});
