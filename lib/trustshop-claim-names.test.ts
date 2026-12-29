import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { claimCustomerName, claimFirstNamesMatch } from "./trustshop-claim-names";
import { trustShopSubmission } from "./trustshop-merchant-reviews";

describe("Claim identity and reason", () => {
  it("compares first names without case, whitespace or honorific differences", () => {
    expect(claimFirstNamesMatch(" Mrs.  Hiruni Fernando ", "HIRUNI Perera")).toBe(true);
    expect(claimFirstNamesMatch("සචිනි පෙරේරා", "සචිනි සිල්වා")).toBe(true);
    expect(claimFirstNamesMatch("Ann Smith", "Anna Smith")).toBe(false);
    expect(claimFirstNamesMatch("", "")).toBe(false);
    expect(claimFirstNamesMatch("Customer", "")).toBe(false);
  });
  it("uses the saved order customer and does not fall back to an invoice number", () => {
    expect(claimCustomerName({ shippingAddress: { name: "Hiruni Fernando" }, customer: { firstName: "Other", lastName: "Name" } })).toBe("Hiruni Fernando");
    expect(claimCustomerName({ shippingAddress: {}, customer: { firstName: "Hiruni", lastName: "Fernando" } })).toBe("Hiruni Fernando");
    expect(claimCustomerName({ shippingAddress: null })).toBe("");
  });
  it("allows an optional bounded reason", () => {
    const claim = { action: "claim", reviewId: "12", page: 1 };
    expect(trustShopSubmission.safeParse(claim).success).toBe(true);
    for (const reason of ["a".repeat(2001)]) expect(trustShopSubmission.safeParse({ ...claim, reason }).success).toBe(false);
    expect(trustShopSubmission.parse({ ...claim, reason: " Confirmed by customer " })).toMatchObject({ reason: "Confirmed by customer" });
  });
});
