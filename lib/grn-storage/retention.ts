/** A PI remains available through the end of its creation month and two full months. */
export function deletionDateForPurchaseInvoice(creation: Date): Date {
  if (Number.isNaN(creation.getTime())) throw new Error("Invalid Purchase Invoice creation date");
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" })
    .formatToParts(creation);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  // Sri Lanka has a fixed UTC+05:30 offset for the application's retention period.
  return new Date(Date.UTC(year, month + 2, 1) - 330 * 60 * 1000);
}

export function isPurchaseInvoiceRetained(creation: Date, now: Date = new Date()): boolean {
  return deletionDateForPurchaseInvoice(creation).getTime() > now.getTime();
}

export function reminderDateForDeletion(deletion: Date): Date {
  return new Date(deletion.getTime() - 7 * 24 * 60 * 60 * 1000);
}
