import { beforeEach, describe, expect, it, vi } from "vitest";

import { segmentsOf } from "@/lib/discontinued-items/dashboard-summary";
import { parseExcludedSkus } from "@/lib/stock-health/calc";

/** Shopify Draft items on the Excluded SKUs list are closed by the system, not drafted. */

const { db } = vi.hoisted(() => ({
  db: {
    items: [] as Array<{ id: string; sku: string; stage: string; draftClickedBy?: string | null }>,
    update: null as null | { where: unknown; data: Record<string, unknown> },
  },
}));

vi.mock("@/lib/stock-health/weekly-summary", () => ({
  loadExcludedSkus: vi.fn(async () => parseExcludedSkus(["TEST", "BU0*"], ["BU099"])),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    company: { findFirst: vi.fn(async () => ({ id: "co1" })) },
    discontinuedItem: {
      findMany: vi.fn(async () => db.items.filter((i) => i.stage === "SHOPIFY_DRAFT")),
      updateMany: vi.fn(async (args: { where: { id: { in: string[] } }; data: Record<string, unknown> }) => {
        db.update = args;
        return { count: args.where.id.in.length };
      }),
    },
  },
}));

beforeEach(() => {
  db.update = null;
  db.items = [
    { id: "a", sku: "TEST_1", stage: "SHOPIFY_DRAFT" },
    { id: "b", sku: "BU012_1", stage: "SHOPIFY_DRAFT" },
    { id: "c", sku: "BU099_1", stage: "SHOPIFY_DRAFT" }, // counted anyway
    { id: "d", sku: "ABC_1", stage: "SHOPIFY_DRAFT" },
  ];
});

describe("closeExcludedDraftItems", () => {
  it("closes only the excluded ones, with the remark and the date", async () => {
    const { closeExcludedDraftItems } = await import("@/lib/discontinued-items/excluded-close.server");
    const now = new Date("2026-12-01T05:00:00Z");
    expect(await closeExcludedDraftItems({ now })).toBe(2);
    expect(db.update?.where).toEqual({ id: { in: ["a", "b"] }, stage: "SHOPIFY_DRAFT" });
    expect(db.update?.data).toMatchObject({
      stage: "DONE",
      doneDate: now,
      draftClickedDate: now,
      draftClickedBy: "Item present in Excluded SKU list",
      verification: null,
    });
  });

  it("does nothing when none is excluded", async () => {
    db.items = [{ id: "d", sku: "ABC_1", stage: "SHOPIFY_DRAFT" }];
    const { closeExcludedDraftItems } = await import("@/lib/discontinued-items/excluded-close.server");
    expect(await closeExcludedDraftItems()).toBe(0);
    expect(db.update).toBeNull();
  });
});

describe("Dashboard", () => {
  it("counts closed excluded items as Excluded SKU, not Completed, and not for Active Again", () => {
    const s = segmentsOf({
      stage: "DONE",
      presentIn: "BOTH",
      erp1Done: true,
      erp2Done: true,
      draftClicked: true,
      verification: null,
      madeActiveAgain: false,
      checkFailed: false,
      closedExcluded: true,
    });
    expect(s).toEqual({ purchasing: "approved", shopify: "excluded", after: null });
  });
});
