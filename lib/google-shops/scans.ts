import { prisma } from "@/lib/prisma";
import { z } from "@/lib/validation";
import { ShopError } from "./google";
import { reserve } from "./budget";

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
type Point = z.infer<typeof point>;
type Place = {
  id: string;
  displayName?: { text: string };
  location?: { latitude: number; longitude: number };
};
type Result = Point & {
  rank: number | null;
  status: string;
  apiAttempts?: number;
  matchedBy?: string | null;
  errorType?: string;
  competitors: {
    placeId: string;
    name: string;
    rank: number;
    lat: number | null;
    lng: number | null;
    isTarget: boolean;
    matchedBy: string | null;
  }[];
};
const scanInput = z
  .object({
    center: point,
    gridSize: z.number().int().min(3).max(13),
    spacingKm: z.number().positive(),
    keyword: z.string().trim().max(250),
    targetPlaceId: z.string().min(1).max(256),
    businessName: z.string().trim().min(1).max(300),
    rankOnly: z.boolean(),
    customGrid: z.array(point).min(1).max(169).nullish(),
  })
  .strict();

const KM_PER_DEG_LAT = 111.32;
const PRO_FIELD_MASK = "places.id,places.displayName,places.location";
const ESSENTIALS_FIELD_MASK = "places.id";
const REQUEST_DELAY_MS = 350;

function kmPerDegLng(lat: number) {
  return 111.32 * Math.cos((lat * Math.PI) / 180);
}

function generateGrid(center: Point, gridSize: number, spacingKm: number) {
  const points = [];
  const half = (gridSize - 1) / 2;
  for (let row = -half; row <= half; row++) {
    for (let col = -half; col <= half; col++) {
      const lat = center.lat + (row * spacingKm) / KM_PER_DEG_LAT;
      const lng = center.lng + (col * spacingKm) / kmPerDegLng(center.lat);
      points.push({ lat: parseFloat(lat.toFixed(6)), lng: parseFloat(lng.toFixed(6)) });
    }
  }
  return points;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validateGridPoint(point: Point) {
  return (
    point &&
    typeof point.lat === "number" &&
    typeof point.lng === "number" &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

function errorTypeForStatus(status: number) {
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  if (status === 403) return "forbidden";
  if (status === 400) return "bad_request";
  if (status >= 500) return "server_error";
  return "api_error";
}

function errorSourceForStatus(status: number) {
  if (status === 429) return "google_rate_limit";
  if (status >= 500) return "google_server_error";
  return "client_config_error";
}

async function fetchOnce(url: string, options: RequestInit) {
  try {
    return {
      response: await fetch(url, { ...options, signal: AbortSignal.timeout(12000) }),
      attempts: 1,
      fetchError: null,
    };
  } catch (err) {
    return { response: null, attempts: 1, fetchError: err };
  }
}

function emptyPointResult(point: Point, status: string, extra: Record<string, unknown> = {}) {
  return { lat: point.lat, lng: point.lng, rank: null, status, competitors: [], ...extra };
}

function normalizeBusinessName(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function targetNameCandidates(value: string) {
  const raw = String(value || "");
  return [raw, raw.split(" - ")[0], raw.split(" | ")[0]]
    .map(normalizeBusinessName)
    .filter((name) => name.length >= 5);
}

function placeMatchesTarget(place: Place, targetPlaceId: string, targetBusinessName: string) {
  const placeId = (place.id ?? "").replace("places/", "");
  if (placeId && placeId === targetPlaceId) return { matched: true, matchedBy: "place_id" };
  const placeName = normalizeBusinessName(place.displayName?.text ?? "");
  if (!placeName) return { matched: false, matchedBy: null };
  const nameMatch = targetNameCandidates(targetBusinessName).some(
    (candidate) => placeName === candidate || placeName.includes(candidate) || candidate.includes(placeName),
  );
  return { matched: nameMatch, matchedBy: nameMatch ? "name" : null };
}

function buildSearchRequest(point: Point, keyword: string, apiKey: string, rankOnly = false) {
  const hasKeyword = keyword.trim().length > 0;
  const fieldMask = rankOnly ? ESSENTIALS_FIELD_MASK : PRO_FIELD_MASK;
  const headers = {
    "Content-Type": "application/json",
    "X-Goog-Api-Key": apiKey,
    "X-Goog-FieldMask": fieldMask,
  };
  if (hasKeyword) {
    return {
      requestKind: "Text Search",
      url: "https://places.googleapis.com/v1/places:searchText",
      options: {
        method: "POST",
        headers,
        body: JSON.stringify({
          textQuery: keyword,
          maxResultCount: 20,
          locationBias: { circle: { center: { latitude: point.lat, longitude: point.lng }, radius: 1000.0 } },
        }),
      },
    };
  }
  return {
    requestKind: "Nearby Search",
    url: "https://places.googleapis.com/v1/places:searchNearby",
    options: {
      method: "POST",
      headers,
      body: JSON.stringify({
        maxResultCount: 20,
        locationRestriction: {
          circle: { center: { latitude: point.lat, longitude: point.lng }, radius: 1000.0 },
        },
      }),
    },
  };
}

async function rankAtPoint(
  point: Point,
  keyword: string,
  targetPlaceId: string,
  targetBusinessName: string,
  apiKey: string,
  rankOnly = false,
): Promise<Result> {
  if (!validateGridPoint(point)) {
    return emptyPointResult(point ?? { lat: null, lng: null }, "client_validation_error", {
      errorType: "invalid_coordinates",
      errorSource: "local_validation",
      googleError: { message: "Invalid coordinates; Google was not called." },
      apiAttempts: 0,
    });
  }
  const { url, options } = buildSearchRequest(point, keyword, apiKey, rankOnly);
  const { response: res, attempts: apiAttempts } = await fetchOnce(url, options);
  if (!res?.ok) {
    const httpStatus = res?.status ?? null;
    const googleError = { message: "Places request failed (" + (httpStatus ?? "network error") + ")" };
    return emptyPointResult(point, "api_error", {
      errorType: httpStatus ? errorTypeForStatus(httpStatus) : "network_error",
      httpStatus,
      errorSource: httpStatus ? errorSourceForStatus(httpStatus) : "network_error",
      googleError,
      apiAttempts,
    });
  }
  let places: Place[];
  try {
    const data = z.object({
      places: z.array(z.object({
        id: z.string(),
        displayName: z.object({ text: z.string() }).optional(),
        location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
      })).default([]),
    }).parse(await res.json());
    places = data.places;
  } catch {
    // Headers can succeed before the body times out, is truncated or fails validation.
    // The provider call still counts, and earlier points must still be saved.
    return emptyPointResult(point, "api_error", {
      errorType: "invalid_response",
      errorSource: "google_response",
      googleError: { message: "Places response could not be read. Retry this scan." },
      apiAttempts,
    });
  }
  const exact = places.some((p) => p.id?.replace("places/", "") === targetPlaceId);
  if (places.length === 0) return emptyPointResult(point, "zero_results", { apiAttempts });
  let matchedBy: string | null = null;
  const competitors = places.map((p, idx) => {
    const targetMatch = placeMatchesTarget(p, targetPlaceId, exact ? "" : targetBusinessName);
    if (targetMatch.matched && !matchedBy) matchedBy = targetMatch.matchedBy;
    return {
      placeId: (p.id ?? "").replace("places/", ""),
      name: rankOnly ? `Place ${idx + 1}` : (p.displayName?.text ?? "Unknown"),
      rank: idx + 1,
      lat: rankOnly ? null : (p.location?.latitude ?? null),
      lng: rankOnly ? null : (p.location?.longitude ?? null),
      isTarget: targetMatch.matched,
      matchedBy: targetMatch.matchedBy,
    };
  });
  const idx = competitors.findIndex((comp) => comp.isTarget);
  return {
    lat: point.lat,
    lng: point.lng,
    rank: idx === -1 ? 21 : idx + 1,
    status: "ok",
    competitors: rankOnly ? [] : competitors,
    apiAttempts,
    matchedBy,
  };
}

function buildCompetitorSummaries(gridPoints: Result[], targetPlaceId: string) {
  const map = new Map<
    string,
    { name: string; ranks: number[]; top3: number; lat: number | null; lng: number | null }
  >();
  for (const point of gridPoints) {
    for (const comp of point.competitors) {
      if (comp.placeId === targetPlaceId || comp.isTarget) continue;
      if (!map.has(comp.placeId))
        map.set(comp.placeId, { name: comp.name, ranks: [], top3: 0, lat: comp.lat, lng: comp.lng });
      const entry = map.get(comp.placeId)!;
      entry.ranks.push(comp.rank);
      if (comp.rank <= 3) entry.top3++;
    }
  }
  const totalPoints = gridPoints.length;
  return Array.from(map.entries())
    .map(([placeId, data]) => {
      const missingPoints = totalPoints - data.ranks.length;
      const rankTotal = data.ranks.reduce((s, r) => s + r, 0) + missingPoints * 21;
      return {
        placeId,
        name: data.name,
        avgRank: parseFloat((rankTotal / totalPoints).toFixed(2)),
        bestRank: Math.min(...data.ranks),
        top3Pct: parseFloat(((data.top3 / totalPoints) * 100).toFixed(2)),
        appearances: data.ranks.length,
        lat: data.lat,
        lng: data.lng,
      };
    })
    .sort((a, b) => a.avgRank - b.avgRank || b.appearances - a.appearances || a.bestRank - b.bestRank);
}

export async function scan(input: unknown, signal: AbortSignal) {
  const {
    center,
    gridSize,
    spacingKm,
    targetPlaceId: placeId,
    businessName,
    keyword,
    customGrid,
    rankOnly,
  } = scanInput.parse(input);
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new ShopError("Configure the server Maps key before scanning.", 503);
  const grid = customGrid ?? generateGrid(center, gridSize, spacingKm);
  if (!grid.every(validateGridPoint)) throw new ShopError("Move the grid inside the map bounds.");
  const essentials = !!keyword && rankOnly;
  const release = await reserve(
    !keyword ? "nearbySearchCalls" : essentials ? "textSearchEssentialsCalls" : "textSearchCalls",
    grid.length,
  );
  const gridPoints: Result[] = [];
  let used = 0;
  let stopReason: string | undefined;
  try {
    for (const point of grid) {
      if (signal.aborted) {
        stopReason = "Scan interrupted. These points were not requested.";
        break;
      }
      const result = await rankAtPoint(point, keyword, placeId, businessName, key, essentials);
      used += result.apiAttempts ?? 0;
      gridPoints.push(result);
      if (result.errorType === "rate_limited") {
        stopReason = "Places rate limit reached. Remaining points were not requested.";
        break;
      }
      if (gridPoints.length < grid.length) await sleep(REQUEST_DELAY_MS);
    }
  } finally {
    await release(used);
  }
  if (stopReason) {
    for (const point of grid.slice(gridPoints.length)) {
      gridPoints.push({ ...point, rank: null, status: "api_error", errorType: "not_requested", apiAttempts: 0, competitors: [] });
    }
  }
  const valid = gridPoints.filter((p) => p.status === "ok" && p.rank !== null);
  const avgRank = valid.length
    ? Number((valid.reduce((sum, p) => sum + p.rank!, 0) / valid.length).toFixed(2))
    : null;
  const top3Pct = valid.length
    ? Number(((valid.filter((p) => p.rank! <= 3).length * 100) / valid.length).toFixed(2))
    : 0;
  const saved = await prisma.googleShopScan.create({
    data: {
      center,
      gridSize,
      spacingKm,
      placeId,
      businessName,
      keyword: keyword || "(no keyword)",
      gridPoints,
      competitors: buildCompetitorSummaries(valid, placeId),
      avgRank,
      top3Pct,
      totalPoints: gridPoints.length,
      rankOnly: essentials,
      scanMode: essentials ? "essentials_rank_only" : "pro_full",
    },
    select: { id: true },
  });
  const failed = gridPoints.filter((p) => p.status === "api_error" && p.errorType !== "not_requested").length;
  const warning = stopReason
    ? stopReason + " Completed results have been saved."
    : failed ? `${failed} point${failed === 1 ? "" : "s"} could not be scanned. Completed results have been saved.` : undefined;
  return { ...saved, ...(warning ? { warning } : {}) };
}

export async function places(params: URLSearchParams) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new ShopError("The server Maps key is missing.", 503);
  const id = params.get("id");
  const base = "https://places.googleapis.com/v1/places";
  const url = id
    ? base +
    "/" +
    z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,255}$/)
      .parse(id)
    : base + ":autocomplete";
  const response = await fetch(url, {
    method: id ? "GET" : "POST",
    headers: {
      "X-Goog-Api-Key": key,
      "Content-Type": "application/json",
      "X-Goog-FieldMask": id
        ? "id,displayName,location"
        : "suggestions.placePrediction.placeId,suggestions.placePrediction.text",
    },
    body: id
      ? undefined
      : JSON.stringify({ input: z.string().trim().min(3).max(200).parse(params.get("q")) }),
  });
  if (!response.ok)
    throw new ShopError("Google Places lookup failed. Check API access and quota.", response.status);
  return response.json();
}
