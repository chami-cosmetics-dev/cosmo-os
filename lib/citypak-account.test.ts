import { describe, expect, it } from "vitest";

import {
  maskCitypakApiToken,
  mergeCitypakDispatchAccountOptions,
  nextCitypakLocationCredentials,
  pickCitypakDispatchAccount,
  publicCitypakLocationFields,
} from "@/lib/citypak-account";

describe("pickCitypakDispatchAccount", () => {
  const prefixAccounts = [
    { id: "acc-600", accountId: "5218", apiToken: "token-600", invoicePrefix: "600" },
    { id: "acc-110", accountId: "13587", apiToken: "token-110", invoicePrefix: "110" },
  ];

  it("uses location credentials before prefix accounts", () => {
    const picked = pickCitypakDispatchAccount({
      location: {
        id: "loc-kad",
        citypakAccountId: "13717",
        citypakApiToken: "405-location-token",
      },
      prefixAccounts,
      orderPrefix: "140",
    });
    expect(picked).toEqual({
      accountId: "13717",
      apiToken: "405-location-token",
      accountDbId: null,
      locationId: "loc-kad",
      source: "location",
    });
  });

  it("falls back to saved prefix accounts for mapped companies", () => {
    const picked = pickCitypakDispatchAccount({
      location: { id: "loc-cosmo", citypakAccountId: null, citypakApiToken: null },
      prefixAccounts,
      orderPrefix: "6008123",
    });
    expect(picked).toEqual({
      accountId: "5218",
      apiToken: "token-600",
      accountDbId: "acc-600",
      locationId: null,
      source: "prefix",
    });
  });

  it("returns null when neither location nor prefix is configured", () => {
    expect(
      pickCitypakDispatchAccount({
        location: { id: "loc-new", citypakAccountId: "13717", citypakApiToken: null },
        prefixAccounts,
        orderPrefix: "140",
      })
    ).toBeNull();
  });
});

describe("nextCitypakLocationCredentials", () => {
  it("keeps existing values when fields are omitted", () => {
    expect(
      nextCitypakLocationCredentials({
        existingAccountId: "13717",
        existingToken: "saved-token",
      })
    ).toEqual({ ok: true, accountId: "13717", apiToken: "saved-token" });
  });

  it("clears both when account ID is blank", () => {
    expect(
      nextCitypakLocationCredentials({
        existingAccountId: "13717",
        existingToken: "saved-token",
        accountId: "",
      })
    ).toEqual({ ok: true, accountId: null, apiToken: null });
  });

  it("requires an API key with a new account ID", () => {
    expect(
      nextCitypakLocationCredentials({
        existingAccountId: null,
        existingToken: null,
        accountId: "13719",
      })
    ).toEqual({ ok: false, error: "CityPak API key is required with an account ID" });
  });

  it("saves account ID and API key together", () => {
    expect(
      nextCitypakLocationCredentials({
        existingAccountId: null,
        existingToken: null,
        accountId: "13719",
        apiToken: "406-new-token",
      })
    ).toEqual({ ok: true, accountId: "13719", apiToken: "406-new-token" });
  });
});

describe("mergeCitypakDispatchAccountOptions", () => {
  it("adds location-only CityPak accounts that prefix settings do not cover", () => {
    expect(
      mergeCitypakDispatchAccountOptions({
        prefixAccounts: [
          { id: "acc-100", label: "MNK Trading", invoicePrefix: "100", accountId: "13536" },
          { id: "acc-110", label: "DTD Trading", invoicePrefix: "110", accountId: "13587" },
        ],
        locations: [
          {
            id: "loc-mnk",
            name: "MNK Trading Lanka Pvt Ltd",
            shortName: "MNK",
            citypakAccountId: "13536",
            hasApiToken: true,
            latestOrderRef: "100-000001",
          },
          {
            id: "loc-kad",
            name: "KAD Trading Lanka  (Pvt) Ltd",
            shortName: "KAD",
            citypakAccountId: "13719",
            hasApiToken: true,
            latestOrderRef: "140-001024",
          },
          {
            id: "loc-udara",
            name: "Udara Trading Lanka (Pvt) Ltd",
            shortName: "Udara",
            citypakAccountId: "13717",
            hasApiToken: true,
            latestOrderRef: "120-000586",
          },
          {
            id: "loc-usp",
            name: "USP Trading Lanka (Pvt) Ltd",
            shortName: "USP",
            citypakAccountId: "13734",
            hasApiToken: true,
            latestOrderRef: "130-000501",
          },
          {
            id: "loc-lwk",
            name: "LWK Enterprises Pvt Ltd",
            shortName: "LWK",
            citypakAccountId: null,
            hasApiToken: false,
            latestOrderRef: "300-002056",
          },
        ],
      })
    ).toEqual([
      { id: "acc-100", label: "MNK Trading", invoicePrefix: "100", accountId: "13536" },
      { id: "acc-110", label: "DTD Trading", invoicePrefix: "110", accountId: "13587" },
      { id: "loc-udara", label: "Udara Trading", invoicePrefix: "120", accountId: "13717" },
      { id: "loc-usp", label: "USP Trading", invoicePrefix: "130", accountId: "13734" },
      { id: "loc-kad", label: "KAD Trading", invoicePrefix: "140", accountId: "13719" },
    ]);
  });

  it("skips a location with an account id but no API token", () => {
    expect(
      mergeCitypakDispatchAccountOptions({
        prefixAccounts: [],
        locations: [
          {
            id: "loc-kad",
            name: "KAD Trading Lanka  (Pvt) Ltd",
            shortName: "KAD",
            citypakAccountId: "13719",
            hasApiToken: false,
            latestOrderRef: "140-001024",
          },
        ],
      })
    ).toEqual([]);
  });
});

describe("publicCitypakLocationFields", () => {
  it("masks the token and never returns it", () => {
    expect(
      publicCitypakLocationFields({
        citypakAccountId: "13717",
        citypakApiToken: "405-e4b584fe-03c9-46bb-845b-b9afd61c37ea",
      })
    ).toEqual({
      citypakAccountId: "13717",
      hasCitypakApiToken: true,
      citypakApiTokenMasked: maskCitypakApiToken("405-e4b584fe-03c9-46bb-845b-b9afd61c37ea"),
    });
  });
});
