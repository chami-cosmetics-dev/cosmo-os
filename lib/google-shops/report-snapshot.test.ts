import { expect, it } from "vitest";
import { completeReviewCounts, completeComputedValues, snapshotReviewMetrics } from "./report-snapshot";
import type { ComputedValues } from "./types";

it("accepts real zeros but rejects unavailable or partially failed results", () => {
  const zero = { collected: 0, totalReviews: 0, reviewMarkers: [] };
  expect(completeReviewCounts(zero)).toBe(true);
  expect(completeReviewCounts(undefined)).toBe(false);
  expect(completeReviewCounts({ ...zero, collected: null, totalReviews: null })).toBe(false);
  expect(completeReviewCounts({ ...zero, errors: ["performance: unavailable"] })).toBe(false);
  expect(completeComputedValues({ totalReviewsCollected: 0, totalReviewsAsOfNow: 0 })).toBe(true);
  expect(completeComputedValues({ totalReviewsCollected: null, totalReviewsAsOfNow: null })).toBe(false);
  expect(completeComputedValues({ totalReviewsCollected: 0, totalReviews: 0, errors: ["failed"] })).toBe(false);
});

it("preserves every stored review metric, including nulls, independently of current history", () => {
  const frozen: ComputedValues = {
    totalReviewsLastMonth: 100, totalReviewsAsOfNow: 110, totalReviewsCollected: 10,
    manuallyCalculatedReviews: 10, actualReviewsSincePreviousReport: 3, deletedReviews: 0,
    lastCountedReview: { name: "r1", createTime: "2026-01-01T00:00:00Z" },
  };
  expect(snapshotReviewMetrics(frozen)).toEqual({
    lastMonth: 100, asOfNow: 110, collected: 10, manualCount: 10, newSincePrevious: 3,
    deleted: 0, lastCountedReview: frozen.lastCountedReview,
  });
  expect(snapshotReviewMetrics({ ...frozen, deletedReviews: null }).deleted).toBeNull();
  expect(snapshotReviewMetrics({ totalReviews: 25 }).asOfNow).toBe(25);
});

it("only recalculates the edited manual count and its dependent deleted count", () => {
  const frozen: ComputedValues = {
    totalReviewsLastMonth: 100, totalReviewsAsOfNow: 110, totalReviewsCollected: 10,
    manuallyCalculatedReviews: 10, deletedReviews: 0, actualReviewsSincePreviousReport: 3,
  };
  expect(snapshotReviewMetrics(frozen, 12)).toMatchObject({
    lastMonth: 100, asOfNow: 110, collected: 10, manualCount: 12, deleted: 2, newSincePrevious: 3,
  });
  expect(snapshotReviewMetrics(frozen, null)).toMatchObject({ manualCount: null, deleted: null, collected: 10 });
  expect(frozen.manuallyCalculatedReviews).toBe(10);
});
