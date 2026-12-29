import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx-js-style";
import { fetchReturnCredits, groupLines, payableInvoiceLines } from "./supplier-payables";
import { buildSupplierPayablesEmailPreview, buildSupplierPayablesEmailWorkbook } from "./supplier-payables-email";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

it("keeps ERP invoice balances when the supplier has a separate return credit", () => {
  const base = { party: "OUT0084", voucher_type: "Purchase Invoice" };
  const lines = payableInvoiceLines([
    { ...base, voucher_no: "PI600-000658", invoiced: 100000, outstanding: 100000 },
    { ...base, voucher_no: "PI600-001262", outstanding: -127800 },
    { ...base, voucher_no: "partial", invoiced: 50000, credit_note: 20000, outstanding: 30000 },
    { ...base, voucher_no: "settled", invoiced: 40000, outstanding: 0 },
    { ...base, voucher_type: "Payment Entry", voucher_no: "advance", outstanding: -10000 },
  ], [], "Cosmetics.lk", "2026-12-28");

  expect(lines.map(({ poNumber, outstanding, total }) => [poNumber, outstanding, total])).toEqual([
    ["PI600-000658", 100000, 100000],
    ["partial", 30000, 30000],
  ]);
});

it("subtracts only open return credits at supplier level and retains credit-only suppliers", async () => {
  const base = { party: "A", voucher_type: "Purchase Invoice", currency: "LKR" };
  const rows = [
    { ...base, voucher_no: "invoice", invoiced: 100000, outstanding: 100000 },
    { ...base, voucher_no: "return", invoiced: -127800, outstanding: -27000 },
    { ...base, voucher_no: "applied-return", outstanding: 0 },
    { ...base, voucher_no: "overpaid-invoice", outstanding: -500 },
    { ...base, voucher_type: "Payment Entry", voucher_no: "advance", outstanding: -1000 },
    { ...base, party: "B", voucher_no: "another-return", outstanding: -50 },
  ];
  const fetchMock = vi.fn(async (url: string) => {
    const filters = JSON.parse(new URL(url).searchParams.get("filters")!);
    expect(filters).toEqual([["company", "=", "Cosmetics.lk"], ["is_return", "=", 1],
      ["name", "in", ["return", "overpaid-invoice", "another-return"]]]);
    return Response.json({ data: [{ name: "return" }, { name: "another-return" }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  try {
    const credits = await fetchReturnCredits(rows, [], "Cosmetics.lk", { baseUrl: "https://erp.test", apiKey: "key", apiSecret: "secret" });
    const invoices = payableInvoiceLines(rows, [], "Cosmetics.lk", "2026-12-28");
    const groups = groupLines([...invoices, ...credits]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(groups.map((g) => [g.supplierId, g.totalOutstanding, g.unallocatedReturnCredits, g.netPayable]))
      .toEqual([["A", 100000, 27000, 73000], ["B", 0, 50, -50]]);
    expect(invoices[0].outstanding).toBe(100000);
    const html = buildSupplierPayablesEmailPreview(groups);
    expect(html).toContain("Unallocated return credits");
    expect(html).toContain("73,000.00");
    const workbook = XLSX.read(buildSupplierPayablesEmailWorkbook(groups), { type: "buffer" });
    const exported = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets.Normal!);
    expect(exported.filter((row) => typeof row["Supplier net payable"] === "number")
      .map((row) => row["Supplier net payable"])).toEqual([73000, -50]);
  } finally {
    vi.unstubAllGlobals();
  }
});
