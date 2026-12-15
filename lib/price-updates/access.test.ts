import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ vault: vi.fn(), context: vi.fn(), permission: vi.fn(), assigned: vi.fn(), outlets: vi.fn() }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/rbac", () => ({ getCurrentUserContext: mocks.context, hasPermission: mocks.permission }));
vi.mock("@/lib/outlet-utils", () => ({ getUserOutlets: mocks.assigned }));
vi.mock("@/lib/prisma", () => ({ prisma: { outlet: { findMany: mocks.outlets } } }));
import { priceUpdateAccess } from "./access";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.vault.mockReturnValue(false);
  mocks.context.mockResolvedValue({ user: { id: "user-a", companyId: "tenant-a", name: "User A", email: "user@example.test" } });
  mocks.permission.mockImplementation((_context, key) => key === "price_updates.read");
  mocks.assigned.mockResolvedValue([{ id: "outlet-a", name: "Assigned outlet", companyId: "tenant-a" }]);
  mocks.outlets.mockResolvedValue([{ id: "outlet-a" }, { id: "outlet-b" }]);
});

describe("Price Update access boundaries", () => {
  it("blocks Vault before auth or database lookup", async () => {
    mocks.vault.mockReturnValue(true);
    await expect(priceUpdateAccess()).rejects.toThrow("NOT_FOUND");
    expect(mocks.context).not.toHaveBeenCalled();
    expect(mocks.assigned).not.toHaveBeenCalled();
    expect(mocks.outlets).not.toHaveBeenCalled();
  });

  it.each([null, { user: null }, { user: { id: "user-a", companyId: null } }])("rejects missing tenant context %#", async (context) => {
    mocks.context.mockResolvedValue(context);
    await expect(priceUpdateAccess()).rejects.toThrow("FORBIDDEN");
    expect(mocks.assigned).not.toHaveBeenCalled();
  });

  it("rejects users with none of the five permissions", async () => {
    mocks.permission.mockReturnValue(false);
    await expect(priceUpdateAccess()).rejects.toThrow("FORBIDDEN");
    expect(mocks.outlets).not.toHaveBeenCalled();
  });

  it.each(["read", "complete"])("restricts %s-only access to assigned outlets", async (permission) => {
    mocks.permission.mockImplementation((_context, key) => key === `price_updates.${permission}`);
    const access = await priceUpdateAccess();
    expect(access.fullAccess).toBe(false);
    expect(access.outlets.map((outlet) => outlet.id)).toEqual(["outlet-a"]);
    expect(access.assignedOutletIds).toEqual(["outlet-a"]);
    expect(mocks.assigned).toHaveBeenCalledWith("user-a", "tenant-a");
    expect(mocks.outlets).not.toHaveBeenCalled();
  });

  it.each(["manage", "purchasing", "stores"])("keeps personal completion scope separate from %s team visibility", async (permission) => {
    mocks.permission.mockImplementation((_context, key) => key === `price_updates.${permission}`);
    const access = await priceUpdateAccess();
    expect(access.fullAccess).toBe(true);
    expect(access.outlets.map((outlet) => outlet.id)).toEqual(["outlet-a", "outlet-b"]);
    expect(access.assignedOutletIds).toEqual(["outlet-a"]);
    expect(mocks.outlets).toHaveBeenCalledWith({ where: { companyId: "tenant-a" }, orderBy: { name: "asc" } });
  });
});
