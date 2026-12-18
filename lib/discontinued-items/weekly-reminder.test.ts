import { describe, expect, it } from "vitest";

import {
  hasWeeklyReminderWork,
  weeklyReminderPlain,
  weeklyReminderPlaceholders,
  WEEKLY_REMINDER_MAIL_TEMPLATE,
  type WeeklyReminderCounts,
} from "@/lib/discontinued-items/weekly-reminder";

const counts = (over: Partial<WeeklyReminderCounts> = {}): WeeklyReminderCounts => ({
  waiting: 0,
  pending: 0,
  pendingErp1Left: 0,
  pendingErp2Left: 0,
  shopifyDraft: 0,
  ...over,
});

describe("weekly reminder", () => {
  it("sends when either side has work, not when both are empty", () => {
    expect(hasWeeklyReminderWork(counts())).toBe(false);
    expect(hasWeeklyReminderWork(counts({ waiting: 1 }))).toBe(true);
    expect(hasWeeklyReminderWork(counts({ pending: 2, pendingErp2Left: 2 }))).toBe(true);
    expect(hasWeeklyReminderWork(counts({ shopifyDraft: 3 }))).toBe(true);
  });

  it("lists Waiting and Pending counts and the Shopify Draft count", () => {
    const plain = weeklyReminderPlain(counts({ waiting: 10, pending: 5, pendingErp1Left: 2, pendingErp2Left: 3, shopifyDraft: 4 }));
    expect(plain).toContain("15 items are waiting for a decision.");
    expect(plain).toContain("Waiting (not disabled in any ERP yet) | 10");
    expect(plain).toContain("Pending (disabled in one ERP only) | 5");
    expect(plain).toContain("still to disable in ERP 1 | 2");
    expect(plain).toContain("4 items are approved and waiting to be drafted in Shopify.");
  });

  it("says plainly when one side is empty", () => {
    const onlyShopify = weeklyReminderPlain(counts({ shopifyDraft: 1 }));
    expect(onlyShopify).toContain("No items are waiting for a decision in Purchasing Approval.");
    expect(onlyShopify).toContain("1 item is approved and waiting");
    const onlyPurchasing = weeklyReminderPlain(counts({ waiting: 1 }));
    expect(onlyPurchasing).toContain("1 item is waiting for a decision.");
    expect(onlyPurchasing).toContain("Still nothing to draft right now.".replace("Still", "Shopify Draft: still"));
  });

  it("fills every placeholder the default template uses", () => {
    const values = weeklyReminderPlaceholders(counts({ waiting: 1 }), { reportDate: "2026-12-21" });
    for (const name of ["introHtml", "purchasingHtml", "shopifyHtml", "noteHtml"]) {
      expect(WEEKLY_REMINDER_MAIL_TEMPLATE.bodyHtml).toContain(`{{${name}}}`);
      expect(values[name]).toBeTruthy();
    }
  });
});

describe("skipped Monday note", () => {
  it("names the Monday's date as dd.mm.yyyy", async () => {
    const { dottedDate, weeklyReminderSkippedMessage } = await import("@/lib/discontinued-items/weekly-reminder");
    expect(dottedDate("2026-12-21")).toBe("21.12.2026");
    expect(weeklyReminderSkippedMessage("2026-12-21")).toBe(
      "Purchasing Approval and Shopify Draft both have no pending work, so this Monday's (21.12.2026) reminder mail was not sent.",
    );
  });
});
