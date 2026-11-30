import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { syncGrnStorageInvoiceCore } from "@/lib/grn-storage/sync-core";

const invoice = {
  erpCompany: "Test Company", invoiceId: "PI-RETURN-1", supplierId: "SUP-1",
  creation: "2026-11-25 10:00:00", postingDate: "2026-11-25",
};

describe("GRN Storage PI return exclusion", () => {
  it.each([
    { isReturn: 1 },
    { isReturn: true },
    { returnAgainst: "PI-ORIGINAL-1" },
  ])("does not access storage for a return invoice (%j)", async (returnFields) => {
    // Any database access would fail; return invoices must exit before it.
    await expect(syncGrnStorageInvoiceCore({} as PrismaClient, { ...invoice, ...returnFields }))
      .resolves.toBeUndefined();
  });
});
