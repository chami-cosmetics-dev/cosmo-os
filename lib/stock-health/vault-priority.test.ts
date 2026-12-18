import { describe, expect, it, vi } from "vitest";

let vault = true;
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => vault }));

import { stockHealthStatusOf } from "@/lib/stock-health/calc";

describe("stockHealthStatusOf on Vault OS", () => {
  it("reads the Vault ERP wording for Top and Low", () => {
    vault = true;
    expect(stockHealthStatusOf("Top Priority")).toBe("Top");
    expect(stockHealthStatusOf("Top Priority / WS")).toBe("Top Priority / WS");
    expect(stockHealthStatusOf("Low priority")).toBe("Low");
    expect(stockHealthStatusOf("Newly added")).toBe("Newly Added");
    expect(stockHealthStatusOf("Non Priority")).toBe("Low");
  });

  it("leaves Cosmo OS unchanged", () => {
    vault = false;
    expect(stockHealthStatusOf("Top Priority")).toBe("Blank");
    expect(stockHealthStatusOf("Low priority")).toBe("Blank");
    expect(stockHealthStatusOf("Top")).toBe("Top");
  });
});
