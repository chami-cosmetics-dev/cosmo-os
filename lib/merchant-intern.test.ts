import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { employeeProfile: { findMany } } }));

import { resolveOwnOrHeadMerchantId } from "@/lib/merchant-intern";

describe("resolveOwnOrHeadMerchantId", () => {
  beforeEach(() => findMany.mockResolvedValue([{ userId: "head" }, { userId: "head2" }]));

  it("lets an intern open any of their head merchants only", async () => {
    expect(await resolveOwnOrHeadMerchantId("head", "intern", "c1")).toBe("head");
    expect(await resolveOwnOrHeadMerchantId("head2", "intern", "c1")).toBe("head2");
    expect(await resolveOwnOrHeadMerchantId("someone", "intern", "c1")).toBe("intern");
    expect(await resolveOwnOrHeadMerchantId(undefined, "intern", "c1")).toBe("intern");
  });

  it("keeps non-interns on their own data", async () => {
    findMany.mockResolvedValue([]);
    expect(await resolveOwnOrHeadMerchantId("head", "me", "c1")).toBe("me");
  });
});
