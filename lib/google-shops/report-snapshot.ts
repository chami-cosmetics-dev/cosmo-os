import { isFiniteNumber } from "./types";
import type { ComputedValues, ReviewCounts } from "./types";

/** A successful empty response is complete; an unavailable response is not. */
export function completeReviewCounts(counts: ReviewCounts | undefined) {
  return !!counts && !counts.errors?.length &&
    isFiniteNumber(counts.collected) && isFiniteNumber(counts.totalReviews);
}

/** Frozen values must not depend on subsequently created or edited reports. */
export function snapshotReviewMetrics(values: ComputedValues, manualOverride?: number | null) {
  const collected = values.totalReviewsCollected ?? null;
  const manualCount = manualOverride === undefined ? values.manuallyCalculatedReviews ?? null : manualOverride;
  return {
    lastMonth: values.totalReviewsLastMonth ?? null,
    asOfNow: values.totalReviewsAsOfNow ?? values.totalReviews ?? null,
    collected,
    manualCount,
    newSincePrevious: values.actualReviewsSincePreviousReport ?? null,
    lastCountedReview: values.lastCountedReview ?? null,
    deleted: manualOverride === undefined
      ? values.deletedReviews ?? null
      : manualCount === null || collected === null ? null : manualCount - collected,
  };
}

export function completeComputedValues(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return isFiniteNumber(row.totalReviewsCollected) &&
    isFiniteNumber(row.totalReviewsAsOfNow ?? row.totalReviews) &&
    (row.errors === undefined || (Array.isArray(row.errors) && row.errors.length === 0));
}
