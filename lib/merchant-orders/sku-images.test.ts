import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    productItem: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
}));

import { applySkuImageFallback, loadSkuImageUrls } from "@/lib/merchant-orders/sku-images";

describe("merchant order sku image fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads https images and prefers Shopify catalog rows over erp rows", async () => {
    prismaMock.productItem.findMany.mockResolvedValue([
      {
        sku: "CERA14_3",
        imageUrl: "https://cdn.shopify.com/erp-stale.jpg",
        shopifyVariantId: "erp-CERA14_3",
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
      {
        sku: "CERA14_3",
        imageUrl: "https://cdn.shopify.com/catalog.jpg",
        shopifyVariantId: "42256015720513",
        updatedAt: new Date("2026-11-01T00:00:00.000Z"),
      },
      {
        sku: "GAL03_1",
        imageUrl: "https://cdn.shopify.com/gal.jpg",
        shopifyVariantId: "41918059053121",
        updatedAt: new Date("2026-10-01T00:00:00.000Z"),
      },
    ]);

    const images = await loadSkuImageUrls("company-1", ["CERA14_3", "GAL03_1", "CERA14_3", null, ""]);
    expect(images.get("CERA14_3")).toBe("https://cdn.shopify.com/catalog.jpg");
    expect(images.get("GAL03_1")).toBe("https://cdn.shopify.com/gal.jpg");
    expect(prismaMock.productItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: "company-1",
          sku: { in: ["CERA14_3", "GAL03_1"] },
          imageUrl: { startsWith: "https://" },
        }),
      }),
    );
  });

  it("fills blank line images from the sku map", () => {
    const lines = applySkuImageFallback(
      [
        { sku: "CERA14_3", imageUrl: null },
        { sku: "KEEP", imageUrl: "https://cdn.shopify.com/keep.jpg" },
        { sku: "MISSING", imageUrl: "" },
      ],
      new Map([
        ["CERA14_3", "https://cdn.shopify.com/cera.jpg"],
        ["KEEP", "https://cdn.shopify.com/other.jpg"],
      ]),
    );

    expect(lines).toEqual([
      { sku: "CERA14_3", imageUrl: "https://cdn.shopify.com/cera.jpg" },
      { sku: "KEEP", imageUrl: "https://cdn.shopify.com/keep.jpg" },
      { sku: "MISSING", imageUrl: "" },
    ]);
  });
});
