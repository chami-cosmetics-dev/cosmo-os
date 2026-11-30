import { describe, expect, it } from "vitest";
import { deletionDateForPurchaseInvoice, isPurchaseInvoiceRetained, reminderDateForDeletion } from "./retention";

describe("GRN Storage monthly retention", () => {
  it("deletes all January invoices at Colombo midnight on April 1", () => {
    for (const day of [1, 8, 15, 25, 31]) {
      expect(deletionDateForPurchaseInvoice(new Date(`2026-01-${String(day).padStart(2, "0")}T12:00:00+05:30`)).toISOString())
        .toBe("2026-03-31T18:30:00.000Z");
    }
  });
  it("handles the year boundary and seven-day reminder", () => {
    const deletion = deletionDateForPurchaseInvoice(new Date("2026-11-25T12:00:00+05:30"));
    expect(deletion.toISOString()).toBe("2027-01-31T18:30:00.000Z");
    expect(reminderDateForDeletion(deletion).toISOString()).toBe("2027-01-24T18:30:00.000Z");
    expect(isPurchaseInvoiceRetained(new Date("2026-11-25T12:00:00+05:30"), deletion)).toBe(false);
  });
  it("uses Colombo month at the UTC boundary", () => {
    expect(deletionDateForPurchaseInvoice(new Date("2026-01-31T20:00:00Z")).toISOString())
      .toBe("2026-04-30T18:30:00.000Z");
  });
});
