import { describe, expect, it, vi } from "vitest";

let vault = true;
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => vault }));

import { itemTrendsPriority, matchesItemTrendsPriority } from "@/lib/item-trends/priority";

describe("Item Trends priority", () => {
  it("reads Vault ERP wording as the Stock Health statuses", () => {
    vault = true;
    expect(itemTrendsPriority("Low priority", null)).toBe("Low");
    expect(itemTrendsPriority("Non Priority", null)).toBe("Low");
    expect(itemTrendsPriority("Top Priority / WS", "Top Priority")).toBe("Top Priority / WS");
    expect(itemTrendsPriority(null, "Newly added")).toBe("Newly Added");
    expect(matchesItemTrendsPriority("Low priority", null, "Low")).toBe(true);
    expect(matchesItemTrendsPriority("Top Priority / WS", "Top Priority", "Top Priority")).toBe(false);
    expect(matchesItemTrendsPriority("Top Priority / WS", null, "Top Priority / WS")).toBe(true);
    expect(matchesItemTrendsPriority("Discontinue", null, "all")).toBe(true);
  });

  it("leaves Cosmo OS comparing the ERP value as written", () => {
    vault = false;
    expect(itemTrendsPriority("Low priority", null)).toBe("Low priority");
    expect(matchesItemTrendsPriority("Low priority", null, "Low")).toBe(false);
    expect(matchesItemTrendsPriority("Top Priority", null, "Top Priority")).toBe(true);
  });
});
