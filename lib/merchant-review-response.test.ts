import { describe, expect, it } from "vitest";
import { readMerchantReviewResponse } from "./merchant-review-response";

describe("Merchant Reviews API responses", () => {
  it("reads successful JSON responses", async () => {
    const data = { order: { id: "order" }, review: null };
    expect(await readMerchantReviewResponse(Response.json(data))).toEqual(data);
  });

  it("preserves API error messages for the caller", async () => {
    expect(await readMerchantReviewResponse(Response.json({ error: "Order not found" }, { status: 404 })))
      .toEqual({ error: "Order not found" });
  });

  it("reports an HTML 404 without a JSON parsing error or HTML disclosure", async () => {
    const response = new Response("<!DOCTYPE html><html>Not found</html>", { status: 404, headers: { "content-type": "text/html" } });
    await expect(readMerchantReviewResponse(response)).rejects.toThrow("The review request failed (HTTP 404). Please reload and try again.");
  });

  it("handles an HTML sign-in redirect", async () => {
    const response = new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } });
    Object.defineProperty(response, "redirected", { value: true });
    await expect(readMerchantReviewResponse(response)).rejects.toThrow("Reload the page and sign in again");
  });

  it.each(["not-json", "null", "[]", '"text"'])("handles malformed or unexpected JSON: %s", async (body) => {
    const response = new Response(body, { headers: { "content-type": "application/json" } });
    await expect(readMerchantReviewResponse(response)).rejects.toThrow("The review service returned an unexpected response");
  });
});
