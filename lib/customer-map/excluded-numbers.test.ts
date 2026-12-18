import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { excludedKeys } from "@/lib/customer-map/excluded-numbers";

describe("excludedKeys", () => {
  it("leaves out contacts in those categories and others holding their numbers", () => {
    const keys = excludedKeys(
      [{ id: "e", phones: ["0711111111"] }],
      [
        { id: "shares", phones: ["+94 71 111 1111"] },
        { id: "other", phones: ["0722222222"] },
      ]
    );
    expect(keys.has("contact:e")).toBe(true);
    expect(keys.has("contact:shares")).toBe(true);
    expect(keys.has("contact:other")).toBe(false);
  });
});
