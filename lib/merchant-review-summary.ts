export type ReviewSummaryRange = { from: string; to: string };
export type ReviewSummaryMerchant = { id: string; name: string };
export type ReviewSummaryOrder = {
  id: string; reference: string; deliveredAt: string | null; eligible: boolean;
  merchant: ReviewSummaryMerchant; status: string; itemIds: string[];
};
export type ReviewSummaryReview = {
  id: string; storeLocationId: string; reviewId: string | null; orderId: string;
  lineItemId: string | null; status: string; completedAt: string | null; postedAt: string | null;
  productTitle: string; sku: string | null; productId?: string;
};
export type ReviewSummaryRow = {
  merchantId: string; merchant: string; pending: number; reviewed: number; followUp: number; noResponse: number;
  allStatuses: number; totalNewOrders: number; oldOrders: number; totalOrders: number; reviewsCollected: number; percentage: number | null;
};
export type MerchantReviewSummary = {
  range: ReviewSummaryRange; generatedAt: string; rows: ReviewSummaryRow[]; total: ReviewSummaryRow;
  cosmoReviewCount: number; missingReviewDates: number;
  cosmoReviewReferences: Array<{ reviewId: string; storeLocationId: string; productId: string }>;
  excludedCosmoReviewCount?: number;
  savedAt?: string;
  customer: { status: "not_loaded" | "ready"; totalReviews: number | null; count: number | null; checkedAt: string | null; message?: string; productsChecked?: number };
  orders: Array<{ reference: string; merchantId: string; merchant: string; deliveredAt: string; category: "New" | "Old"; status: string }>;
  reviews: Array<{ reviewId: string; storeLocationId: string; merchantId: string; merchant: string; order: string; product: string; sku: string; postedAt: string; action: string }>;
};

export const reviewSummaryColumns = [
  { key: "pending", label: "Pending Status" }, { key: "reviewed", label: "Reviewed" },
  { key: "followUp", label: "Follow up" }, { key: "noResponse", label: "No response" },
  { key: "allStatuses", label: "All Statuses" }, { key: "totalNewOrders", label: "Total New Orders" },
  { key: "oldOrders", label: "Old Orders" }, { key: "totalOrders", label: "Total Orders" },
  { key: "reviewsCollected", label: "Reviews Collected" }, { key: "percentage", label: "As a Percentage" },
] as const;

export const reviewSummaryNotes = [
  "Report dates include both the first and last day, in Sri Lanka time. Regenerate the report to change the dates.",
  "Pending Status, Reviewed, Follow up and No response count the saved saved order statuses, matching the Merchant Reviews dashboard for the same orders. Reviewed includes manually reviewed orders, even without linked TrustShop reviews.",
  "Old Orders counts distinct orders completed before report start with a review posted in the period. Total Orders = Total New Orders + Old Orders.",
  "Reviews Collected counts distinct TrustShop reviews posted in the period, including reviews for other SKUs. Credit goes to the assigned merchant; unassigned orders use the review queue attribution.",
  "As a Percentage = Reviews Collected / Total Orders. It can exceed 100% because an order can have several product reviews. No orders means no percentage.",
  "Customer = TrustShop product reviews posted in the period minus distinct reviews written or claimed in this app in the same period. Customer reviews are not stored.",
  "Call statuses and merchant assignments reflect current saved records. Review dates are TrustShop posting dates, not claim dates.",
  "Only users with Merchant-level roles and DM General are included. Customer subtraction still excludes all reviews already written or claimed in this app, including excluded staff.",
];

export function summaryDateRange(from: string, to: string) {
  for (const date of [from, to]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw new Error("Choose valid report start and end dates.");
    }
  }
  if (from > to) throw new Error("Report start must be on or before report end.");
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000);
  return { start, end };
}

const emptyRow = (merchant: ReviewSummaryMerchant): ReviewSummaryRow => ({ merchantId: merchant.id, merchant: merchant.name,
  pending: 0, reviewed: 0, followUp: 0, noResponse: 0, allStatuses: 0, totalNewOrders: 0, oldOrders: 0, totalOrders: 0, reviewsCollected: 0, percentage: null });

export function buildMerchantReviewSummary(range: ReviewSummaryRange, orders: ReviewSummaryOrder[], reviews: ReviewSummaryReview[], now = new Date()): MerchantReviewSummary {
  const { start, end } = summaryDateRange(range.from, range.to);
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const rows = new Map<string, ReviewSummaryRow>();
  const rowFor = (merchant: ReviewSummaryMerchant) => {
    let row = rows.get(merchant.id);
    if (!row) { row = emptyRow(merchant); rows.set(merchant.id, row); }
    return row;
  };
  const valid = new Map<string, ReviewSummaryReview>();
  for (const review of reviews) {
    if (review.reviewId && review.completedAt && ["submitted", "claimed"].includes(review.status)) {
      valid.set(`${review.storeLocationId}:${review.reviewId}`, review);
    }
  }
  const oldOrders = new Set<string>();
  const orderDetails: MerchantReviewSummary["orders"] = [];
  const reviewDetails: MerchantReviewSummary["reviews"] = [];
  const cosmoReviewReferences: MerchantReviewSummary["cosmoReviewReferences"] = [];
  let missingReviewDates = 0;
  for (const review of valid.values()) {
    const posted = review.postedAt ? new Date(review.postedAt) : null;
    if (!posted || Number.isNaN(posted.getTime())) { missingReviewDates++; continue; }
    if (posted >= end) continue;
    if (posted < start) continue;
    cosmoReviewReferences.push({ reviewId: review.reviewId!, storeLocationId: review.storeLocationId, productId: review.productId ?? "" });
    const order = orderById.get(review.orderId);
    const merchant = order?.merchant ?? { id: "__unassigned", name: "Unassigned" };
    rowFor(merchant).reviewsCollected++;
    reviewDetails.push({ reviewId: review.reviewId!, storeLocationId: review.storeLocationId, merchantId: merchant.id, merchant: merchant.name, order: order?.reference ?? review.orderId,
      product: review.productTitle, sku: review.sku ?? "", postedAt: posted.toISOString(), action: review.status === "claimed" ? "Claimed" : "Written" });
    if (order?.eligible && order.deliveredAt && new Date(order.deliveredAt) < start) oldOrders.add(order.id);
  }
  for (const order of orderById.values()) {
    if (!order.eligible || !order.deliveredAt) continue;
    const delivered = new Date(order.deliveredAt);
    if (delivered >= start && delivered < end) {
      const row = rowFor(order.merchant);
      const status = order.status === "reviewed" ? "Reviewed" : order.status === "follow_up" ? "Follow up"
        : order.status === "no_response" ? "No response" : "Pending";
      if (status === "Reviewed") row.reviewed++;
      else if (status === "Follow up") row.followUp++;
      else if (status === "No response") row.noResponse++;
      else row.pending++;
      orderDetails.push({ reference: order.reference, merchantId: order.merchant.id, merchant: order.merchant.name, deliveredAt: order.deliveredAt, category: "New", status });
    } else if (oldOrders.has(order.id)) {
      rowFor(order.merchant).oldOrders++;
      orderDetails.push({ reference: order.reference, merchantId: order.merchant.id, merchant: order.merchant.name, deliveredAt: order.deliveredAt, category: "Old", status: "Review collected in period" });
    }
  }
  const result = [...rows.values()].sort((a, b) => a.merchant.localeCompare(b.merchant));
  const total = emptyRow({ id: "__total", name: "Total" });
  for (const row of result) {
    row.allStatuses = row.pending + row.reviewed + row.followUp + row.noResponse;
    row.totalNewOrders = row.allStatuses;
    row.totalOrders = row.totalNewOrders + row.oldOrders;
    row.percentage = row.totalOrders ? row.reviewsCollected / row.totalOrders : null;
    for (const key of ["pending", "reviewed", "followUp", "noResponse", "allStatuses", "totalNewOrders", "oldOrders", "totalOrders", "reviewsCollected"] as const) total[key] += row[key];
  }
  total.percentage = total.totalOrders ? total.reviewsCollected / total.totalOrders : null;
  return { range, generatedAt: now.toISOString(), rows: result, total, cosmoReviewCount: reviewDetails.length, cosmoReviewReferences, missingReviewDates,
    customer: { status: "not_loaded", totalReviews: null, count: null, checkedAt: null }, orders: orderDetails, reviews: reviewDetails };
}

export function filterReviewSummaryMerchants(report: MerchantReviewSummary, merchantIds: Set<string>): MerchantReviewSummary {
  const include = (id: string) => id === "__dm_general" || merchantIds.has(id);
  const rows = report.rows.filter((row) => include(row.merchantId));
  const total = emptyRow({ id: "__total", name: "Total" });
  for (const row of rows) for (const key of ["pending", "reviewed", "followUp", "noResponse", "allStatuses", "totalNewOrders", "oldOrders", "totalOrders", "reviewsCollected"] as const) total[key] += row[key];
  total.percentage = total.totalOrders ? total.reviewsCollected / total.totalOrders : null;
  const reviews = report.reviews.filter((r) => include(r.merchantId));
  return { ...report, rows, total, orders: report.orders.filter((o) => include(o.merchantId)), reviews,
    excludedCosmoReviewCount: report.cosmoReviewCount - reviews.length };
}
