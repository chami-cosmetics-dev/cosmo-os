import { beforeEach, expect, it, vi } from "vitest";
import { reports } from "./settings";

const table = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { googleShopReviewReport: table } }));
vi.mock("./google", () => ({ ShopError: class extends Error {} }));
vi.mock("./business", () => ({ link: {} }));

const locations = [{ locationName: "locations/1", displayName: "Shop", googleEmail: "fixture@example.com" }];
const input = {
  title: "January", startDate: "2026-01-01", endDate: "2026-01-31", monthLabel: "January", locations,
  manualValues: {}, computedValues: { "locations/1": { totalReviewsCollected: 0, totalReviewsAsOfNow: 0 } },
};
const row = { ...input, id: "saved", startDate: new Date(input.startDate), endDate: new Date(input.endDate) };
beforeEach(() => {
  vi.clearAllMocks();
  table.findUniqueOrThrow.mockResolvedValue(row);
  table.create.mockImplementation(async ({ data }) => ({ ...data, id: "saved" }));
  table.update.mockImplementation(async ({ data }) => ({ ...row, ...data }));
});

it.each(["POST", "PATCH"])("rejects missing and failed computed values before %s writes", async (method) => {
  for (const computedValues of [
    {},
    { "locations/1": { totalReviewsCollected: null, totalReviewsAsOfNow: null } },
    { "locations/1": { totalReviewsCollected: 0, totalReviewsAsOfNow: 0, errors: ["performance failed"] } },
  ]) {
    await expect(reports(method, method === "PATCH" ? "saved" : undefined, { ...input, computedValues })).rejects.toThrow();
  }
  expect(table.create).not.toHaveBeenCalled();
  expect(table.update).not.toHaveBeenCalled();
});

it("accepts real zero totals and preserves optional legacy metrics", async () => {
  const created = await reports("POST", undefined, input);
  expect(created).toMatchObject({ report: { computedValues: input.computedValues } });
  const computedValues = { "locations/1": { totalReviewsCollected: 0, totalReviews: 4, calls: null } };
  expect(await reports("PATCH", "saved", { ...input, computedValues })).toMatchObject({ report: { computedValues } });
});
