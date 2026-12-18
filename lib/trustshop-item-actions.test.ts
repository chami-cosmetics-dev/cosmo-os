import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrustShopItemActions } from "@/components/organisms/trustshop-item-actions";

const props = { orderId: "order", itemId: "item", title: "Product", customerName: "Customer", email: "customer@example.com", disabled: false };

describe("Saved invoice review actions", () => {
  it.each([["submitted", "Reviewed"], ["claimed", "Claimed"], ["pending_approval", "Awaiting claim approval"]])("hides both buttons for a persisted %s review", (status, label) => {
    const html = renderToStaticMarkup(createElement(TrustShopItemActions, { ...props, initialReview: { status, reviewId: "123", claimedBy: "Semini" } }));
    expect(html).toContain(label);
    expect(html).toContain("Semini");
    expect(html).not.toContain("<button");
  });

  it.each([null, { status: "uncertain", reviewId: null }, { status: "submitting", reviewId: null }])("does not falsely label an incomplete item as completed: %j", (initialReview) => {
    const html = renderToStaticMarkup(createElement(TrustShopItemActions, { ...props, initialReview }));
    expect(html).toContain(">Review</button>");
    expect(html).toContain(">Claim</button>");
  });

  it("keeps manual SKU actions available for other products", () => {
    const html = renderToStaticMarkup(createElement(TrustShopItemActions, { ...props, itemId: undefined, initialReview: { status: "claimed", reviewId: "123" } }));
    expect(html).toContain(">Review</button>");
    expect(html).toContain(">Claim</button>");
  });
});
