import { describe, expect, it } from "vitest";

import {
  ERROR_NUMBER_ASSIGNED_MERCHANT,
  ERROR_NUMBER_DISPLAY_LABEL,
  STAFF_SALES_ASSIGNED_MERCHANT,
  STAFF_SALES_DISPLAY_LABEL,
  WHOLESALE_ASSIGNED_MERCHANT,
  WHOLESALE_DISPLAY_LABEL,
  formatAllocationAssigneeLabel,
  isWholesaleAssignedMerchant,
  withStaffSalesAssignee,
  withStaffSalesAssignedMerchant,
} from "@/lib/contacts/staff-sales-allocation";

describe("staff-sales-allocation", () => {
  it("formats fixed buckets as category labels", () => {
    expect(formatAllocationAssigneeLabel(STAFF_SALES_ASSIGNED_MERCHANT)).toBe(
      STAFF_SALES_DISPLAY_LABEL
    );
    expect(formatAllocationAssigneeLabel(ERROR_NUMBER_ASSIGNED_MERCHANT)).toBe(
      ERROR_NUMBER_DISPLAY_LABEL
    );
    expect(formatAllocationAssigneeLabel(WHOLESALE_ASSIGNED_MERCHANT)).toBe(
      WHOLESALE_DISPLAY_LABEL
    );
    expect(formatAllocationAssigneeLabel("WholeSale")).toBe(WHOLESALE_DISPLAY_LABEL);
    expect(formatAllocationAssigneeLabel("MER91")).toBe("MER91");
  });

  it("treats WholeSale aliases as the wholesale bucket", () => {
    expect(isWholesaleAssignedMerchant("WHOLESALE")).toBe(true);
    expect(isWholesaleAssignedMerchant("WholeSale category")).toBe(true);
    expect(isWholesaleAssignedMerchant("Alice")).toBe(false);
  });

  it("prepends staff + error-number + wholesale assignees once", () => {
    const once = withStaffSalesAssignee([{ id: "u1", label: "Alice" }]);
    expect(once.slice(0, 3)).toEqual([
      { id: "staff-sales", label: STAFF_SALES_ASSIGNED_MERCHANT },
      { id: "error-number", label: ERROR_NUMBER_ASSIGNED_MERCHANT },
      { id: "wholesale", label: WHOLESALE_ASSIGNED_MERCHANT },
    ]);
    expect(withStaffSalesAssignee(once)).toEqual(once);
  });

  it("prepends fixed merchant labels once", () => {
    expect(withStaffSalesAssignedMerchant(["MER91"]).slice(0, 3)).toEqual([
      STAFF_SALES_ASSIGNED_MERCHANT,
      ERROR_NUMBER_ASSIGNED_MERCHANT,
      WHOLESALE_ASSIGNED_MERCHANT,
    ]);
    expect(
      withStaffSalesAssignedMerchant([
        STAFF_SALES_ASSIGNED_MERCHANT,
        ERROR_NUMBER_ASSIGNED_MERCHANT,
        WHOLESALE_ASSIGNED_MERCHANT,
        "MER91",
      ])
    ).toEqual([
      STAFF_SALES_ASSIGNED_MERCHANT,
      ERROR_NUMBER_ASSIGNED_MERCHANT,
      WHOLESALE_ASSIGNED_MERCHANT,
      "MER91",
    ]);
  });
});
