import { describe, expect, it } from "vitest";

import { canSeeTaskReminderCategory } from "@/lib/task-reminder-access";

const CATEGORY = "call_follow_up_mail_failed" as const;

describe("Call Follow-up Mail failed bubble access", () => {
  it("shows for non-admin roles with the card permission", () => {
    expect(
      canSeeTaskReminderCategory({ roleNames: ["ops"], permissionKeys: ["settings.call_follow_up_mail"] }, CATEGORY)
    ).toBe(true);
    expect(
      canSeeTaskReminderCategory({ roleNames: ["manager"], permissionKeys: ["settings.email_templates"] }, CATEGORY)
    ).toBe(true);
  });

  it("never shows for admin / super admin", () => {
    for (const role of ["admin", "super_admin"]) {
      expect(
        canSeeTaskReminderCategory(
          { roleNames: [role], permissionKeys: ["settings.call_follow_up_mail", "settings.email_templates"] },
          CATEGORY
        )
      ).toBe(false);
    }
  });

  it("hides without the card permission", () => {
    expect(canSeeTaskReminderCategory({ roleNames: ["ops"], permissionKeys: ["settings.manage"] }, CATEGORY)).toBe(
      false
    );
  });
});
