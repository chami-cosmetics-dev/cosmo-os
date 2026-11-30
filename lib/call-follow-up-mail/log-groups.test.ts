import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { callFollowUpMailGroupKey } from "@/lib/call-follow-up-mail/log-groups";

const base = {
  runId: "run1",
  merchantKey: "m1",
  mailKind: "first",
  sendingDate: "2026-11-01",
  purchaseMonth: "2026-10",
};

describe("callFollowUpMailGroupKey", () => {
  it("a Resend on a later day groups with the mail it resends (same run)", () => {
    expect(callFollowUpMailGroupKey({ ...base, sendingDate: "2026-11-05" })).toBe(callFollowUpMailGroupKey(base));
  });

  it("first mail vs follow-up, and different merchants, are separate mails", () => {
    expect(callFollowUpMailGroupKey({ ...base, mailKind: "followup" })).not.toBe(callFollowUpMailGroupKey(base));
    expect(callFollowUpMailGroupKey({ ...base, merchantKey: "m2" })).not.toBe(callFollowUpMailGroupKey(base));
  });

  it("rows from before runs existed group by Sending date + month", () => {
    const legacy = { ...base, runId: null };
    expect(callFollowUpMailGroupKey({ ...legacy })).toBe(callFollowUpMailGroupKey(legacy));
    expect(callFollowUpMailGroupKey({ ...legacy, sendingDate: "2026-11-02" })).not.toBe(
      callFollowUpMailGroupKey(legacy),
    );
  });
});
