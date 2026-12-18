import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ access: vi.fn(), first: vi.fn(), many: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { productItem: { findFirst: mocks.first, findMany: mocks.many } } }));
vi.mock("@/lib/price-updates/access", () => ({ priceUpdateAccess: mocks.access }));
import { GET } from "@/app/api/admin/purchasing/price-updates/items/route";

const item = { sku: "ORD04_1", productTitle: "The Ordinary Serum" };
async function lookup(q: string) {
  const response = await GET(new Request(`http://localhost/api/admin/purchasing/price-updates/items?q=${encodeURIComponent(q)}`));
  return { status: response.status, body: await response.json() };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ companyId: "company-a", permissions: { manage: true } });
  mocks.first.mockResolvedValue(null);
  mocks.many.mockResolvedValue([]);
});

describe("Price Updates catalogue lookup", () => {
  it("uses a barcode match first and returns the canonical SKU and item name", async () => {
    mocks.first.mockResolvedValueOnce(item);
    expect((await lookup("123456")).body).toEqual({ item, items: [] });
    expect(mocks.first).toHaveBeenCalledTimes(1);
    expect(mocks.first.mock.calls[0][0].where).toEqual({ companyId: "company-a", sku: { not: null }, barcode: "123456" });
    expect(mocks.many).not.toHaveBeenCalled();
  });
  it("resolves case-insensitive exact SKUs before partial matches", async () => {
    mocks.first.mockResolvedValueOnce(null).mockResolvedValueOnce(item);
    expect((await lookup(" ord04_1 ")).body.item).toEqual(item);
    expect(mocks.first.mock.calls[1][0].where).toEqual({ companyId: "company-a", sku: { equals: "ord04_1", mode: "insensitive" } });
    expect(mocks.many).not.toHaveBeenCalled();
  });
  it("automatically resolves a single partial match", async () => {
    mocks.many.mockResolvedValue([item]);
    expect((await lookup("Ordinary")).body).toEqual({ item, items: [] });
  });
  it("returns choices across active and inactive catalogue items in the current company", async () => {
    const items = [item, { sku: "ORD04_2", productTitle: "The Ordinary Serum 2" }];
    mocks.many.mockResolvedValue(items);
    expect((await lookup("Ord04")).body).toEqual({ item: null, items });
    const args = mocks.many.mock.calls[0][0];
    expect(args.where).toMatchObject({ companyId: "company-a" });
    expect(args.where).not.toHaveProperty("status");
    expect(args.where.OR).toEqual(["sku", "productTitle", "barcode"].map(key => ({ [key]: { contains: "Ord04", mode: "insensitive" } })));
    expect(args.distinct).toEqual(["sku"]);
    expect(args.take).toBe(30);
  });
  it("returns an empty result for no match", async () => {
    expect((await lookup("missing")).body).toEqual({ item: null, items: [] });
  });
  it("does not query for blank searches", async () => {
    expect((await lookup(" ")).body).toEqual({ item: null, items: [] });
    expect(mocks.first).not.toHaveBeenCalled();
    expect(mocks.many).not.toHaveBeenCalled();
  });
  it("rejects users without manage permission before catalogue access", async () => {
    mocks.access.mockResolvedValue({ companyId: "company-a", permissions: { manage: false } });
    expect((await lookup("Ord04")).status).toBe(403);
    expect(mocks.first).not.toHaveBeenCalled();
    expect(mocks.many).not.toHaveBeenCalled();
  });
  it("preserves the deployment access guard", async () => {
    mocks.access.mockRejectedValue(new Error("NOT_FOUND"));
    expect((await lookup("Ord04")).status).toBe(404);
    expect(mocks.first).not.toHaveBeenCalled();
  });
});
