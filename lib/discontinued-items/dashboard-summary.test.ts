import { describe, expect, it } from "vitest";

import { segmentsOf, summarize, type SummaryInput } from "@/lib/discontinued-items/dashboard-summary";

const base: SummaryInput = {
  stage: "AWAITING_APPROVAL",
  presentIn: "BOTH",
  erp1Done: false,
  erp2Done: false,
  draftClicked: false,
  verification: null,
  madeActiveAgain: false,
  checkFailed: false,
};

const item = (over: Partial<SummaryInput>): SummaryInput => ({ ...base, ...over });

describe("segmentsOf", () => {
  it("purchasing segments from the saved status", () => {
    expect(segmentsOf(item({})).purchasing).toBe("waiting");
    expect(segmentsOf(item({ stage: "PENDING", erp1Done: true })).purchasing).toBe("pending");
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT" })).purchasing).toBe("approved");
    expect(segmentsOf(item({ stage: "DONE", presentIn: "ERP2_ONLY" })).purchasing).toBe("notOnWebsite");
    expect(segmentsOf(item({ stage: "DONE", presentIn: "ERP1_ONLY", verification: "PASS" })).purchasing).toBe("approved");
  });

  it("Shopify Draft only for approved items", () => {
    expect(segmentsOf(item({})).shopify).toBeNull();
    expect(segmentsOf(item({ stage: "DONE", presentIn: "ERP2_ONLY" })).shopify).toBeNull();
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT" })).shopify).toBe("awaitingDraft");
    // Already Draft in Shopify at approval: its own section, then After Drafting like Completed.
    const already = segmentsOf(
      item({ stage: "DONE", presentIn: "ERP1_ONLY", verification: "PASS", alreadyDrafted: true }),
    );
    expect(already.shopify).toBe("alreadyDraft");
    expect(already.after).toEqual(["stillDrafted"]);
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT", draftClicked: true })).shopify).toBe("awaitingCheck");
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT", verification: "FAIL" })).shopify).toBe("mismatch");
    // Re-drafted after a mismatch: waiting for the new check, not still a mismatch.
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT", verification: "FAIL", draftClicked: true })).shopify).toBe(
      "awaitingCheck",
    );
    expect(segmentsOf(item({ stage: "DONE", verification: "PASS" })).shopify).toBe("completed");
  });

  it("After Drafting/Disabling: drafted items, Active Again: Shopify", () => {
    expect(segmentsOf(item({ stage: "SHOPIFY_DRAFT" })).after).toEqual([]);
    expect(segmentsOf(item({ stage: "DONE", verification: "PASS" })).after).toEqual(["stillDrafted"]);
    expect(segmentsOf(item({ stage: "DONE", verification: "PASS", madeActiveAgain: true })).after).toEqual([
      "activeAgainShopify",
    ]);
  });

  it("closed by the nightly ERP check: only Active Again: ERP (both when also active in Shopify)", () => {
    for (const stage of ["PENDING", "SHOPIFY_DRAFT"] as const) {
      expect(segmentsOf(item({ stage, closedEnabledAgain: true }))).toEqual({
        purchasing: null,
        shopify: null,
        after: ["activeAgainErp"],
      });
    }
    // ERP 2 only (Not on Website): never drafted, so never Active Again: Shopify.
    expect(segmentsOf(item({ stage: "DONE", presentIn: "ERP2_ONLY", closedEnabledAgain: true })).after).toEqual([
      "activeAgainErp",
    ]);
    expect(
      segmentsOf(item({ stage: "DONE", verification: "PASS", madeActiveAgain: true, closedEnabledAgain: true })).after,
    ).toEqual(["activeAgainShopify", "activeAgainErp"]);
    // Already drafted, enabled again in ERP, not active in Shopify: ERP only (not Still Drafted).
    expect(
      segmentsOf(item({ stage: "DONE", verification: "PASS", alreadyDrafted: true, closedEnabledAgain: true })).after,
    ).toEqual(["activeAgainErp"]);
  });
});

describe("summarize", () => {
  const items: SummaryInput[] = [
    item({}),
    item({ stage: "PENDING", erp1Done: true }),
    item({ stage: "PENDING", erp2Done: true }),
    item({ stage: "PENDING", erp2Done: true }),
    item({ stage: "DONE", presentIn: "ERP2_ONLY", erp2Done: true }),
    item({ stage: "SHOPIFY_DRAFT" }),
    item({ stage: "SHOPIFY_DRAFT", draftClicked: true, checkFailed: true }),
    item({ stage: "SHOPIFY_DRAFT", verification: "FAIL" }),
    item({ stage: "DONE", verification: "PASS" }),
    item({ stage: "DONE", verification: "PASS", madeActiveAgain: true }),
    item({ stage: "DONE", verification: "PASS", alreadyDrafted: true }),
  ];
  const s = summarize(items);
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

  it("each item counted once per doughnut, doughnuts chain", () => {
    expect(sum(s.purchasing)).toBe(items.length);
    expect(sum(s.shopify)).toBe(s.purchasing.approved);
    expect(sum(s.after)).toBe(s.shopify.completed + s.shopify.alreadyDraft);
    expect(s.afterItems).toBe(sum(s.after));
  });

  it("counts and splits", () => {
    expect(s.purchasing).toEqual({ waiting: 1, pending: 3, approved: 6, notOnWebsite: 1 });
    expect([s.pendingErp1Left, s.pendingErp2Left]).toEqual([2, 1]);
    expect(s.shopify).toEqual({ awaitingDraft: 1, alreadyDraft: 1, awaitingCheck: 1, mismatch: 1, completed: 2, excluded: 0 });
    expect(s.checkFailed).toBe(1);
    expect(s.after).toEqual({ stillDrafted: 2, activeAgainShopify: 1, activeAgainErp: 0 });
  });

  it("closed lines leave Purchasing / Shopify Draft; the centre counts unique items; held only on the card", () => {
    const withClosed = summarize(
      [
        ...items,
        item({ stage: "PENDING", erp1Done: true, closedEnabledAgain: true }),
        item({ stage: "DONE", verification: "PASS", madeActiveAgain: true, closedEnabledAgain: true }),
      ],
      5,
    );
    expect(sum(withClosed.purchasing)).toBe(items.length);
    expect(sum(withClosed.shopify)).toBe(withClosed.purchasing.approved);
    expect(withClosed.after).toEqual({ stillDrafted: 2, activeAgainShopify: 2, activeAgainErp: 2 });
    expect(withClosed.afterItems).toBe(5); // 2 + 1 + (1 ERP only) + (1 in both, once)
    expect(withClosed.onHold).toBe(5);
  });
});
