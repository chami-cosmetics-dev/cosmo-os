import type { Review, PerformanceSeries, DateParts } from "./types";
import { z } from "@/lib/validation";
import { google, pages, resolveLocation, ShopError, v4, distinctLocations } from "./google";
import { verifyImage } from "./images";

const date = z.object({
  year: z.number().int().min(2000).max(2200),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
});
const time = z
  .object({
    hours: z.number().int().min(0).max(23),
    minutes: z.number().int().min(0).max(59),
    seconds: z.literal(0),
    nanos: z.literal(0),
  })
  .nullish();
export const link = z.union([z.literal(""), z.httpUrl().max(2048)]);
const schedule = z.iso
  .datetime({ offset: true })
  .refine((s) => Date.parse(s) > Date.now(), "Choose a future schedule.")
  .nullish();
const name = z.string().regex(/^accounts\/\d+\/locations\/\d+\/localPosts\/[\w-]+$/);
const summary = z.string().trim().min(1).max(1500);
const post = z.object({
  email: z.email(),
  locationName: z.string().max(255),
  topicType: z.enum(["EVENT", "OFFER", "STANDARD"]),
  summaryText: summary,
  imageUrl: link.default(""),
  ctaUrl: link.default(""),
  ctaActionType: z.enum(["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL", "NONE"]),
  eventData: z
    .object({
      title: z.string().trim().min(1).max(255),
      startDate: date,
      endDate: date,
      startTime: time,
      endTime: time,
    })
    .optional(),
  offerData: z
    .object({ couponCode: z.string().max(200), redeemUrl: link.nullish(), terms: z.string().max(5000) })
    .optional(),
  scheduledTime: schedule,
});

export async function publish(input: unknown) {
  const {
    email,
    locationName,
    topicType,
    summaryText,
    imageUrl,
    ctaUrl,
    ctaActionType,
    eventData,
    offerData,
    scheduledTime,
  } = post.parse(input);
  const location = await resolveLocation(locationName, email);
  const action = topicType !== "OFFER" && ctaActionType !== "NONE";
  if (action && ctaActionType !== "CALL" && !ctaUrl) throw new ShopError("A button URL is required.");
  if (topicType !== "STANDARD" && !eventData) throw new ShopError("Provide a title and dates.");
  if (imageUrl) await verifyImage(imageUrl, scheduledTime);
  const body = {
    languageCode: "en-US",
    summary: summaryText,
    topicType,
    ...(action && {
      callToAction: { actionType: ctaActionType, ...(ctaActionType !== "CALL" && { url: ctaUrl }) },
    }),
    ...(imageUrl && { media: [{ mediaFormat: "PHOTO", sourceUrl: imageUrl }] }),
    ...(scheduledTime && { scheduledTime }),
    ...(topicType !== "STANDARD" &&
      eventData && {
      event: {
        title: eventData.title,
        schedule: {
          startDate: eventData.startDate,
          endDate: eventData.endDate,
          startTime: eventData.startTime || undefined,
          endTime: eventData.endTime || undefined,
        },
      },
    }),
    ...(topicType === "OFFER" &&
      offerData && {
      offer: {
        couponCode: offerData.couponCode || undefined,
        redeemOnlineUrl: offerData.redeemUrl || undefined,
        termsConditions: offerData.terms || undefined,
      },
    }),
  };
  return { apiResponse: await google(location.email, v4 + location.parent + "/localPosts", "POST", body) };
}

export async function changePost(input: unknown, method: string) {
  const data = z
    .object({
      name,
      email: z.email(),
      summaryText: summary.optional(),
      eventTitle: z.string().trim().min(1).max(255).optional(),
      scheduledTime: schedule,
    })
    .parse(input);
  const location = await resolveLocation(data.name, data.email);
  const url = v4 + data.name;
  if (method === "DELETE") return { apiResponse: await google(location.email, url, "DELETE") };
  const updates = {
    ...(data.summaryText && { summary: data.summaryText }),
    ...(data.eventTitle && { event: { title: data.eventTitle } }),
    ...(data.scheduledTime && { scheduledTime: data.scheduledTime }),
  };
  const mask = Object.keys(updates)
    .map((k) => (k === "event" ? "event.title" : k))
    .join(",");
  if (!mask) throw new ShopError("Choose fields to edit.");
  const current = await google(location.email, url);
  const scheduled = data.scheduledTime || current.scheduledTime || current.scheduleTime;
  if (scheduled && Date.parse(scheduled) > Date.now()) {
    for (const media of current.media ?? [])
      await verifyImage(media.sourceUrl || media.googleUrl || "", scheduled);
  }
  return { apiResponse: await google(location.email, url + "?updateMask=" + mask, "PATCH", updates) };
}

export async function listPosts() {
  const shops = await distinctLocations();
  const posts = [],
    fetchErrors = [];
  for (const shop of shops) {
    try {
      const rows = await pages(
        shop.google_email,
        v4 + shop.account_name + "/" + shop.location_name + "/localPosts?pageSize=100",
        "localPosts",
      );
      posts.push(
        ...rows.map((p) => ({
          ...p,
          locationName: shop.location_name,
          locationDisplayName: shop.display_name,
          email: shop.google_email,
        })),
      );
    } catch (e) {
      fetchErrors.push(
        shop.display_name + ": " + (e instanceof ShopError ? e.message : "Unable to load posts."),
      );
    }
  }
  return { posts, fetchErrors };
}

export async function fetchReviewsForLocation(email: string, parent: string, { onlyUnreplied = false } = {}): Promise<Review[]> {
  const reviews = await pages(email, v4 + parent + "/reviews?pageSize=50", "reviews");
  return onlyUnreplied ? reviews.filter((r) => !r.reviewReply) : reviews;
}

const metrics = [
  "WEBSITE_CLICKS",
  "CALL_CLICKS",
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "BUSINESS_DIRECTION_REQUESTS",
];
type Range = {
  startYear: number;
  startMonth: number;
  startDay: number;
  endYear: number;
  endMonth: number;
  endDay: number;
  dailyMetrics?: string[];
};
const performanceBase = "https://businessprofileperformance.googleapis.com/v1/";
function rangeParams(range: Range, monthly = false) {
  const query = new URLSearchParams();
  for (const edge of ["start", "end"] as const) {
    const prefix = monthly ? "monthlyRange." + edge + "Month." : "dailyRange." + edge + "Date.";
    query.set(prefix + "year", String(range[`${edge}Year`]));
    query.set(prefix + "month", String(range[`${edge}Month`]));
    if (!monthly) query.set(prefix + "day", String(range[`${edge}Day`]));
  }
  return query;
}
export async function getShowroomStats(email: string, name: string, range: Range): Promise<PerformanceSeries[]> {
  const query = rangeParams(range);
  for (const metric of range.dailyMetrics ?? metrics) query.append("dailyMetrics", metric);
  const response = await google(
    email,
    performanceBase + name.slice(name.indexOf("locations/")) + ":fetchMultiDailyMetricsTimeSeries?" + query,
  );
  const rows = [];
  for (const group of response.multiDailyMetricTimeSeries ?? []) {
    for (const item of group.dailyMetricTimeSeries ?? [])
      rows.push({
        dailyMetric: item.dailyMetric,
        timeSeries: {
          datedValues: (item.timeSeries?.datedValues ?? []).map((v: { date: DateParts; value?: string }) => ({
            date: v.date,
            value: Number(v.value ?? 0),
          })),
        },
      });
  }
  return rows;
}

export async function performance(query: URLSearchParams) {
  const num = z.coerce.number().int();
  const args = z
    .object({
      email: z.email(),
      locationName: z.string().max(255),
      startYear: num.min(2000),
      endYear: num.max(2200),
      startMonth: num.min(1).max(12),
      endMonth: num.min(1).max(12),
      startDay: num.min(1).max(31),
      endDay: num.min(1).max(31),
    })
    .parse(Object.fromEntries(query));
  const { email, short } = await resolveLocation(args.locationName, args.email);
  const [data, keywords] = await Promise.all([
    getShowroomStats(email, short, args),
    pages(
      email,
      performanceBase + short + "/searchkeywords/impressions/monthly?pageSize=100&" + rangeParams(args, true),
      "searchKeywordsCounts",
    ),
  ]);
  const searchKeywords = keywords.map((k) => ({
    keyword: k.searchKeyword,
    value: Number(k.insightsValue?.value ?? 0),
    threshold: k.insightsValue?.threshold == null ? null : Number(k.insightsValue.threshold),
  }));
  return {
    data,
    searchKeywords: searchKeywords.sort(
      (a, b) => (b.value || b.threshold || 0) - (a.value || a.threshold || 0),
    ),
  };
}
