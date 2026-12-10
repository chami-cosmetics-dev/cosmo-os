import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { employeeProfile: { findFirst } } }));

import { resolveOwnOrHeadMerchantId } from "@/lib/merchant-intern";

describe("resolveOwnOrHeadMerchantId", () => {
  beforeEach(() => findFirst.mockResolvedValue({ userId: "head" }));

  it("lets an intern open their head merchant only", async () => {
    expect(await resolveOwnOrHeadMerchantId("head", "intern", "c1")).toBe("head");
    expect(await resolveOwnOrHeadMerchantId("someone", "intern", "c1")).toBe("intern");
    expect(await resolveOwnOrHeadMerchantId(undefined, "intern", "c1")).toBe("intern");
  });

  it("keeps non-interns on their own data", async () => {
    findFirst.mockResolvedValue(null);
    expect(await resolveOwnOrHeadMerchantId("head", "me", "c1")).toBe("me");
  });
});
