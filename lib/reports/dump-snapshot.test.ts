import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { gunzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/admin/reports/orders/route";
import type { DumpSnapshot } from "@/lib/reports/dump-snapshot";
import { DUMP_TOTAL_HEADER } from "@/lib/reports/dump-download";

const db = vi.hoisted(() => ({
  company: { findMany: vi.fn() },
  order: { count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  orderLineItem: { count: vi.fn() },
  productItem: { findMany: vi.fn() },
  vendor: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  role: { findMany: vi.fn() },
  auditLog: { findMany: vi.fn() },
  $queryRaw: vi.fn(async () => []),
}));
const store = vi.hoisted(() => ({
  saved: null as unknown,
  changes: { orderIds: new Set<string>(), phoneKeys: new Set<string>() },
  merchants: new Map<string, string>(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/rbac", () => ({
  requirePermission: async () => ({ ok: true, context: { user: { companyId: "company-a", id: "user-a" } } }),
}));
vi.mock("@/lib/report-download-log", () => ({ logReportDownload: vi.fn() }));
vi.mock("@/lib/approval-koko-list", () => ({ loadKokoRefNumbersForOrders: async () => new Map() }));
vi.mock("@/lib/merchant-groups", () => ({
  buildCouponToMerchantMap: () => new Map(),
  buildResignedCouponMap: () => new Map(),
  resignedMerchantUserWhere: () => ({}),
  getMerchantGroupUserMap: async () => new Map(),
}));
vi.mock("@/lib/customer-insight/allocation-summary", () => ({ loadAssignedMerchantAliasMap: async () => new Map() }));
vi.mock("@/lib/reports/dump-contact-fields", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reports/dump-contact-fields")>()),
  loadDumpContactFieldsByPhones: async (_companyId: string, phones: string[]) =>
    new Map(phones.length ? [...store.merchants].map(([key, allocatedMerchant]) => [key, { lastPurchaseDate: "", allocatedMerchant }]) : []),
}));
vi.mock("@/lib/reports/dump-snapshot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reports/dump-snapshot")>()),
  isSnapshotStorageConfigured: () => true,
  saveDumpSnapshot: async (_companyId: string, _kind: string, snapshot: unknown) => {
    store.saved = JSON.parse(JSON.stringify(snapshot));
  },
  loadDumpSnapshot: async () => (store.saved ? JSON.parse(JSON.stringify(store.saved)) : null),
  findSnapshotChanges: async () => store.changes,
}));

function order(id: string, financialStatus = "pending") {
  return {
    id,
    name: `INV-${id}`,
    sourceName: "web",
    createdAt: new Date("2026-01-02T10:00:00Z"),
    customerPhone: "0771234567",
    financialStatus,
    paymentGatewayNames: ["Cash on Delivery"],
    paymentGatewayPrimary: "Cash on Delivery",
    paymentEntries: [],
    returns: [],
    totalPrice: new Prisma.Decimal("200"),
    _count: { lineItems: 1 },
    discountCodes: [],
    totalDiscounts: null,
    companyLocation: { name: "Main", erpnextInstance: null },
    lineItems: [
      {
        quantity: 2,
        price: new Prisma.Decimal("100"),
        shopifyLineItemId: "1",
        productItem: { sku: "SKU", barcode: "BAR", productTitle: "Thing, large", vendor: null },
      },
    ],
  };
}

let orders: ReturnType<typeof order>[] = [];
let url = "https://cosmo.example.com/api/admin/reports/orders?report=invoice-item&range=warehouse-360";
const download = (extra = "") => GET(new NextRequest(url + extra));

async function savedCsv() {
  const response = await download("&source=saved");
  expect(response.status).toBe(200);
  const csv = gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8");
  return { csv, total: response.headers.get(DUMP_TOTAL_HEADER) };
}

const liveCsv = async () => Buffer.from(await (await download()).arrayBuffer()).toString("utf8");

describe.each([
  ["saved 360-day item report", "report=invoice-item&range=warehouse-360", "", 2],
  ["saved 90-day invoice report (Dump 2)", "report=invoice&range=last-90", "&kind=invoice-90", 2],
  ["saved 90-day item report (Dump 3)", "report=invoice-item&range=last-90", "&kind=item-90", 2],
])("%s", (_name, query, buildExtra, expectedTotal) => {
  beforeEach(() => {
    url = `https://cosmo.example.com/api/admin/reports/orders?${query}`;
    vi.resetAllMocks();
    store.saved = null;
    store.changes = { orderIds: new Set(), phoneKeys: new Set() };
    store.merchants = new Map();
    orders = [order("b"), order("a")];
    db.company.findMany.mockResolvedValue([{ id: "company-a" }]);
    db.order.findMany.mockImplementation(async (args: { where?: { id?: { in: string[] } } }) => {
      const ids = args.where?.id?.in;
      return ids ? orders.filter((row) => ids.includes(row.id)) : orders;
    });
    db.order.count.mockImplementation(async () => orders.length);
    db.orderLineItem.count.mockImplementation(async () => orders.length);
    db.productItem.findMany.mockResolvedValue([]);
    db.vendor.findMany.mockResolvedValue([]);
    db.user.findMany.mockResolvedValue([]);
    db.auditLog.findMany.mockResolvedValue([]);
  });

  it("matches the live download byte for byte", async () => {
    expect((await download("&source=build" + buildExtra)).status).toBe(200);
    const { csv, total } = await savedCsv();
    expect(csv).toBe(await liveCsv());
    expect(total).toBe(String(expectedTotal));
  });

  it.skipIf(!query.includes("last-90"))("serves utility dumps from the same copy without customer phone or email", async () => {
    await download("&source=build" + buildExtra);
    url += "&omit_customer_phone=1";
    const { csv } = await savedCsv();
    expect(csv).toBe(await liveCsv());
    expect(csv.split("\n")[0]).not.toMatch(/customer_(phone|email)/i);
  });

  it("shows new, changed and deleted orders made after the build", async () => {
    await download("&source=build" + buildExtra);
    orders = [order("c"), order("b", "paid")];
    store.changes.orderIds = new Set(["b"]);
    const { csv, total } = await savedCsv();
    expect(csv).toBe(await liveCsv());
    expect(csv).not.toContain("INV-a");
    expect(total).toBe(String(expectedTotal));
  });

  it("applies a re-allocated merchant to unchanged orders", async () => {
    await download("&source=build" + buildExtra);
    store.merchants = new Map([["0771234567", "New Merchant"]]);
    store.changes.phoneKeys = new Set(["0771234567"]); // a re-allocation stamps the contact's updatedAt
    expect((await savedCsv()).csv).toContain("New Merchant");
  });

  it("plans parallel windows whose page matches the live download", async () => {
    const plan = await (await download("&plan=cursors")).json();
    expect(plan.total).toBe(expectedTotal);
    const [{ newest, oldest }] = plan.pages;
    const window = new URLSearchParams({ newestId: newest.id, newestAt: newest.createdAt, oldestId: oldest.id, oldestAt: oldest.createdAt });
    expect(Buffer.from(await (await download(`&${window}`)).arrayBuffer()).toString("utf8")).toBe(await liveCsv());
  });

  it("does not build during a download when there is no copy", async () => {
    const res = await download("&source=saved" + buildExtra);
    expect(res.status).toBe(409);
    expect(store.saved).toBeNull();
  });

  it("leaves an old copy for the night job", async () => {
    await download("&source=build" + buildExtra);
    (store.saved as DumpSnapshot).builtAt = "2020-01-01T00:00:00Z";
    const res = await download("&source=saved" + buildExtra);
    expect(res.status).toBe(409);
    expect((store.saved as DumpSnapshot).builtAt).toBe("2020-01-01T00:00:00Z");
  });
});
