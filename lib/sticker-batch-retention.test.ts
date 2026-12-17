import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, PATCH, DELETE } from "@/app/api/admin/sticker-batches/[id]/route";
import { POST as saveItems } from "@/app/api/admin/sticker-batches/[id]/items/route";
import { POST as createBatch } from "@/app/api/admin/sticker-batches/route";

import {
  canReadManagedStickerBatch,
  getStickerBatchCleanupWhere,
  getStickerBatchListWhere,
  getStickerBatchRetentionCutoff,
  STICKER_BATCH_RETENTION_DAYS,
} from "@/lib/sticker-batch-retention";

const routeMocks = vi.hoisted(() => ({
  vault: false,
  stickerAccess: true,
  stores: true,
  adminRead: false,
  adminManage: false,
  complete: false,
  outletIds: ["outlet-a"],
  linked: true,
  status: "ACTIVE",
  verify: vi.fn(),
  findBatch: vi.fn(),
  findItems: vi.fn(),
  updateBatch: vi.fn(),
  createBatch: vi.fn(),
  transaction: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: () => routeMocks.vault }));
vi.mock("@/lib/price-updates/workflow", () => ({ verifyPriceUpdateBatchForPrint: routeMocks.verify }));
vi.mock("@/lib/outlet-utils", () => ({ getUserOutlets: async () => routeMocks.outletIds.map(id => ({ id })) }));
vi.mock("@/lib/rbac", () => {
  const context = { user: { id: "user", companyId: "tenant-a" } };
  const allowed = () => ({ ok: true, context });
  const denied = () => ({ ok: false, status: 403, error: "Forbidden" });
  const has = (keys: string[]) => keys.some(key => key === "price_updates.read" ? routeMocks.adminRead : key === "price_updates.manage" ? routeMocks.adminManage : key === "price_updates.stores" ? routeMocks.stores : key === "price_updates.complete" ? routeMocks.complete : routeMocks.stickerAccess);
  return {
    hasAnyPermission: (_context: unknown, keys: string[]) => has(keys),
    requireAnyPermission: async (keys: string[]) => has(keys) ? allowed() : denied(),
    requirePermission: async () => routeMocks.stickerAccess ? allowed() : denied(),
  };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: async () => ({ companyId: "tenant-a" }) },
    company: { findUnique: async () => ({ name: "Company", address: "" }) },
    supplier: { findFirst: async () => ({ id: "supplier" }) },
    stickerBatch: { findFirst: routeMocks.findBatch, updateMany: routeMocks.updateBatch },
    stickerBatchItem: { findMany: routeMocks.findItems },
    $transaction: routeMocks.transaction,
  },
}));

describe("sticker batch retention", () => {
  it("keeps a rolling three-day window", () => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    expect(STICKER_BATCH_RETENTION_DAYS).toBe(3);
    expect(getStickerBatchRetentionCutoff(now).toISOString()).toBe(
      "2026-08-21T12:00:00.000Z",
    );
  });
});

const cutoff = new Date("2026-12-12T00:00:00Z");
const dispatch = (status: string, companyId = "tenant-a") => ({
  task: { outletId: "outlet-a", item: { request: { status, companyId } } },
});

// Evaluate the small Prisma filter subset against fixtures to verify selection,
// rather than only asserting the shape of generated filters.
function matches(value: unknown, filter: unknown): boolean {
  if (filter === undefined) return true;
  if (filter === null || typeof filter !== "object") return value === filter;
  return Object.entries(filter).every(([key, condition]) => {
    if (key === "AND") return (condition as unknown[]).every((entry) => matches(value, entry));
    if (key === "OR") return (condition as unknown[]).some((entry) => matches(value, entry));
    if (key === "in") return (condition as unknown[]).includes(value);
    if (key === "gte") return (value as Date) >= (condition as Date);
    if (key === "lt") return (value as Date) < (condition as Date);
    if (key === "some") return (value as unknown[]).some((entry) => matches(entry, condition));
    if (key === "every") return (value as unknown[]).every((entry) => matches(entry, condition));
    if (key === "none") return !(value as unknown[]).some((entry) => matches(entry, condition));
    return matches((value as Record<string, unknown>)?.[key], condition);
  });
}

function batch(id: string, status?: string, recent = false, companyId = "tenant-a") {
  return {
    id,
    companyId,
    createdAt: new Date(recent ? "2026-12-14T00:00:00Z" : "2026-12-01T00:00:00Z"),
    priceUpdateDispatches: status ? [dispatch(status, companyId)] : [],
  };
}

describe("managed sticker access and retention", () => {
  it.each(["ACTIVE", "COMPLETED"])("allows linked %s requests in the same tenant", (status) => {
    expect(canReadManagedStickerBatch([dispatch(status)], "tenant-a")).toBe(true);
  });

  it.each(["CANCELLED", "SUPERSEDED", "DRAFT", "UNKNOWN"])("blocks %s requests", (status) => {
    expect(canReadManagedStickerBatch([dispatch(status)], "tenant-a")).toBe(false);
  });

  it("rejects missing links, foreign tenants, and mixed invalid links", () => {
    expect(canReadManagedStickerBatch([], "tenant-a")).toBe(false);
    expect(canReadManagedStickerBatch([dispatch("ACTIVE", "tenant-b")], "tenant-a")).toBe(false);
    expect(canReadManagedStickerBatch([dispatch("ACTIVE"), dispatch("SUPERSEDED")], "tenant-a")).toBe(false);
  });

  const fixtures = [
    batch("ordinary-old"), batch("ordinary-recent", undefined, true),
    batch("active-old", "ACTIVE"), batch("active-recent", "ACTIVE", true),
    batch("completed-old", "COMPLETED"), batch("completed-recent", "COMPLETED", true),
    batch("cancelled", "CANCELLED", true), batch("superseded", "SUPERSEDED", true),
    batch("foreign", "ACTIVE", true, "tenant-b"),
    { ...batch("unlinked-recent", "ACTIVE", true), priceUpdateDispatches: [] },
    { ...batch("foreign-link", "ACTIVE", true), priceUpdateDispatches: [dispatch("ACTIVE", "tenant-b")] },
  ];

  it("lists recent ordinary batches plus active older managed batches for sticker users", () => {
    const where = getStickerBatchListWhere("tenant-a", cutoff);
    expect(fixtures.filter((entry) => matches(entry, where)).map((entry) => entry.id)).toEqual([
      "ordinary-recent", "active-old", "active-recent", "completed-recent", "unlinked-recent",
    ]);
  });

  it("limits store-only lists to readable managed batches in their tenant", () => {
    const where = getStickerBatchListWhere("tenant-a", cutoff, { managedOnly: true });
    expect(fixtures.filter((entry) => matches(entry, where)).map((entry) => entry.id)).toEqual([
      "active-old", "active-recent", "completed-recent",
    ]);
  });

  it("scopes merchant lists and reads to assigned outlets without changing ordinary access", () => {
    const assigned = getStickerBatchListWhere("tenant-a", cutoff, { managedOnly: true, managedOutletIds: ["outlet-a"] });
    expect(matches(batch("assigned", "ACTIVE"), assigned)).toBe(true);
    const unassigned = getStickerBatchListWhere("tenant-a", cutoff, { managedOutletIds: [] });
    expect(matches(batch("unassigned", "ACTIVE", true), unassigned)).toBe(false);
    expect(matches(batch("normal", undefined, true), unassigned)).toBe(true);
    expect(canReadManagedStickerBatch([dispatch("ACTIVE")], "tenant-a", [])).toBe(false);
  });

  it("retains old active batches and deletes old terminal or ordinary batches", () => {
    const entries = [...fixtures, batch("cancelled-old", "CANCELLED"), batch("superseded-old", "SUPERSEDED")];
    expect(entries.filter((entry) => matches(entry, getStickerBatchCleanupWhere(cutoff))).map((entry) => entry.id)).toEqual([
      "ordinary-old", "completed-old", "cancelled-old", "superseded-old",
    ]);
  });

  it("preserves the original three-day tenant list and cleanup filters for Vault", () => {
    expect(getStickerBatchListWhere("tenant-a", cutoff, { vault: true })).toEqual({ companyId: "tenant-a", createdAt: { gte: cutoff } });
    expect(getStickerBatchCleanupWhere(cutoff, true)).toEqual({ createdAt: { lt: cutoff } });
  });
});

describe("sticker batch route integration", () => {
  const id = "c" + "a".repeat(24);
  const params = { params: Promise.resolve({ id }) };
  const request = (forPrint = false) => new NextRequest(`https://example.test/api/admin/sticker-batches/${id}${forPrint ? "?forPrint=1" : ""}`);

  beforeEach(() => {
    routeMocks.adminRead = false;
    routeMocks.adminManage = false;
    vi.clearAllMocks();
    routeMocks.vault = false;
    routeMocks.stickerAccess = true;
    routeMocks.stores = true;
    routeMocks.complete = false;
    routeMocks.outletIds = ["outlet-a"];
    routeMocks.linked = true;
    routeMocks.status = "ACTIVE";
    routeMocks.verify.mockResolvedValue(undefined);
    routeMocks.findItems.mockResolvedValue([]);
    routeMocks.updateBatch.mockImplementation(async (args: unknown) => {
      expect(JSON.stringify(args)).not.toContain("priceUpdateManaged");
      if (routeMocks.vault) expect(JSON.stringify(args)).not.toContain("priceUpdateDispatches");
      return { count: 1 };
    });
    routeMocks.findBatch.mockImplementation(async (args: unknown) => {
      expect(JSON.stringify(args)).not.toContain("priceUpdateManaged");
      if (routeMocks.vault) expect(JSON.stringify(args)).not.toContain("priceUpdateDispatches");
      return {
        id,
        printCosmeticsLogo: true,
        supplier: { name: "Supplier", code: "SUP" },
        ...(!routeMocks.vault ? { priceUpdateDispatches: routeMocks.linked ? [dispatch(routeMocks.status)] : [] } : {}),
      };
    });
    routeMocks.createBatch.mockResolvedValue({ id, batchName: "test-batch" });
    routeMocks.transaction.mockImplementation(async (callback) => callback({
      stickerBatch: { create: routeMocks.createBatch },
      $queryRaw: routeMocks.queryRaw,
    }));
  });

  it.each([true, false])("derives the API flag from dispatch links: %s", async (linked) => {
    routeMocks.linked = linked;
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect((await response.json()).priceUpdateManaged).toBe(linked);
    expect(routeMocks.verify).not.toHaveBeenCalled();
  });

  it("checks saved price-update eligibility only on the actual print request", async () => {
    const response = await GET(request(true), params);
    expect(response.status).toBe(200);
    expect(routeMocks.verify).toHaveBeenCalledExactlyOnceWith("tenant-a", id);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(routeMocks.findBatch).toHaveBeenCalledWith(expect.objectContaining({ where: { id, companyId: "tenant-a" } }));
  });

  it("returns a safe 409 without item data when print verification fails", async () => {
    routeMocks.verify.mockRejectedValue(new Error("private ERP diagnostic"));
    const response = await GET(request(true), params);
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).not.toContain("private ERP diagnostic");
    expect(routeMocks.findItems).not.toHaveBeenCalled();
  });

  it("allows completed history but lets the verifier reject completed printing", async () => {
    routeMocks.status = "COMPLETED";
    expect((await GET(request(), params)).status).toBe(200);
    expect(routeMocks.verify).not.toHaveBeenCalled();
    routeMocks.verify.mockRejectedValue(new Error("Request is no longer ACTIVE"));
    expect((await GET(request(true), params)).status).toBe(409);
  });

  it.each(["CANCELLED", "SUPERSEDED"])("blocks %s before item or ERP reads", async (status) => {
    routeMocks.status = status;
    expect((await GET(request(true), params)).status).toBe(409);
    expect(routeMocks.verify).not.toHaveBeenCalled();
    expect(routeMocks.findItems).not.toHaveBeenCalled();
  });

  it("does not verify ordinary batches even with forPrint=1", async () => {
    routeMocks.linked = false;
    expect((await GET(request(true), params)).status).toBe(200);
    expect(routeMocks.verify).not.toHaveBeenCalled();
  });

  it("lets Cosmo stores read only linked batches and denies that permission on Vault", async () => {
    routeMocks.stickerAccess = false;
    expect((await GET(request(), params)).status).toBe(200);
    routeMocks.linked = false;
    expect((await GET(request(), params)).status).toBe(404);
    routeMocks.vault = true;
    expect((await GET(request(true), params)).status).toBe(403);
  });

  it("blocks linked batch PATCH, DELETE and item replacement", async () => {
    const patch = new NextRequest(request().url, { method: "PATCH", body: JSON.stringify({ printCosmeticsLogo: false }) });
    const items = new NextRequest(request().url, { method: "POST", body: JSON.stringify({ mode: "multiple", items: [{ locationId: "location", itemCode: "SKU", itemName: "Item", unitPrice: "10.00", quantity: 2 }] }) });
    expect((await PATCH(patch, params)).status).toBe(409);
    expect((await DELETE(request(), params)).status).toBe(409);
    expect((await saveItems(items, params)).status).toBe(409);
    expect(routeMocks.updateBatch).not.toHaveBeenCalled();
    expect(routeMocks.transaction).not.toHaveBeenCalled();
  });

  it.each([true, false])("merchant reads assigned batches but cannot print (ordinary permission=%s)", async (ordinary) => {
    routeMocks.stickerAccess = ordinary;
    routeMocks.stores = false;
    routeMocks.complete = true;
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect((await response.json()).priceUpdateCanPrint).toBe(false);
    expect((await GET(request(true), params)).status).toBe(403);
    expect(routeMocks.verify).not.toHaveBeenCalled();
    routeMocks.outletIds = ["other-outlet"];
    expect((await GET(request(), params)).status).toBe(404);
  });

  it("ordinary sticker permissions alone cannot read or print linked batches", async () => {
    routeMocks.stores = false;
    expect((await GET(request(true), params)).status).toBe(404);
    expect(routeMocks.verify).not.toHaveBeenCalled();
    routeMocks.linked = false;
    expect((await GET(request(true), params)).status).toBe(200);
  });
  it("Admin Read sees linked batches across outlets without print permission", async () => {
    routeMocks.stickerAccess = false; routeMocks.stores = false;
    routeMocks.adminRead = true; routeMocks.outletIds = [];
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect((await response.json()).priceUpdateCanPrint).toBe(false);
    expect((await GET(request(true), params)).status).toBe(403);
  });
  it("Admin Manage can print without a separate Stores permission", async () => {
    routeMocks.stickerAccess = false; routeMocks.stores = false;
    routeMocks.adminManage = true; routeMocks.outletIds = [];
    const response = await GET(request(true), params);
    expect(response.status).toBe(200);
    expect((await response.json()).priceUpdateCanPrint).toBe(true);
    expect(routeMocks.verify).toHaveBeenCalled();
  });

  it("guards ordinary Cosmo PATCH with an empty-dispatch predicate", async () => {
    routeMocks.linked = false;
    const patch = new NextRequest(request().url, { method: "PATCH", body: JSON.stringify({ printCosmeticsLogo: false }) });
    expect((await PATCH(patch, params)).status).toBe(200);
    expect(routeMocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({ where: { id, companyId: "tenant-a", priceUpdateDispatches: { none: {} } } }));
  });

  it("does not query the relation or verify prices for Vault reads and updates", async () => {
    routeMocks.vault = true;
    const response = await GET(request(true), params);
    expect(response.status).toBe(200);
    expect((await response.json()).priceUpdateManaged).toBe(false);
    const patch = new NextRequest(request().url, { method: "PATCH", body: JSON.stringify({ printCosmeticsLogo: false }) });
    expect((await PATCH(patch, params)).status).toBe(200);
    expect((await DELETE(request(), params)).status).toBe(405);
    expect(routeMocks.verify).not.toHaveBeenCalled();
  });

  it.each([false, true])("uses the original Prisma create without a managed scalar or raw SQL (Vault=%s)", async (vault) => {
    routeMocks.vault = vault;
    const payload = { supplierId: "supplier", batchName: "test-batch", batchDate: "15/12/2026" };
    const response = await createBatch(new NextRequest(request().url, { method: "POST", body: JSON.stringify(payload) }));
    expect(response.status).toBe(201);
    expect(routeMocks.createBatch).toHaveBeenCalledOnce();
    expect(JSON.stringify(routeMocks.createBatch.mock.calls)).not.toMatch(/priceUpdateManaged|priceUpdateDispatches/);
    expect(routeMocks.queryRaw).not.toHaveBeenCalled();
  });
});
