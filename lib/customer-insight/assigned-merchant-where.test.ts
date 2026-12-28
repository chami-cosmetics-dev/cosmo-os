import { describe, expect, it } from "vitest";

import { matchStoredAssignedMerchantLabels } from "@/lib/customer-insight/assigned-merchant-where";

describe("matchStoredAssignedMerchantLabels", () => {
  it("keeps every stored casing for the same merchant label", () => {
    expect(
      matchStoredAssignedMerchantLabels(
        ["Ridmi", "ridmi", "Sachini", "MER103"],
        ["RIDMI"],
      ),
    ).toEqual(["Ridmi", "ridmi"]);
  });

  it("matches alias labels without collapsing different merchants", () => {
    expect(
      matchStoredAssignedMerchantLabels(
        ["Sanda/semini", "Semini", "MER103", "Ishadi"],
        ["sanda/semini", "Semini", "MER103"],
      ),
    ).toEqual(["Sanda/semini", "Semini", "MER103"]);
  });

  it("returns no labels when nothing stored matches", () => {
    expect(matchStoredAssignedMerchantLabels(["Ishadi"], ["Ridmi"])).toEqual([]);
  });
});
