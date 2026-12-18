import type { ZodError } from "zod";

/** Share readable validation between local form checks and API responses. */
export function priceUpdateValidation(error: ZodError, inlineFields = true) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path[0] === "outletIds" ? "outletIds" : issue.path.map(String).join(".");
    let message = issue.message;
    if (issue.code !== "custom") {
      const field = issue.path.at(-1);
      if (field === "title") message = "Enter a title (up to 120 characters).";
      else if (field === "reason") message = "Enter a reason (up to 2,000 characters).";
      else if (field === "sku" || field === "itemCode") message = "Enter or select a SKU (up to 120 characters).";
      else if (field === "itemName") message = "Enter an item name (up to 500 characters).";
      else if (field === "supplierId") message = "Select a supplier.";
      else if (field === "locationId") message = "Select a location for every item row.";
      else if (field === "unitPrice") message = "Enter a valid sticker price with at most two decimal places.";
      else if (field === "batchName") message = "Enter a batch name (up to 150 characters).";
      else if (field === "remark" || field === "note") message = "Keep the note or remark within 2,000 characters.";
      else if (field === "quantity" || field === "allocatedQuantity") message = "Enter a valid whole-number quantity.";
      else if (field === "rate") message = "Enter a price greater than zero, up to 999,999,999.";
      else if (issue.path[0] === "outletIds") message = "Select at least one valid outlet (up to 200).";
      else if (field === "prices") message = "Select at least one ERP price list.";
      else if (field === "items") message = "Add between 1 and 50 items.";
      else message = "Check this value and try again.";
    }
    fieldErrors[path || "form"] ??= message;
  }
  const draftFields = error.issues.some(issue => ["title", "reason", "outletIds", "items"].includes(String(issue.path[0])));
  return { error: draftFields && inlineFields ? "Please check the highlighted fields before continuing." : [...new Set(Object.values(fieldErrors))].join(" "), fieldErrors };
}
