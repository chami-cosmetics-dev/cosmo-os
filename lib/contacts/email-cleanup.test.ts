import { describe, expect, it } from "vitest";

import {
  buildSuspectReviewItem,
  collectSuspectMatches,
  emailMatchesReason,
  isInvalidContactEmail,
  matchesCosmeticsPattern,
  matchesSharedMerchantEmail,
} from "@/lib/contacts/email-cleanup";
import { formatRemovedEmailLabel } from "@/lib/contacts/removed-email-label";

describe("email-cleanup helpers", () => {
  describe("isInvalidContactEmail", () => {
    it("returns false for empty or valid emails", () => {
      expect(isInvalidContactEmail("")).toBe(false);
      expect(isInvalidContactEmail("user@example.com")).toBe(false);
    });

    it("returns true for malformed emails", () => {
      expect(isInvalidContactEmail("not-an-email")).toBe(true);
      expect(isInvalidContactEmail("missing-at.com")).toBe(true);
    });
  });

  describe("matchesCosmeticsPattern", () => {
    it("matches cosmetic and cosmatics substrings case-insensitively", () => {
      expect(matchesCosmeticsPattern("cosmetics@example.com")).toBe(true);
      expect(matchesCosmeticsPattern("user@cosmatics.example")).toBe(true);
      expect(matchesCosmeticsPattern("COSMETIC.shop@test")).toBe(true);
      expect(matchesCosmeticsPattern("user@gmail.com")).toBe(false);
    });
  });

  describe("collectSuspectMatches", () => {
    const contact = {
      id: "c1",
      name: "Jane",
      phoneNumber: "0771234567",
      email: "not-an-email",
      emails: [
        { id: "e1", email: "cosmetics@company.com", createdAt: new Date("2024-01-01") },
        { id: "e2", email: "jane@gmail.com", createdAt: new Date("2024-02-01") },
      ],
    };

    it("collects invalid primary and secondary", () => {
      const invalid = collectSuspectMatches(contact, "invalid");
      expect(invalid).toHaveLength(1);
      expect(invalid[0]?.matchedEmail).toBe("not-an-email");

      const withBadSecondary = {
        ...contact,
        email: "jane@gmail.com",
        emails: [{ id: "e3", email: "bad@", createdAt: new Date() }],
      };
      expect(collectSuspectMatches(withBadSecondary, "invalid")).toHaveLength(1);
      expect(collectSuspectMatches(withBadSecondary, "invalid")[0]?.matchedEmail).toBe("bad@");
    });

    it("collects cosmetics on primary or secondary", () => {
      const cosmetics = collectSuspectMatches(contact, "cosmetics_pattern");
      expect(cosmetics.some((m) => m.matchedEmail === "cosmetics@company.com")).toBe(true);
    });

    it("buildSuspectReviewItem returns first match", () => {
      expect(buildSuspectReviewItem(contact, "invalid")?.matchedEmail).toBe("not-an-email");
    });
  });

  describe("matchesSharedMerchantEmail", () => {
    it("matches known company / shared merchant inboxes", () => {
      expect(matchesSharedMerchantEmail("mnktrading24@gmail.com")).toBe(true);
      expect(matchesSharedMerchantEmail("sales@cosmetics.lk")).toBe(true);
      expect(matchesSharedMerchantEmail("customer@gmail.com")).toBe(false);
    });
  });

  describe("emailMatchesReason", () => {
    it("respects reason-specific rules", () => {
      expect(emailMatchesReason("not-an-email", "invalid")).toBe(true);
      expect(emailMatchesReason("cosmetics@x.com", "invalid")).toBe(false);
      expect(emailMatchesReason("cosmetics@x.com", "cosmetics_pattern")).toBe(true);
      expect(emailMatchesReason("mnktrading24@gmail.com", "shared_merchant")).toBe(true);
      expect(emailMatchesReason("customer@gmail.com", "shared_merchant")).toBe(false);
    });
  });

  describe("formatRemovedEmailLabel", () => {
    it("formats admin display strings", () => {
      expect(formatRemovedEmailLabel("invalid", "bad@")).toBe("invalid mail - 'bad@'");
      expect(formatRemovedEmailLabel("cosmetics_pattern", "sales@cosmetics.lk")).toBe(
        "cosmetic mail - 'sales@cosmetics.lk'"
      );
      expect(formatRemovedEmailLabel("shared_merchant", "mnktrading24@gmail.com")).toBe(
        "company mail - 'mnktrading24@gmail.com'"
      );
    });
  });
});
