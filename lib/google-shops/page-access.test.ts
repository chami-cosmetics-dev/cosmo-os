import { beforeEach, describe, expect, it, vi } from "vitest";
import { shopAccess } from "./page-access";

const access = vi.hoisted(() => ({
  vault: false,
  user: { id: "user" } as { id: string } | null,
  permissions: new Set<string>(),
}));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => access.vault }));
vi.mock("@/lib/rbac", () => ({
  getCurrentUserContext: async () => ({ user: access.user }),
  hasPermission: (_context: unknown, permission: string) => access.permissions.has(permission),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error("redirect:" + path); },
  notFound: () => { throw new Error("not-found"); },
}));
beforeEach(() => {
  access.vault = false;
  access.user = { id: "user" };
  access.permissions.clear();
});

describe("Google shops Connect navigation permissions", () => {
  it("allows connection-only roles through the layout and Connect but not other pages", async () => {
    access.permissions.add("settings.google_shops");
    await expect(shopAccess("any")).resolves.toBe(false);
    await expect(shopAccess(true)).resolves.toBe(false);
    await expect(shopAccess()).rejects.toThrow("redirect:/dashboard");
  });
  it.each(["google_shops.read", "google_shops.manage"])("does not grant Connect through %s", async (permission) => {
    access.permissions.add(permission);
    await expect(shopAccess("any")).resolves.toBe(permission.endsWith("manage"));
    await expect(shopAccess()).resolves.toBe(permission.endsWith("manage"));
    await expect(shopAccess(true)).rejects.toThrow("redirect:/dashboard");
  });
  it("rejects roles with no Google shops permission", async () => {
    await expect(shopAccess("any")).rejects.toThrow("redirect:/dashboard");
  });
  it("redirects signed-out users", async () => {
    access.user = null;
    await expect(shopAccess("any")).rejects.toThrow("redirect:/login");
  });
  it("keeps Vault excluded even with Connect permission", async () => {
    access.vault = true;
    access.permissions.add("settings.google_shops");
    await expect(shopAccess("any")).rejects.toThrow("not-found");
    await expect(shopAccess(true)).rejects.toThrow("not-found");
  });
});
