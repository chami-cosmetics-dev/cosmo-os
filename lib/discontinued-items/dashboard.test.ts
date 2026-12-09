import { describe, expect, it } from "vitest";

import { EMPTY_ERP_HISTORY, erpStatusOf, erpStatusTooltip } from "@/lib/discontinued-items/dashboard";

const fmt = (iso: string) => iso.slice(0, 10);

describe("Present in marks", () => {
  it("status from presence + the ERP Disabled flag", () => {
    expect(erpStatusOf(false, true)).toBe("absent");
    expect(erpStatusOf(true, true)).toBe("disabled");
    expect(erpStatusOf(true, false)).toBe("enabled");
    expect(erpStatusOf(true, undefined)).toBe("enabled");
  });

  it("tooltip: disabled through Item Drafting, or directly in the ERP", () => {
    const h = { ...EMPTY_ERP_HISTORY, disabledDate: "2026-12-03T05:00:00.000Z", disabledBy: "Nimal" };
    expect(erpStatusTooltip("disabled", h, fmt)).toBe("Disabled 2026-12-03 by Nimal");
    expect(erpStatusTooltip("disabled", EMPTY_ERP_HISTORY, fmt)).toBe("Disabled in the ERP (not through Item Drafting)");
    // A test (dry-run) click never disabled anything.
    expect(erpStatusTooltip("disabled", { ...h, dryRun: true }, fmt)).toBe(
      "Disabled in the ERP (not through Item Drafting)",
    );
  });

  it("tooltip: enabled again, or enabled before the nightly check recorded it", () => {
    const h = { ...EMPTY_ERP_HISTORY, disabledDate: "2026-12-03T05:00:00.000Z", disabledBy: "Nimal" };
    expect(erpStatusTooltip("enabled", { ...h, enabledAgainDate: "2026-12-09T19:30:00.000Z" }, fmt)).toBe(
      "Enabled again 2026-12-09 (disabled 2026-12-03 by Nimal)",
    );
    expect(erpStatusTooltip("enabled", h, fmt)).toBe(
      "Enabled in the ERP. Disabled 2026-12-03 by Nimal; enabled-again date not recorded yet",
    );
    expect(erpStatusTooltip("enabled", EMPTY_ERP_HISTORY, fmt)).toBe("Enabled");
    expect(erpStatusTooltip("absent", h, fmt)).toBe("Not in this ERP");
  });
});
