import type { ShopLocation, Review } from "./types";

import { NextResponse } from "next/server";
import { fetchReviewsForLocation } from "./business";
import { distinctLocations as enabled } from "./google";

const LOCATION_BATCH_SIZE = 3;

function parseDateBoundary(value: string, boundary: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const suffix = boundary === "end" ? "T23:59:59.999+05:30" : "T00:00:00.000+05:30";
  const date = new Date(`${value}${suffix}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isWithinDateRange(review: Review, start: Date | null, end: Date | null) {
  const createdAt = new Date(review.createTime ?? 0);
  if (Number.isNaN(createdAt.getTime())) return false;
  if (start && createdAt < start) return false;
  if (end && createdAt > end) return false;
  return true;
}

async function fetchLocationReviews(loc: ShopLocation, onlyUnreplied: boolean) {
  const parent = loc.location_name.startsWith("accounts/")
    ? loc.location_name
    : `${loc.account_name}/${loc.location_name}`;
  const reviews = await fetchReviewsForLocation(loc.google_email, parent, { onlyUnreplied });
  return reviews.map((r) => ({
    ...r,
    locationName: loc.location_name,
    locationDisplayName: loc.display_name,
    email: loc.google_email,
  }));
}

export async function list(request: Request) {
  const { searchParams } = new URL(request.url);
  const view = searchParams.get("view") === "all" ? "all" : "unresponded";
  const startDate = searchParams.get("startDate") ?? "";
  const endDate = searchParams.get("endDate") ?? "";
  const start = parseDateBoundary(startDate, "start");
  const end = parseDateBoundary(endDate, "end");
  if ((startDate && !start) || (endDate && !end)) {
    return NextResponse.json({ error: "Dates must use YYYY-MM-DD format." }, { status: 400 });
  }
  if (start && end && start > end) {
    return NextResponse.json({ error: "Start date must be before or equal to end date." }, { status: 400 });
  }
  const onlyUnreplied = view !== "all";
  const locations = await enabled();
  if (!locations?.length) return NextResponse.json({ reviews: [] });

  const results = [];
  for (let i = 0; i < locations.length; i += LOCATION_BATCH_SIZE) {
    const batch = locations.slice(i, i + LOCATION_BATCH_SIZE);
    const batchResults = await Promise.allSettled(
      batch.map((loc) => fetchLocationReviews(loc, onlyUnreplied)),
    );
    results.push(...batchResults.map((result, index) => ({ result, location: batch[index] })));
  }

  const reviews = results
    .flatMap(({ result }) => result.status === "fulfilled" ? result.value : [])
    .filter((review) => (!start && !end) || isWithinDateRange(review, start, end));

  const fetchErrors = results
    .map(({ result, location }) =>
      result.status === "rejected"
        ? `${location.display_name}: ${result.reason?.message ?? result.reason}`
        : null,
    )
    .filter(Boolean);

  return NextResponse.json({
    view,
    startDate,
    endDate,
    reviews,
    fetchErrors: fetchErrors.length ? fetchErrors : undefined,
  });
}
