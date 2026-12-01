import { describe, expect, it } from "vitest"

import { formatDumpContactCsvFields } from "@/lib/reports/order-dump"

describe("formatDumpContactCsvFields", () => {
  it("uses purchaseLastOrderAt when lastPurchaseAt is null", () => {
    const fields = formatDumpContactCsvFields({
      lastPurchaseAt: null,
      purchaseLastOrderAt: new Date("2026-11-28T10:19:15.000Z"),
      assignedMerchant: "DM - General",
    })
    expect(fields.lastPurchaseDate).toBe("2026-11-28")
    expect(fields.allocatedMerchant).toContain("DM - General")
  })

  it("keeps the later of lastPurchaseAt and purchaseLastOrderAt", () => {
    const fields = formatDumpContactCsvFields({
      lastPurchaseAt: new Date("2026-01-01T00:00:00.000Z"),
      purchaseLastOrderAt: new Date("2026-11-28T10:19:15.000Z"),
    })
    expect(fields.lastPurchaseDate).toBe("2026-11-28")
  })
})
