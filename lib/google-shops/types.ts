/** Serializable contracts shared by the Google Shops routes and client screens. */
export type ShopLocation = {
  id: string; location_name: string; account_name: string; display_name: string;
  google_email: string; is_enabled: boolean; address: string | null; cta_url: string | null;
};
export type ReportLocation = Pick<ShopLocation, "location_name" | "display_name" | "google_email">;
export type SelectedLocation = { id: string; locationName: string; email: string; displayName: string; address: string | null };
export type DateParts = { year: number; month: number; day: number };
export type MetricPoint = { date: DateParts; value: number };
export type PerformanceSeries = { dailyMetric: string; timeSeries?: { datedValues?: MetricPoint[] } };
export type SearchKeyword = { keyword: string; value: number; threshold: number | null };
export type PerformancePayload = { rows: PerformanceSeries[]; searchKeywords: SearchKeyword[] };
export type Review = {
  name: string; starRating: string; comment?: string; createTime?: string; updateTime?: string;
  reviewMediaItems?: { thumbnailUrl: string }[];
  reviewer?: { displayName?: string; profilePhotoUrl?: string };
  reviewReply?: { comment: string; updateTime?: string };
  locationName: string; locationDisplayName: string; email: string;
};
export type ReviewMarker = { name: string; createTime: string };
export type PerformanceCounts = {
  rating?: number | null; googleSearchMobile?: number | null; googleSearchDesktop?: number | null;
  googleMapsMobile?: number | null; googleMapsDesktop?: number | null; calls?: number | null;
  chatClicks?: number | null; directions?: number | null; websiteClicks?: number | null;
};
export type ReviewCounts = PerformanceCounts & {
  collected: number | null; totalReviews: number | null; reviewMarkers: ReviewMarker[];
  lastCountedReview?: ReviewMarker | null; lastMonth?: number | null; manualCalculatedReviews?: number | null;
  errors?: string[];
};
export type ComputedValues = PerformanceCounts & {
  errors?: string[];
  totalCustomers?: number | null; totalReviewsCollected?: number | null; totalReviewsAsOfNow?: number | null;
  totalReviews?: number | null; totalReviewsLastMonth?: number | null; manuallyCalculatedReviews?: number | null;
  actualReviewsSincePreviousReport?: number | null; deletedReviews?: number | null; conversionRate?: number | null;
  engagementPer100Views?: number | null; reviewMarkers?: ReviewMarker[]; lastCountedReview?: ReviewMarker | null;
};
export type ManualValues = Record<string, Record<string, string | number | null>>;
export type ReviewReport = {
  id: string; title: string; startDate: string; endDate: string; monthLabel: string; createdAt: string;
  locations: { locationName: string; displayName: string; googleEmail: string }[];
  manualValues: ManualValues; computedValues: Record<string, ComputedValues>;
};
export type Point = { lat: number; lng: number };
export type Competitor = {
  placeId: string; name: string; rank: number; lat: number | null; lng: number | null;
  isTarget?: boolean; matchedBy?: string | null;
};
export type GridPoint = Point & {
  rank: number | null; status?: string; errorType?: string; httpStatus?: number; errorSource?: string;
  googleError?: { message?: string }; apiAttempts?: number; matchedBy?: string | null; competitors: Competitor[];
};
export type CompetitorSummary = Omit<Competitor, "rank"> & {
  key?: string; avgRank: number; bestRank: number; top3Pct: number; appearances: number;
};
export type Scan = {
  id: string; businessName: string; keyword: string; placeId: string; createdAt: string;
  center: Point; totalPoints: number; gridSize: number; spacingKm: number; rankOnly: boolean;
  avgRank: number | null; top3Pct: number | null; gridPoints: GridPoint[]; competitors: CompetitorSummary[];
  warning?: string;
};
export type LocalPost = {
  name: string; email: string; locationName: string; locationDisplayName: string; topicType?: string;
  summary?: string; state?: string; lifecycleState?: string; status?: string;
  scheduledTime?: string; scheduleTime?: string; createTime?: string;
  event?: { title?: string }; offer?: { couponCode?: string }; media?: { sourceUrl?: string; googleUrl?: string }[];
};
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
