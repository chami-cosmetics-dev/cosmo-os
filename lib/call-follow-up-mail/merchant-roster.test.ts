import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  vault: true,
  roles: vi.fn(),
  users: vi.fn(),
  profiles: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => mocks.vault }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    role: { findMany: mocks.roles },
    user: { findMany: mocks.users },
    employeeProfile: { findMany: mocks.profiles },
  },
}));

import { loadCallFollowUpMerchants } from "@/lib/call-follow-up-mail/send";

function user(id: string, name: string, couponCodes: string[]) {
  return { id, knownName: name, name, email: null, couponCodes };
}

function profile(userId: string, outletId: string | null) {
  return { userId, isShopMerchant: false, outletId, outletAssignments: [] };
}

async function roster() {
  const { merchants } = await loadCallFollowUpMerchants("company");
  return Object.fromEntries(merchants.map((m) => [m.name, m.group]));
}

beforeEach(() => {
  mocks.roles.mockResolvedValue([{ id: "r", name: "merchant_level_2" }]);
  mocks.users.mockResolvedValue([
    user("1", "Natasha", ["MER99-Dinuli", "MER99"]),
    user("2", "Mashi", ["MER95-Maheshi", "MER95"]),
    user("3", "Imandi", ["MER116"]),
    user("4", "Senuja", []),
  ]);
  mocks.profiles.mockResolvedValue([profile("1", null), profile("2", "ogf"), profile("3", null)]);
});

describe("loadCallFollowUpMerchants", () => {
  it("Vault OS: MER code holders and DM - General, code names, outlet staff as shop", async () => {
    mocks.vault = true;
    const result = await roster();

    expect(result["Dinuli(MER99)"]).toBe("online");
    expect(result["Maheshi(MER95)"]).toBe("shop");
    expect(result["Imandi(MER116)"]).toBe("online");
    expect(Object.keys(result).some((name) => name.includes("MER115"))).toBe(true);
    expect(Object.keys(result)).toHaveLength(4);
  });

  it("Cosmo OS: profile names, and an outlet alone does not make a shop merchant", async () => {
    mocks.vault = false;
    const result = await roster();

    expect(result["Natasha(MER99)"]).toBe("online");
    expect(result["Mashi(MER95)"]).toBe("online");
    expect(result["Senuja"]).toBeUndefined();
  });
});
