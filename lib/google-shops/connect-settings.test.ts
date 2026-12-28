import { beforeEach, expect, it, vi } from "vitest";
import { connections, connectionList } from "./settings";

const db = vi.hoisted(() => ({ update: vi.fn(), list: vi.fn(), setting: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  googleShopLocation: { update: db.update },
  googleShopConnection: { findMany: db.list },
  googleShopSetting: { findUnique: db.setting },
} }));
beforeEach(() => { vi.clearAllMocks(); });

it("enables a location without clearing or overwriting its CTA URL", async () => {
  const id = "cm123456789012345678901234";
  db.update.mockResolvedValue({ id, isEnabled: false, ctaUrl: "https://example.org/shop" });
  const result = await connections("PATCH", new URLSearchParams(), { id, isEnabled: false, ctaUrl: "" });
  expect(db.update).toHaveBeenCalledWith({ where: { id }, data: { isEnabled: false } });
  expect(result).toMatchObject({ ctaUrl: "https://example.org/shop" });
});

it("does not load unrelated CTA settings for the Connect page", async () => {
  db.list.mockResolvedValue([]);
  await expect(connectionList()).resolves.toEqual({ connections: [] });
  expect(db.setting).not.toHaveBeenCalled();
});
