import { describe, expect, it } from "vitest";

import {
  buildAssignedMerchantAliasMapFromUsers,
  canonicalizeAssignedMerchantLabels,
  canonicalizeMerchantDisplayName,
  expandAssignedMerchantFilter,
  findAssignedMerchantAliasGroup,
  insightMerchantOptionLabel,
  insightMerchantOptionValue,
  isDmGeneralAssignedMerchant,
  merchantPreviewViewerFromSelection,
} from "@/lib/customer-insight/merchant-label-aliases";
import {
  hasInsightAdminView,
  insightVisibility,
} from "@/lib/customer-insight/ownership";

describe("assigned merchant aliases", () => {
  it("treats MER115 and DM - General as the same group", () => {
    expect(findAssignedMerchantAliasGroup("MER115")?.value).toBe("DM - General");
    expect(findAssignedMerchantAliasGroup("DM - General")?.value).toBe(
      "DM - General"
    );
    expect(findAssignedMerchantAliasGroup("DM_General")?.value).toBe(
      "DM - General"
    );
    expect(expandAssignedMerchantFilter("MER115")).toEqual(
      expect.arrayContaining(["DM - General", "MER115", "DM_General"])
    );
  });

  it("keeps STAFF SALES as its own bucket", () => {
    expect(findAssignedMerchantAliasGroup("STAFF SALES")?.value).toBe(
      "STAFF SALES"
    );
    expect(expandAssignedMerchantFilter("STAFF SALES")).toEqual(["STAFF SALES"]);
  });

  it("keeps WHOLESALE as its own bucket", () => {
    expect(findAssignedMerchantAliasGroup("WHOLESALE")?.value).toBe("WHOLESALE");
    expect(findAssignedMerchantAliasGroup("WholeSale")?.value).toBe("WHOLESALE");
    expect(findAssignedMerchantAliasGroup("WholeSale category")?.value).toBe(
      "WHOLESALE",
    );
    expect(expandAssignedMerchantFilter("WHOLESALE")).toEqual(
      expect.arrayContaining(["WHOLESALE", "WholeSale category"]),
    );
    expect(expandAssignedMerchantFilter("WholeSale")).toEqual(
      expect.arrayContaining(["WHOLESALE", "WholeSale category"]),
    );
  });

  it("keeps ERROR NUMBER as its own bucket", () => {
    expect(findAssignedMerchantAliasGroup("ERROR NUMBER")?.value).toBe(
      "ERROR NUMBER"
    );
    expect(findAssignedMerchantAliasGroup("Error Number")?.value).toBe(
      "ERROR NUMBER"
    );
    expect(findAssignedMerchantAliasGroup("Error number category")?.value).toBe(
      "ERROR NUMBER"
    );
    expect(expandAssignedMerchantFilter("ERROR NUMBER")).toEqual(
      expect.arrayContaining(["ERROR NUMBER", "Error number category"])
    );
    expect(expandAssignedMerchantFilter("Error number category")).toEqual(
      expect.arrayContaining(["ERROR NUMBER", "Error number category"])
    );
  });

  it("treats Semini, MER103 and Sanda/semini as the same merchant", () => {
    expect(findAssignedMerchantAliasGroup("Semini")?.value).toBe("Sanda/semini");
    expect(findAssignedMerchantAliasGroup("MER103")?.value).toBe("Sanda/semini");
    expect(findAssignedMerchantAliasGroup("Sanda/semini")?.value).toBe(
      "Sanda/semini"
    );
    expect(expandAssignedMerchantFilter("MER103")).toEqual(
      expect.arrayContaining(["Sanda/semini", "Semini", "MER103"])
    );
  });

  it("keeps the Semini merchant session owning Sanda/semini contacts", () => {
    const semini = merchantPreviewViewerFromSelection({
      selected: "MER103",
      merchantUser: {
        knownName: "Semini",
        name: "Semini",
        email: "semini@example.com",
        couponCodes: ["MER103"],
      },
    });
    expect(insightVisibility(semini, "Sanda/semini")).toBe("owner");
    expect(insightVisibility(semini, "MER103")).toBe("owner");
    expect(insightVisibility(semini, "Kaushallya")).toBe("limited");
  });

  it("collapses stored labels into a single allocation option", () => {
    expect(
      canonicalizeAssignedMerchantLabels([
        "Semini",
        "Sanda/semini",
        "MER103",
        "Kaushalya",
        "Kaushallya",
        "Zeenath",
        "  ",
        null,
      ])
    ).toEqual(["Sanda/semini", "Kaushallya", "Zeenath"]);
  });

  it("canonicalizes duplicate merchant display names", () => {
    expect(canonicalizeMerchantDisplayName("Ms Kaushallya sewwandhi")).toBe(
      "Kaushallya"
    );
    expect(canonicalizeMerchantDisplayName("Kaushalya")).toBe("Kaushallya");
    expect(canonicalizeMerchantDisplayName("Rukshika Naduni")).toBe("Naduni");
    expect(canonicalizeMerchantDisplayName("Semini")).toBe("Sanda/semini");
  });

  it("detects DM-General assigned merchant labels", () => {
    expect(isDmGeneralAssignedMerchant("DM - General")).toBe(true);
    expect(isDmGeneralAssignedMerchant("MER115")).toBe(true);
    expect(isDmGeneralAssignedMerchant("DM-General")).toBe(true);
    expect(isDmGeneralAssignedMerchant("Dinuli")).toBe(false);
  });

  it("builds clear merchant option value/label from MER + knownName", () => {
    expect(
      insightMerchantOptionValue({
        knownName: "sandali",
        name: "Sadali Navodya",
        couponCodes: ["MER91-Sandali", "MER91"],
      })
    ).toBe("MER91");
    expect(
      insightMerchantOptionLabel({
        knownName: "sandali",
        name: "Sadali Navodya",
        couponCodes: ["MER91-Sandali", "MER91"],
      })
    ).toBe("sandali (MER91)");
  });

  it("builds preview viewer without admin privileges", () => {
    const fromUser = merchantPreviewViewerFromSelection({
      selected: "MER91",
      merchantUser: {
        knownName: "sandali",
        name: "Sadali Navodya",
        email: "s@example.com",
        couponCodes: ["MER91"],
      },
    });
    expect(fromUser.roleNames).toEqual(["merchant"]);
    expect(fromUser.permissionKeys).toEqual([]);
    expect(fromUser.knownName).toBe("sandali");
    expect(fromUser.couponCodes).toEqual(["MER91"]);

    const fromBucket = merchantPreviewViewerFromSelection({
      selected: "DM - General",
      aliasLabels: ["DM - General", "MER115"],
    });
    expect(fromBucket.knownName).toBe("DM - General");
    expect(fromBucket.roleNames).toEqual(["merchant"]);
    expect(hasInsightAdminView(fromBucket)).toBe(false);
    expect(insightVisibility(fromBucket, "DM - General")).toBe("owner");
    expect(insightVisibility(fromBucket, "Other Merchant")).toBe("limited");
  });

  it("builds the export alias map from one user list (no per-merchant fetch)", () => {
    const map = buildAssignedMerchantAliasMapFromUsers([
      {
        id: "u1",
        knownName: "Sandali",
        name: "Sandali Navodya",
        email: "sandali@example.com",
        couponCodes: ["MER91"],
      },
      {
        id: "u2",
        knownName: "Semini",
        name: "Semini",
        email: "semini@example.com",
        couponCodes: ["MER103"],
      },
    ]);

    expect(map.get("mer91")?.value).toBe("MER91");
    expect(map.get("sandali")?.value).toBe("MER91");
    expect(map.get("sadali navodya")?.value).toBe("MER91");
    expect(map.get("mer103")?.value).toBe("Sanda/semini");
    expect(map.get("semini")?.value).toBe("Sanda/semini");
    expect(map.get("sanda/semini")?.value).toBe("Sanda/semini");
  });

  it("falls back to knownName when merchant has no MER", () => {
    expect(
      insightMerchantOptionValue({
        knownName: "Mahesha",
        couponCodes: [],
      })
    ).toBe("Mahesha");
    expect(
      insightMerchantOptionLabel({
        knownName: "Mahesha",
        couponCodes: [],
      })
    ).toBe("Mahesha");
  });
});
