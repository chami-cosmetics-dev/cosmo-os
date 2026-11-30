import { describe, expect, it } from "vitest";

import { buildCallFollowUpOverview, emptyCountRow } from "@/lib/call-follow-up-mail/calc";
import {
  buildCallFollowUpComparisonOverviewSections,
  buildCallFollowUpOverviewSections,
} from "@/lib/call-follow-up-mail/mail-html";

const row = (phone: string, category?: string) => ({
  phoneKey: phone,
  phone,
  status: "N/A" as const,
  lastContactedAt: null,
  category,
});

describe("summary sections", () => {
  it("leaves out zero merchants, and ONLINE / SHOP entirely when none remain", () => {
    const sections = buildCallFollowUpOverviewSections(
      buildCallFollowUpOverview({
        merchants: [
          { key: "MER1", name: "Has(MER1)", group: "online", rows: [row("0771")] },
          { key: "MER2", name: "Zero(MER2)", group: "online", rows: [] },
          { key: "Naduni", name: "Naduni", group: "shop", rows: [] },
        ],
        fixedRows: [],
      })
    );
    expect(sections.online).toContain("ONLINE");
    expect(sections.online).toContain("Has(MER1)");
    expect(sections.online).not.toContain("Zero(MER2)");
    expect(sections.shop).toBe("");
    // NOT ALLOCATED is not affected: both rows, even at 0.
    expect(sections.notAllocated).toContain("ERROR NUMBER");
    expect(sections.notAllocated).toContain("Not allocated");
  });

  it("follow-up summary keeps a merchant whose count dropped to 0 (shows the difference)", () => {
    const has = { ...emptyCountRow(), grandTotal: 3 };
    const sections = buildCallFollowUpComparisonOverviewSections(
      {
        online: [
          { name: "Dropped(MER1)", first: has, now: emptyCountRow() },
          { name: "Never(MER2)", first: emptyCountRow(), now: emptyCountRow() },
        ],
        shop: [{ name: "Never(MER3)", first: emptyCountRow(), now: emptyCountRow() }],
        notAllocated: [{ name: "ERROR NUMBER", first: emptyCountRow(), now: emptyCountRow() }],
      },
      "2026-12-01",
      "2026-12-15"
    );
    expect(sections.online).toContain("Dropped(MER1)");
    expect(sections.online).not.toContain("Never(MER2)");
    expect(sections.shop).toBe("");
    expect(sections.notAllocated).toContain("ERROR NUMBER");
  });
});
