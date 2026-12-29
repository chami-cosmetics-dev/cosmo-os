import { beforeEach, expect, it, vi } from "vitest";
import { list } from "./review-counter";
import { completeReviewCounts } from "./report-snapshot";

const mocks = vi.hoisted(() => ({ reviews: vi.fn(), performance: vi.fn() }));
vi.mock("./business", () => ({ fetchReviewsForLocation: mocks.reviews, getShowroomStats: mocks.performance }));
vi.mock("./google", () => ({ distinctLocations: async () => [{
  location_name: "locations/1", account_name: "accounts/2", google_email: "fixture@example.com", display_name: "Shop",
}] }));

beforeEach(() => {
  mocks.reviews.mockReset().mockResolvedValue([]);
  mocks.performance.mockReset().mockResolvedValue([]);
});
async function counter() {
  return (await list(new Request("https://fixture.invalid?startDate=2026-01-01&endDate=2026-01-31"))).json();
}

it("keeps successful empty review and performance responses as real zeros", async () => {
  const data = await counter();
  expect(data.counts["locations/1"]).toMatchObject({ collected: 0, totalReviews: 0, calls: 0, errors: [] });
  expect(completeReviewCounts(data.counts["locations/1"])).toBe(true);
});

it("returns unavailable totals, not zero, when reviews cannot be fetched", async () => {
  mocks.reviews.mockRejectedValue(new Error("Provider unavailable"));
  const data = await counter();
  expect(data.counts["locations/1"]).toMatchObject({ collected: null, totalReviews: null, calls: 0 });
  expect(data.fetchErrors[0]).toContain("Provider unavailable");
  expect(completeReviewCounts(data.counts["locations/1"])).toBe(false);
});

it("blocks a partial snapshot when performance fails even though reviews succeeded", async () => {
  mocks.performance.mockRejectedValue(new Error("Performance unavailable"));
  const data = await counter();
  expect(data.counts["locations/1"]).toMatchObject({ collected: 0, totalReviews: 0, calls: null });
  expect(completeReviewCounts(data.counts["locations/1"])).toBe(false);
});
