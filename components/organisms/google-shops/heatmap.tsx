"use client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import { getShopJson } from "@/lib/google-shops/client-data";

import type { Competitor, GridPoint, Scan } from "@/lib/google-shops/types";
import { errorMessage } from "@/lib/google-shops/types";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { ShopMap, MapMarker } from "@/lib/google-shops/maps-types";

// Helpers
function rankBg(rank: number | null, status = "ok") {
  if (status === "api_error") return "#7c2d12";
  if (status === "zero_results") return "#6b7280";
  if (rank !== null && rank >= 1 && rank <= 3) return "#4caf50";
  if (rank !== null && rank >= 4 && rank <= 10) return "#ff9800";
  if (rank !== null && rank >= 11 && rank <= 20) return "#f44336";
  return "#9e9e9e";
}

function rankBadgeClass(rank: number | null | undefined) {
  if (typeof rank !== "number")
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300";
  if (rank <= 5)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300";
  if (rank <= 13)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300";
  return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300";
}

function top3BadgeClass(pct: number | null | undefined) {
  if (typeof pct === "number" && pct >= 50)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300";
  if (typeof pct === "number" && pct >= 15)
    return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300";
  return "inline-flex min-w-10 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300";
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function businessKey(business: { placeId?: string; name?: string } | null | undefined) {
  return business?.placeId || business?.name || "";
}

function findPointBusinessRank(point: GridPoint, activeBusinessKey: string) {
  if (!activeBusinessKey) return point.rank;
  const match = (point.competitors || []).find((comp) => businessKey(comp) === activeBusinessKey);
  return match?.rank ?? 21;
}

function formatRank(rank: number | null | undefined) {
  if (typeof rank !== "number") return "-";
  return rank > 20 ? "20+" : rank;
}

function pointStatus(point: GridPoint) {
  if (point.errorType === "not_requested") return "not_requested";
  return point?.status || "ok";
}

function formatPointLabel(point: GridPoint, rank: number | null) {
  const status = pointStatus(point);
  if (point.errorType === "not_requested") return "—";
  if (status === "api_error") return "ERR";
  if (status === "zero_results") return "0";
  return String(formatRank(rank));
}

function formatPointStatus(point: GridPoint, rank: number | null) {
  const status = pointStatus(point);
  if (point.errorType === "not_requested") return "Not scanned (scan interrupted)";
  if (status === "api_error") return `API Error${point.httpStatus ? ` ${point.httpStatus}` : ""}`;
  if (status === "zero_results") return "Zero Results";
  return rank === null || rank > 20 ? "Not Ranking" : "Ranking";
}
function buildCompetitorSummaries(gridPoints: GridPoint[], targetPlaceId: string) {
  const map = new Map<string, { placeId: string; name: string; ranks: number[]; top3: number; lat: number | null; lng: number | null }>();
  for (const point of gridPoints) {
    for (const comp of point.competitors || []) {
      if (comp.placeId === targetPlaceId || comp.isTarget) continue;
      const key = businessKey(comp);
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          placeId: comp.placeId,
          name: comp.name,
          ranks: [],
          top3: 0,
          lat: comp.lat,
          lng: comp.lng,
        });
      }
      const entry = map.get(key)!;
      entry.ranks.push(comp.rank);
      if (comp.rank !== undefined && comp.rank <= 3) entry.top3++;
    }
  }

  const totalPoints = gridPoints.length || 1;
  return Array.from(map.entries())
    .map(([key, data]) => {
      const missingPoints = totalPoints - data.ranks.length;
      const rankTotal = data.ranks.reduce((s, r) => s + r, 0) + missingPoints * 21;
      const avgRank = rankTotal / totalPoints;
      return {
        key,
        placeId: data.placeId,
        name: data.name,
        avgRank: parseFloat(avgRank.toFixed(2)),
        bestRank: Math.min(...data.ranks),
        top3Pct: parseFloat(((data.top3 / totalPoints) * 100).toFixed(2)),
        appearances: data.ranks.length,
        lat: data.lat,
        lng: data.lng,
      };
    })
    .sort((a, b) => a.avgRank - b.avgRank || b.appearances - a.appearances || a.bestRank - b.bestRank);
}

export default function HeatmapDetailPage({ params, canManage }: { params: Promise<{ id: string }>; canManage: boolean }) {
  const { id } = use(params);
  const router = useRouter();

  const [scan, setScan] = useState<Scan | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hideColors, setHideColors] = useState(false);
  const [selectedPointIndex, setSelectedPointIndex] = useState<number | null>(null);
  const [selectedBusinessKey, setSelectedBusinessKey] = useState("");

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<ShopMap | null>(null);
  const markersRef = useRef<MapMarker[]>([]);
  const [mapsLoaded, setMapsLoaded] = useState(
    () => typeof window !== "undefined" && Boolean(window.google?.maps),
  );

  // Fetch scan data
  useEffect(() => {
    getShopJson<Scan>(`scans/${encodeURIComponent(id)}`, "Could not load this scan.")
      .then((data) => {
        setScan(data);
        setLoading(false);
      })
      .catch((error) => {
        setError(errorMessage(error));
        setLoading(false);
      });
  }, [id]);

  // Load Google Maps
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (mapsLoaded) return;
    if (window.google?.maps) {
      queueMicrotask(() => setMapsLoaded(true));
      return;
    }
    if (window.__gmapsLoading) {
      const interval = setInterval(() => {
        if (window.google?.maps) {
          setMapsLoaded(true);
          clearInterval(interval);
        }
      }, 200);
      return () => clearInterval(interval);
    }

    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      queueMicrotask(() => setError("The Google Maps browser key is missing."));
      return;
    }

    window.__gmapsLoading = true;
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places,marker`;
    script.async = true;
    script.defer = true;
    script.onload = () => setMapsLoaded(true);
    script.onerror = () => {
      window.__gmapsLoading = false;
      setError("Google Maps failed to load.");
    };
    document.head.appendChild(script);
  }, [mapsLoaded]);

  // Render map with grid overlay
  useEffect(() => {
    if (!mapsLoaded || !scan || !mapContainerRef.current) return;
    if (!window.google?.maps) return;

    // Create map if needed
    if (!mapRef.current) {
      mapRef.current = new window.google.maps.Map(mapContainerRef.current, {
        center: { lat: scan.center.lat, lng: scan.center.lng },
        zoom: 12,
        mapId: "rank-heatmap",
        disableDefaultUI: false,
        zoomControl: true,
        mapTypeControl: false,
        streetViewControl: false,
      });
    }

    // Clear old markers
    markersRef.current.forEach((m) => {
      if (m.setMap) m.setMap(null);
      else m.map = null;
    });
    markersRef.current = [];

    // Add grid markers
    scan.gridPoints.forEach((point, pointIndex) => {
      const rank = findPointBusinessRank(point, selectedBusinessKey);
      const status = pointStatus(point);
      const bg = hideColors ? "#9e9e9e" : rankBg(rank, status);
      const label = formatPointLabel(point, rank);
      const isSelected = selectedPointIndex === pointIndex;

      const markerContent = document.createElement("div");
      markerContent.className =
        "grid size-9 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow-md";
      markerContent.style.backgroundColor = bg;
      markerContent.style.cursor = "pointer";
      markerContent.style.boxShadow = isSelected
        ? "0 0 0 3px #0ea5e9, 0 8px 18px rgba(14, 165, 233, 0.35)"
        : "";
      markerContent.style.transform = isSelected ? "scale(1.12)" : "";
      markerContent.textContent = label;
      markerContent.title = `Point ${pointIndex + 1}: ${formatPointStatus(point, rank)}`;
      markerContent.addEventListener("click", () => setSelectedPointIndex(pointIndex));

      try {
        const marker = new window.google.maps.marker.AdvancedMarkerElement({
          map: mapRef.current,
          position: { lat: point.lat, lng: point.lng },
          content: markerContent,
          title: `Point ${pointIndex + 1}: ${formatPointStatus(point, rank)}`,
          zIndex: isSelected ? 200 : 1,
        });
        marker.addListener?.("click", () => setSelectedPointIndex(pointIndex));
        markersRef.current.push(marker);
      } catch {
        const marker = new window.google.maps.Marker({
          map: mapRef.current,
          position: { lat: point.lat, lng: point.lng },
          label: String(label),
          icon: {
            path: window.google.maps.SymbolPath.CIRCLE,
            scale: 17,
            fillOpacity: 1,
            fillColor: bg,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
        });
        marker.addListener("click", () => setSelectedPointIndex(pointIndex));
        markersRef.current.push(marker);
      }
    });

    // Fit bounds
    const bounds = new window.google.maps.LatLngBounds();
    scan.gridPoints.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    if (!mapRef.current.__boundsFit) {
      mapRef.current.fitBounds(bounds, 40);
      mapRef.current.__boundsFit = true;
    }
  }, [mapsLoaded, scan, hideColors, selectedPointIndex, selectedBusinessKey]);

  // Delete handler
  const handleDelete = useCallback(async () => {
    if (!confirm("Delete this heatmap?")) return;
    setDeleting(true);
    try {
      const result = await fetch(`/api/google-shops/scans/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!result.ok) throw new Error("Unable to delete this scan.");
      notify.success("Scan deleted.");
      router.push("/dashboard/google-shops/scans");
    } catch (error) {
      notify.error(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }, [id, router]);

  // Loading / Error states
  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (error || !scan) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <p className="text-red-500">{error || "Something went wrong."}</p>
        <Link href="/dashboard/google-shops/scans" className="text-sky-500 hover:underline text-sm">
          Back to Heatmaps
        </Link>
      </div>
    );
  }

  // Computed values
  const gridArea = (scan.gridSize * scan.spacingKm) ** 2;
  const betweenPoints = scan.spacingKm * 1000;
  const displayCompetitors = buildCompetitorSummaries(
    scan.gridPoints.filter((point) => pointStatus(point) === "ok"),
    scan.placeId,
  );
  const activeBusiness = selectedBusinessKey
    ? displayCompetitors.find((comp) => businessKey(comp) === selectedBusinessKey)
    : null;
  const activeBusinessName = activeBusiness?.name || scan.businessName;
  const activePlaceId = activeBusiness?.placeId || scan.placeId;
  const validPoints = scan.gridPoints.filter((point) => pointStatus(point) === "ok");
  const activePointRanks = validPoints.map((point) => findPointBusinessRank(point, selectedBusinessKey));
  const top3Count = activePointRanks.filter((rank) => rank !== null && rank <= 3).length;
  const notRankingCount = activePointRanks.filter((rank) => rank !== null && rank > 20).length;
  const failedPointCount = scan.gridPoints.filter((point) => pointStatus(point) === "api_error").length;
  const unrequestedPointCount = scan.gridPoints.filter((point) => pointStatus(point) === "not_requested").length;
  const zeroResultCount = scan.gridPoints.filter((point) => pointStatus(point) === "zero_results").length;
  const selectedPoint = selectedPointIndex === null ? null : scan.gridPoints[selectedPointIndex];
  const selectedPointRank = selectedPoint ? findPointBusinessRank(selectedPoint, selectedBusinessKey) : null;
  const selectedPointCompetitors = selectedPoint?.competitors ?? [];
  const selectedPointTop3 = selectedPointRank !== null && selectedPointRank <= 3;
  const selectedPointStatus = selectedPoint ? formatPointStatus(selectedPoint, selectedPointRank) : null;

  const competitorsWithPosition = displayCompetitors.map((c, i) => ({
    ...c,
    position: i + 1,
  }));
  const tableCompetitors: (Omit<Competitor, "rank"> & { rank?: number; avgRank?: number; top3Pct?: number; position: number })[] = selectedPoint
    ? selectedPointCompetitors.map((c) => ({ ...c, position: c.rank }))
    : competitorsWithPosition;
  const displayRank = selectedPoint ? selectedPointRank : (activeBusiness?.avgRank ?? scan.avgRank);
  const displayTop3Pct = selectedPoint
    ? selectedPointTop3
      ? 100
      : 0
    : (activeBusiness?.top3Pct ?? scan.top3Pct);
  const targetDisplayRank = selectedBusinessKey
    ? selectedPoint
      ? selectedPoint.rank
      : scan.avgRank
    : displayRank;
  const targetDisplayTop3Pct = selectedBusinessKey
    ? selectedPoint
      ? selectedPoint.rank !== null && selectedPoint.rank <= 3
        ? 100
        : 0
      : scan.top3Pct
    : displayTop3Pct;
  const showTargetRankMap = () => {
    setSelectedBusinessKey("");
    setSelectedPointIndex(null);
  };
  const showBusinessRankMap = (business: { placeId: string; name: string }) => {
    const key = businessKey(business);
    if (!key) return;
    setSelectedBusinessKey(key);
    setSelectedPointIndex(null);
  };

  return (
    <div className="px-2 py-4 sm:px-5">
      {unrequestedPointCount > 0 && (
        <p role="status" className="mb-4 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
          This scan stopped early. {unrequestedPointCount} points were not requested. The completed results are saved below; ranking statistics use only successful points.
        </p>
      )}
      {/* Back button */}
      <Link
        href="/dashboard/google-shops/scans"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-sky-500 mb-5 transition-colors"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        All Scans
      </Link>

      {/* Business info bar */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5 mb-6">
        <div className="flex flex-wrap gap-8 items-start">
          {/* Business name & info */}
          <div className="flex-1 min-w-[200px]">
            <h1 className="text-xl font-bold text-foreground">{activeBusinessName}</h1>
            <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
              <a
                href={`https://www.google.com/maps/place/?q=place_id:${activePlaceId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-500 hover:text-sky-600 dark:hover:text-sky-300 flex items-center gap-1 transition-colors"
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                View on Google Maps
              </a>
            </div>
          </div>

          {/* Stats */}
          <div className="flex gap-6 text-center">
            <div>
              <p className="text-xs text-muted-foreground mb-1">{selectedPoint ? "Point Ranking" : "Avg Ranking"}</p>
              <span className={rankBadgeClass(displayRank)}>
                {selectedPoint && pointStatus(selectedPoint) !== "ok"
                  ? formatPointLabel(selectedPoint, displayRank)
                  : formatRank(displayRank)}
              </span>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{selectedPoint ? "Point Top 3" : "Top 3%"}</p>
              <span className={top3BadgeClass(displayTop3Pct)}>
                {selectedPoint && pointStatus(selectedPoint) !== "ok"
                  ? "-"
                  : selectedPoint
                    ? selectedPointTop3
                      ? "Yes"
                      : "No"
                    : `${displayTop3Pct}%`}
              </span>
            </div>
          </div>

          {/* Keyword info */}
          <div className="text-sm space-y-1">
            <div className="flex flex-wrap gap-2">
              <span className="text-muted-foreground w-20">Keyword:</span>
              <span className="font-medium">{scan.keyword}</span>
            </div>
          </div>

          {/* Grid info */}
          <div className="text-sm space-y-1">
            <div className="flex flex-wrap gap-2">
              <span className="text-muted-foreground">Between Points:</span>
              <span className="font-medium text-sky-600 dark:text-sky-300">{betweenPoints} m</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="text-muted-foreground">Area:</span>
              <span>{gridArea.toFixed(2)} km2</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="text-muted-foreground">Grid Size:</span>
              <span>
                {scan.gridSize}x{scan.gridSize}{" "}
                <span className="text-muted-foreground">({scan.totalPoints} Points)</span>
              </span>
            </div>
            {selectedPoint && (
              <div className="flex flex-wrap gap-2">
                <span className="text-muted-foreground">Selected:</span>
                <span className="font-medium text-sky-600 dark:text-sky-300">Point {(selectedPointIndex ?? 0) + 1}</span>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2">
            <Button aria-busy={deleting} disabled={deleting} variant="ghost"
              hidden={!canManage}
              onClick={handleDelete}
              className="px-4 py-2 text-sm font-medium text-white bg-red-500 rounded-xl hover:bg-red-600 transition-colors"
            >{deleting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Delete
            </Button>
          </div>
        </div>
      </div>

      {/* Main content: competitor table + map */}
      <div className="flex gap-6 flex-col lg:flex-row">
        {/* Competitor table */}
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-auto w-full lg:w-[420px] shrink-0 max-h-[calc(100vh-200px)]">
          <div className="p-3 border-b border-border">
            <Input disabled={deleting}
              type="text"
              placeholder="Search"
              className="w-full border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <table className="scan-table w-full text-sm">
            <thead>
              <tr className="bg-muted text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2 text-center">{selectedPoint ? "Rank" : "Avg Rank"}</th>
                <th className="px-3 py-2 text-center">Position</th>
                <th className="px-3 py-2 text-center">{selectedPoint ? "Top 3" : "Top 3%"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {/* Target business - first row, highlighted */}
              <tr className={selectedBusinessKey ? "bg-card hover:bg-muted" : "bg-sky-50 dark:bg-sky-950/40"}>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button disabled={deleting} variant="ghost"
                      type="button"
                      onClick={showTargetRankMap}
                      className="h-auto min-w-0 p-0 font-medium text-left text-foreground truncate max-w-[180px] hover:text-sky-600 dark:hover:text-sky-300"
                      title="Show target rank map"
                    >
                      {scan.businessName}
                    </Button>
                    <span className="px-1.5 py-0.5 text-[10px] bg-sky-100 dark:bg-sky-950/40 text-sky-600 dark:text-sky-300 rounded font-semibold">
                      Target
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-center">
                  <span className={rankBadgeClass(targetDisplayRank)}>
                    {selectedPoint && pointStatus(selectedPoint) !== "ok"
                      ? formatPointLabel(selectedPoint, targetDisplayRank)
                      : formatRank(targetDisplayRank)}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-center text-muted-foreground">
                  {selectedPoint
                    ? pointStatus(selectedPoint) !== "ok"
                      ? formatPointLabel(selectedPoint, targetDisplayRank)
                      : formatRank(targetDisplayRank)
                    : "-"}
                </td>
                <td className="px-3 py-2.5 text-center">
                  <span className={top3BadgeClass(targetDisplayTop3Pct)}>
                    {selectedPoint && pointStatus(selectedPoint) !== "ok"
                      ? "-"
                      : selectedPoint
                        ? targetDisplayRank !== null && targetDisplayRank <= 3
                          ? "Yes"
                          : "No"
                        : `${scan.top3Pct}%`}
                  </span>
                </td>
              </tr>

              {/* Competitors */}
              {tableCompetitors.slice(0, 20).map((comp) => (
                <tr
                  key={businessKey(comp)}
                  className={businessKey(comp) === selectedBusinessKey ? "bg-sky-50 dark:bg-sky-950/40" : "hover:bg-muted"}
                >
                  <td className="px-3 py-2.5">
                    <Button disabled={deleting} variant="ghost"
                      type="button"
                      onClick={() => showBusinessRankMap(comp)}
                      className="truncate max-w-[180px] block text-left text-foreground hover:text-sky-600 dark:hover:text-sky-300"
                      title="Show this shop rank map"
                    >
                      {comp.name}
                    </Button>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span className={rankBadgeClass(selectedPoint ? comp.rank : comp.avgRank)}>
                      {selectedPoint ? formatRank(comp.rank) : comp.avgRank}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center text-muted-foreground">
                    {comp.position}
                    {comp.position === 1
                      ? "st"
                      : comp.position === 2
                        ? "nd"
                        : comp.position === 3
                          ? "rd"
                          : "th"}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span
                      className={top3BadgeClass(selectedPoint ? (comp.rank !== undefined && comp.rank <= 3 ? 100 : 0) : comp.top3Pct)}
                    >
                      {selectedPoint ? (comp.rank !== undefined && comp.rank <= 3 ? "Yes" : "No") : `${comp.top3Pct}%`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Map + controls */}
        <div className="flex-1 min-w-0">
          {/* Map controls bar */}
          <div className="bg-card rounded-t-2xl border border-b-0 border-border px-4 py-3 flex items-center gap-4 flex-wrap">
            <div className="text-sm">
              <span className="text-muted-foreground mr-1.5">Date:</span>
              <span className="font-medium">{formatDate(scan.createdAt)}</span>
            </div>
            <div className="text-sm">
              <span className="text-muted-foreground mr-1.5">Keywords:</span>
              <span className="font-medium">{scan.keyword}</span>
            </div>
            {selectedPoint && (
              <div className="text-sm">
                <span className="text-muted-foreground mr-1.5">Viewing:</span>
                <span className="font-medium text-sky-600 dark:text-sky-300">Point {(selectedPointIndex ?? 0) + 1}</span>
              </div>
            )}
            {selectedBusinessKey && (
              <div className="text-sm">
                <span className="text-muted-foreground mr-1.5">Rank Map:</span>
                <span className="font-medium text-sky-600 dark:text-sky-300">{activeBusinessName}</span>
              </div>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {selectedBusinessKey && (
                <Button disabled={deleting} variant="outline"
                  onClick={showTargetRankMap}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-200 dark:border-sky-800/60 text-sky-600 dark:text-sky-300 hover:border-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                >
                  Target Map
                </Button>
              )}
              <Button variant="outline"
                onClick={() => setSelectedPointIndex(null)}
                disabled={(deleting) || (!selectedPoint)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border text-muted-foreground hover:border-sky-300 hover:text-sky-600 dark:hover:text-sky-300 disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground transition-colors"
              >
                All Average
              </Button>
              <span className="text-sm text-muted-foreground">Hide Colors</span>
              <Switch disabled={deleting} checked={hideColors} onCheckedChange={setHideColors} aria-label="Hide colors" />
            </div>
          </div>

          {/* Map */}
          <div
            ref={mapContainerRef}
            className="w-full h-[500px] lg:h-[600px] border border-border rounded-b-2xl bg-muted"
          />

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#4caf50" }} />
              Rank 1-3
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#ff9800" }} />
              Rank 4-10
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#f44336" }} />
              Rank 11-20
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#9e9e9e" }} />
              Not ranking
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#7c2d12" }} />
              API error
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: "#6b7280" }} />
              Zero results
            </div>
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mt-6">
        <div className="bg-card rounded-lg border border-border p-4">
          <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
            {selectedPoint ? "Point Rank" : "Avg Rank"}
          </p>
          <p className="text-2xl font-bold text-foreground">
            {selectedPoint && pointStatus(selectedPoint) !== "ok"
              ? formatPointLabel(selectedPoint, displayRank)
              : formatRank(displayRank)}
          </p>
        </div>
        <div className="bg-card rounded-lg border border-border p-4">
          <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
            {selectedPoint ? "Point Top 3" : "Top 3 Points"}
          </p>
          <p className="text-2xl font-bold text-green-600 dark:text-green-300">
            {selectedPoint && pointStatus(selectedPoint) !== "ok"
              ? "-"
              : selectedPoint
                ? selectedPointTop3
                  ? "Yes"
                  : "No"
                : top3Count}
            {!selectedPoint && (
              <span className="text-base text-muted-foreground font-normal">/{validPoints.length}</span>
            )}
          </p>
        </div>
        <div className="bg-card rounded-lg border border-border p-4">
          <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
            {selectedPoint ? "Point Competitors" : "Competitors Found"}
          </p>
          <p className="text-2xl font-bold text-foreground">
            {selectedPoint ? selectedPointCompetitors.length : displayCompetitors.length}
          </p>
        </div>
        <div className="bg-card rounded-lg border border-border p-4">
          <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
            {selectedPoint ? "Point Status" : "Not Ranking"}
          </p>
          <p className="text-2xl font-bold text-red-500">
            {selectedPoint ? selectedPointStatus : notRankingCount}
          </p>
        </div>
        <div className="bg-card rounded-lg border border-border p-4">
          <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">Scan Issues</p>
          <p className="text-2xl font-bold text-foreground">{failedPointCount + zeroResultCount + unrequestedPointCount}</p>
          <p className="text-xs text-muted-foreground mt-1">
            {failedPointCount} err / {zeroResultCount} zero / {unrequestedPointCount} not scanned
          </p>
        </div>
      </div>
    </div>
  );
}
