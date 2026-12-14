/** Use the saved customer identity, never the editable review form or invoice number. */
export function claimCustomerName(order: { shippingAddress?: unknown; customer?: { firstName: string | null; lastName: string | null } | null }) {
  const shipping = order.shippingAddress;
  if (shipping && typeof shipping === "object") {
    const address = shipping as Record<string, unknown>;
    if (typeof address.name === "string" && address.name.trim()) return address.name.trim();
    const name = [address.first_name, address.last_name].filter((v) => typeof v === "string" && v.trim()).join(" ").trim();
    if (name) return name;
  }
  return [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(" ").trim();
}

export function normalizedReviewFirstName(name: string) {
  const words = name.normalize("NFKC").trim().toLowerCase().split(/\s+/);
  while (words.length && /^(mr|mrs|ms|miss|dr)\.?$/.test(words[0])) words.shift();
  return (words[0] ?? "").replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "");
}

export function claimFirstNamesMatch(customerName: string, reviewerName: string) {
  const customer = normalizedReviewFirstName(customerName);
  return Boolean(customer && customer === normalizedReviewFirstName(reviewerName));
}
