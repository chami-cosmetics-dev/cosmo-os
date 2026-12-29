import { beforeEach, describe, expect, it, vi } from "vitest";
import { digitalCompletedHistory, ITEM_CREATION_PERMISSIONS } from "./workflow";

const mocks = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn(), vault: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { itemCreationRequest: mocks } }));
vi.mock("@/lib/osf/erp-stock", () => ({ getAllOsfErpInstances: vi.fn() }));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/rbac", () => ({
  hasPermission: (ctx: { permissionKeys: string[] }, key: string) => ctx.permissionKeys.includes(key),
}));

const context = {
  user: { id: "merchant", companyId: "company" },
  permissionKeys: [ITEM_CREATION_PERMISSIONS.digitalMarketing],
} as Parameters<typeof digitalCompletedHistory>[0];

describe("Digital Marketing completed history", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.count.mockResolvedValue(301);
    mocks.findMany.mockResolvedValue([]);
  });

  it("can reach items beyond the workflow limit and keeps Cosmo assignment scope", async () => {
    const result = await digitalCompletedHistory(context, { page: "11" });
    expect(result).toMatchObject({ page: 11, pages: 11, total: 301 });
    const args = mocks.findMany.mock.calls[0][0];
    expect(args.skip).toBe(300);
    expect(args.where).toEqual({
      companyId: "company", digitalMarketingStatus: "IMAGE_CREATED",
      AND: { OR: [
        { digitalMarketingAssigneeId: "merchant" }, { digitalMarketingAssigneeId: null },
        { digitalMarketingAssigneeIds: { array_contains: ["merchant"] } },
      ] },
    });
  });

  it("combines SKU or description search with both inclusive Colombo completion dates", async () => {
    mocks.vault.mockReturnValue(true);
    await digitalCompletedHistory(context, { search: " OGX ", from: "2026-12-01", to: "2026-12-01" });
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({
      companyId: "company", digitalMarketingStatus: "IMAGE_CREATED",
      OR: [{ sku: { contains: "OGX", mode: "insensitive" } }, { description: { contains: "OGX", mode: "insensitive" } }],
      imageCreatedAt: { gte: new Date("2026-11-30T18:30:00Z"), lt: new Date("2026-12-01T18:30:00Z") },
    });
  });

  it("rejects a reversed date range and users without Digital Marketing access", async () => {
    await expect(digitalCompletedHistory(context, { from: "2026-12-02", to: "2026-12-01" })).rejects.toThrow("Completed from");
    await expect(digitalCompletedHistory({ ...context, permissionKeys: [] }, {})).rejects.toThrow("Permission denied");
    expect(mocks.count).not.toHaveBeenCalled();
  });
});
