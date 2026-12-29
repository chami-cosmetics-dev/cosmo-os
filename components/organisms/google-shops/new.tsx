"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";

import type { Point } from "@/lib/google-shops/types";
import { errorMessage, isFiniteNumber } from "@/lib/google-shops/types";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { ShopMap, MapMarker, MapOverlay, MapPolygon, MapMouseEvent } from "@/lib/google-shops/maps-types";
import type { budget } from "@/lib/google-shops/budget";
import { notify } from "@/lib/notify";
import { getShopJson } from "@/lib/google-shops/client-data";
type Place = Point & { placeId: string; name: string; address?: string };
type PlaceMatch = { placeId: string; text: { text: string } };
type DrawnShape = { type: string; center?: Point; vertices?: Point[]; radiusKm?: number; firstCorner?: Point };
const KM_PER_DEG_LAT = 111.32;
function kmPerDegLng(lat: number) {
  return 111.32 * Math.cos((lat * Math.PI) / 180);
}

function pointInPolygon(lat: number, lng: number, polygon: Point[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lat,
      yi = polygon[i].lng;
    const xj = polygon[j].lat,
      yj = polygon[j].lng;
    const intersect = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInCircle(lat: number, lng: number, center: Point, radiusKm: number) {
  const dLat = (lat - center.lat) * KM_PER_DEG_LAT;
  const dLng = (lng - center.lng) * kmPerDegLng(center.lat);
  return Math.sqrt(dLat * dLat + dLng * dLng) <= radiusKm;
}

function getBoundsOfShape(shape: Point[], shapeType: string, center: Point, radiusKm: number) {
  if (shapeType === "circle") {
    return {
      minLat: center.lat - radiusKm / KM_PER_DEG_LAT,
      maxLat: center.lat + radiusKm / KM_PER_DEG_LAT,
      minLng: center.lng - radiusKm / kmPerDegLng(center.lat),
      maxLng: center.lng + radiusKm / kmPerDegLng(center.lat),
    };
  }
  // square or polygon
  const lats = shape.map((p) => p.lat);
  const lngs = shape.map((p) => p.lng);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
  };
}

function generateGridInShape(shape: Point[], shapeType: string, center: Point, radiusKm: number, spacingKm: number) {
  const bounds = getBoundsOfShape(shape, shapeType, center, radiusKm);
  const centerLat = (bounds.minLat + bounds.maxLat) / 2;
  const centerLng = (bounds.minLng + bounds.maxLng) / 2;
  const spacing = spacingKm || 1;
  const latStep = spacing / KM_PER_DEG_LAT;
  const minRow = Math.ceil((bounds.minLat - centerLat) / latStep);
  const maxRow = Math.floor((bounds.maxLat - centerLat) / latStep);
  const points = [];

  for (let row = minRow; row <= maxRow; row++) {
    const lat = parseFloat((centerLat + row * latStep).toFixed(6));
    const lngStep = spacing / kmPerDegLng(lat);
    const minCol = Math.ceil((bounds.minLng - centerLng) / lngStep);
    const maxCol = Math.floor((bounds.maxLng - centerLng) / lngStep);

    for (let col = minCol; col <= maxCol; col++) {
      const lng = parseFloat((centerLng + col * lngStep).toFixed(6));

      let inside = false;
      if (shapeType === "circle") {
        inside = pointInCircle(lat, lng, center, radiusKm);
      } else if (shapeType === "polygon" || shapeType === "square") {
        inside = pointInPolygon(lat, lng, shape);
      }
      if (points.length >= 170) return points;
      if (inside) points.push({ lat, lng });
    }
  }
  return points;
}

export default function NewScanPage() {
  const router = useRouter();

  // Google Maps
  const [mapsLoaded, setMapsLoaded] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<ShopMap | null>(null);

  const currentOverlayRef = useRef<MapOverlay | null>(null);
  const gridMarkersRef = useRef<MapMarker[]>([]);
  const businessMarkerRef = useRef<MapMarker | null>(null);

  // Form
  const [place, setPlace] = useState<Place | null>(null);
  const [keywordText, setKeywordText] = useState("");
  const [keywordItems, setKeywordItems] = useState<string[]>([]);
  const [gridSize, setGridSize] = useState(7);
  const [spacingKm, setSpacingKm] = useState(1);
  const [rankOnly, setRankOnly] = useState(true);

  // Shape state
  const [shapeType, setShapeType] = useState("square"); // square | circle | polygon
  const [drawnShape, setDrawnShape] = useState<DrawnShape | null>(null); // polygon vertices or circle info
  const [gridPoints, setGridPoints] = useState<Point[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [polygonVertices, setPolygonVertices] = useState<Point[]>([]);

  // Scan state
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");

  // Budget state
  const [budgets, setBudgets] = useState<Awaited<ReturnType<typeof budget>> | null>(null);

  useEffect(() => {
    let cancelled = false;
    getShopJson<Awaited<ReturnType<typeof budget>>>("budget", "Could not load the scan budget.")
      .then((data) => { if (!cancelled) setBudgets(data); })
      .catch((error) => { if (!cancelled) setError(errorMessage(error)); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.google?.maps) {
      setMapsLoaded(true);
      return;
    }
    if (window.__gmapsLoading) {
      const check = () => {
        if (window.google?.maps?.places) setMapsLoaded(true);
      };
      check();
      const interval = setInterval(() => {
        check();
        if (window.google?.maps?.places) clearInterval(interval);
      }, 200);
      return () => clearInterval(interval);
    }

    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      setError("The Google Maps browser key is missing.");
      return;
    }

    window.__gmapsLoading = true;
    const script = document.createElement("script");
    // Note: 'drawing' library was deprecated/removed from Maps JS API v3.65+
    // Use only 'places' and 'marker' for compatibility with newer API versions
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places,marker`;
    script.async = true;
    script.defer = true;
    script.onload = () => setMapsLoaded(true);
    script.onerror = () => {
      window.__gmapsLoading = false;
      setError("Google Maps failed to load.");
    };
    document.head.appendChild(script);
  }, []);

  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<PlaceMatch[]>([]);
  useEffect(() => {
    if (query.trim().length < 3 || place) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/google-shops/places?q=" + encodeURIComponent(query), {
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setMatches((data.suggestions ?? []).map((s: { placePrediction?: PlaceMatch }) => s.placePrediction).filter(Boolean));
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, place]);
  async function selectPlace(item: PlaceMatch) {
    try {
      setMatches([]);
      const res = await fetch("/api/google-shops/places?id=" + encodeURIComponent(item.placeId));
      const p = await res.json();
      if (!res.ok || !p.location) throw new Error(p.error || "Place coordinates unavailable");
      clearShape();
      setPlace({
        placeId: p.id,
        name: p.displayName.text,
        lat: p.location.latitude,
        lng: p.location.longitude,
      });
      setQuery(p.displayName.text);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    if (!mapsLoaded || !mapContainerRef.current) return;
    if (mapRef.current) return;

    mapRef.current = new window.google.maps.Map(mapContainerRef.current, {
      center: { lat: 6.9271, lng: 79.8612 }, // Default: Colombo
      zoom: 12,
      mapId: "new-scan-map",
      disableDefaultUI: false,
      zoomControl: true,
      mapTypeControl: false,
      streetViewControl: false,
    });
  }, [mapsLoaded]);

  useEffect(() => {
    if (!mapRef.current || !place) return;
    mapRef.current.setCenter({ lat: place.lat, lng: place.lng });
    mapRef.current.setZoom(13);

    // Remove old marker
    if (businessMarkerRef.current) {
      if (businessMarkerRef.current.setMap) businessMarkerRef.current.setMap(null);
      else businessMarkerRef.current.map = null;
      businessMarkerRef.current = null;
    }

    // Create business marker icon
    const markerEl = document.createElement("div");
    markerEl.style.cssText = `
      width: 36px; height: 36px; border-radius: 50%;
      background: #e74c3c; border: 3px solid #fff;
      box-shadow: 0 2px 8px rgba(0,0,0,0.4);
      display: flex; align-items: center; justify-content: center;
      cursor: pointer;
    `;
    markerEl.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5S10.62 6.5 12 6.5s2.5 1.12 2.5 2.5S13.38 11.5 12 11.5z"/>
    </svg>`;
    markerEl.title = place.name;

    try {
      const marker = new window.google.maps.marker.AdvancedMarkerElement({
        map: mapRef.current,
        position: { lat: place.lat, lng: place.lng },
        content: markerEl,
        title: place.name,
        zIndex: 9999,
      });
      businessMarkerRef.current = marker;
    } catch {
      // Fallback to standard marker if AdvancedMarkerElement not available
      const marker = new window.google.maps.Marker({
        map: mapRef.current,
        position: { lat: place.lat, lng: place.lng },
        title: place.name,
        icon: {
          url:
            "data:image/svg+xml," +
            encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" fill="#e74c3c" stroke="white" stroke-width="3"/><path d="M18 8c-3.31 0-6 2.69-6 6 0 4.5 6 11 6 11s6-6.5 6-11c0-3.31-2.69-6-6-6zm0 8.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" fill="white"/></svg>`,
            ),
          scaledSize: new window.google.maps.Size(36, 36),
          anchor: new window.google.maps.Point(18, 18),
        },
        zIndex: 9999,
      });
      businessMarkerRef.current = marker;
    }
  }, [place, mapsLoaded]);

  const updateShapeFromOverlay = useCallback((type: string) => {
    if (!currentOverlayRef.current) return;

    if (type === "polygon" && currentOverlayRef.current instanceof window.google.maps.Polygon) {
      const path = currentOverlayRef.current
        .getPath()
        .getArray()
        .map((latLng) => ({
          lat: latLng.lat(),
          lng: latLng.lng(),
        }));
      if (path.length >= 3) {
        const lats = path.map((p) => p.lat);
        const lngs = path.map((p) => p.lng);
        const center = {
          lat: (Math.min(...lats) + Math.max(...lats)) / 2,
          lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
        };
        setDrawnShape({ type: "polygon", vertices: path, center });
      }
    } else if (type === "circle" && currentOverlayRef.current instanceof window.google.maps.Circle) {
      const center = currentOverlayRef.current.getCenter();
      if (!center) return;
      const radiusMeters = currentOverlayRef.current.getRadius();
      const radiusKm = radiusMeters / 1000;
      setDrawnShape({ type: "circle", center: { lat: center.lat(), lng: center.lng() }, radiusKm });
    } else if (type === "square" && currentOverlayRef.current instanceof window.google.maps.Rectangle) {
      const bounds = currentOverlayRef.current.getBounds();
      if (!bounds) return;
      const ne = bounds.getNorthEast();
      const sw = bounds.getSouthWest();
      const vertices = [
        { lat: sw.lat(), lng: sw.lng() },
        { lat: ne.lat(), lng: sw.lng() },
        { lat: ne.lat(), lng: ne.lng() },
        { lat: sw.lat(), lng: ne.lng() },
      ];
      const center = { lat: (sw.lat() + ne.lat()) / 2, lng: (sw.lng() + ne.lng()) / 2 };
      setDrawnShape({ type: "square", vertices, center });
    }
  }, []);

  const finishPolygon = useCallback(() => {
    if (polygonVertices.length < 3) {
      setError("Polygon must have at least 3 vertices.");
      return;
    }
    updateShapeFromOverlay("polygon");
    setIsDrawing(false);
    setPolygonVertices([]);
  }, [polygonVertices.length, updateShapeFromOverlay]);

  const finishRectangle = useCallback(() => {
    if (drawnShape?.firstCorner) {
      updateShapeFromOverlay("square");
      setIsDrawing(false);
      if (currentOverlayRef.current instanceof window.google.maps.Rectangle) {
        currentOverlayRef.current.setEditable(true);
        currentOverlayRef.current.setDraggable(true);
        if (!currentOverlayRef.current.__listeners) {
          const boundsListener = currentOverlayRef.current.addListener("bounds_changed", () =>
            updateShapeFromOverlay("square"),
          );
          currentOverlayRef.current.__listeners = [boundsListener];
        }
      }
    }
  }, [drawnShape, updateShapeFromOverlay]);
  // Note: DrawingManager was removed from Maps JS API v3.65+
  // Using native google.maps.Polygon/Rectangle/Circle with event listeners
  useEffect(() => {
    if (!mapsLoaded || !mapRef.current) return;

    const attachPolygonLiveListeners = (poly: MapPolygon) => {
      if (poly.__listeners) {
        poly.__listeners.forEach((listener) => listener.remove());
      }

      const refresh = () => updateShapeFromOverlay("polygon");
      const path = poly.getPath();
      poly.__listeners = [
        path.addListener("set_at", refresh),
        path.addListener("insert_at", refresh),
        path.addListener("remove_at", refresh),
        poly.addListener("drag", refresh),
        poly.addListener("dragend", refresh),
        poly.addListener("mouseup", refresh),
      ];
    };

    const handleMapClick = (e: MapMouseEvent) => {
      if (!e.latLng) return;
      if (!isDrawing) return;
      const lat = e.latLng.lat();
      const lng = e.latLng.lng();

      if (shapeType === "polygon") {
        // Add vertex to polygon
        const newVertices = [...polygonVertices, { lat, lng }];
        setPolygonVertices(newVertices);

        // Update or create polygon overlay
        if (currentOverlayRef.current instanceof window.google.maps.Polygon) {
          currentOverlayRef.current.setPath(newVertices);
          attachPolygonLiveListeners(currentOverlayRef.current);
        } else {
          const poly = new window.google.maps.Polygon({
            map: mapRef.current,
            path: newVertices,
            strokeColor: "#0ea5e9",
            strokeOpacity: 0.8,
            strokeWeight: 2,
            fillColor: "#0ea5e9",
            fillOpacity: 0.15,
            editable: true,
            draggable: true,
          });
          currentOverlayRef.current = poly;
          attachPolygonLiveListeners(poly);
        }
        if (newVertices.length >= 3) {
          const lats = newVertices.map((p) => p.lat);
          const lngs = newVertices.map((p) => p.lng);
          const center = {
            lat: (Math.min(...lats) + Math.max(...lats)) / 2,
            lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
          };
          setDrawnShape({ type: "polygon", vertices: newVertices, center });
        }
      } else if (shapeType === "circle" && !drawnShape) {
        // First click = center
        setDrawnShape({ type: "circle", center: { lat, lng }, radiusKm: 1 });

        const circle = new window.google.maps.Circle({
          map: mapRef.current,
          center: { lat, lng },
          radius: 1000, // 1 km default
          strokeColor: "#0ea5e9",
          strokeOpacity: 0.8,
          strokeWeight: 2,
          fillColor: "#0ea5e9",
          fillOpacity: 0.15,
          editable: true,
          draggable: true,
        });
        currentOverlayRef.current = circle;

        // Listen for radius/center changes
        const radiusListener = circle.addListener("radius_changed", () => updateShapeFromOverlay("circle"));
        const centerListener = circle.addListener("center_changed", () => updateShapeFromOverlay("circle"));
        circle.__listeners = [radiusListener, centerListener];

        setIsDrawing(false);
      } else if (shapeType === "square" && !drawnShape) {
        // First click = first corner, wait for second click
        if (!drawnShape) {
          setDrawnShape({ type: "square", firstCorner: { lat, lng } });
        }
      }
    };

    const handleMapRightClick = () => {
      if (shapeType === "polygon" && isDrawing && polygonVertices.length >= 3) {
        // Right-click to finish polygon
        finishPolygon();
      }
    };

    const handleMouseMove = (e: MapMouseEvent) => {
      if (!e.latLng) return;
      if (shapeType === "polygon" && isDrawing && polygonVertices.length >= 2) {
        const previewVertices = [...polygonVertices, { lat: e.latLng.lat(), lng: e.latLng.lng() }];
        const lats = previewVertices.map((p) => p.lat);
        const lngs = previewVertices.map((p) => p.lng);
        const center = {
          lat: (Math.min(...lats) + Math.max(...lats)) / 2,
          lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
        };
        setDrawnShape({ type: "polygon", vertices: previewVertices, center });
      } else if (shapeType === "square" && drawnShape?.firstCorner && isDrawing) {
        // Draw preview rectangle while dragging
        const corner1 = drawnShape.firstCorner;
        const corner2 = { lat: e.latLng.lat(), lng: e.latLng.lng() };
        const bounds = new window.google.maps.LatLngBounds(corner1, corner2);

        if (currentOverlayRef.current && currentOverlayRef.current instanceof window.google.maps.Rectangle) {
          currentOverlayRef.current.setBounds(bounds);
        } else {
          currentOverlayRef.current = new window.google.maps.Rectangle({
            map: mapRef.current,
            bounds,
            strokeColor: "#0ea5e9",
            strokeOpacity: 0.8,
            strokeWeight: 2,
            fillColor: "#0ea5e9",
            fillOpacity: 0.15,
            editable: false,
            draggable: false,
          });
        }

        const ne = bounds.getNorthEast();
        const sw = bounds.getSouthWest();
        const vertices = [
          { lat: sw.lat(), lng: sw.lng() },
          { lat: ne.lat(), lng: sw.lng() },
          { lat: ne.lat(), lng: ne.lng() },
          { lat: sw.lat(), lng: ne.lng() },
        ];
        const center = { lat: (sw.lat() + ne.lat()) / 2, lng: (sw.lng() + ne.lng()) / 2 };
        setDrawnShape({ type: "square", firstCorner: corner1, vertices, center });
      }
    };

    const handleMouseUp = () => {
      if (shapeType === "square" && drawnShape?.vertices && drawnShape.firstCorner && isDrawing) {
        // Finish rectangle on mouse up
        finishRectangle();
      }
    };

    const handleMouseDown = () => {
      if (shapeType === "square" && drawnShape?.firstCorner) {
        setIsDrawing(true);
      }
    };

    const listeners: import("@/lib/google-shops/maps-types").MapListener[] = [];
    listeners.push(mapRef.current.addListener("click", handleMapClick));
    listeners.push(mapRef.current.addListener("rightclick", handleMapRightClick));
    listeners.push(mapRef.current.addListener("mousemove", handleMouseMove));
    listeners.push(mapRef.current.addListener("mousedown", handleMouseDown));
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      listeners.forEach((listener) => listener.remove());
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    mapsLoaded,
    isDrawing,
    shapeType,
    drawnShape,
    polygonVertices,
    finishPolygon,
    finishRectangle,
    updateShapeFromOverlay,
  ]);

  useEffect(() => {
    if (!drawnShape?.center) {
      if (!place) {
        setGridPoints([]);
        return;
      }
      const points = [];
      const half = Math.floor(gridSize / 2);
      for (let row = -half; row <= half; row++) {
        for (let col = -half; col <= half; col++) {
          points.push({
            lat: Number((place.lat + (row * spacingKm) / KM_PER_DEG_LAT).toFixed(6)),
            lng: Number((place.lng + (col * spacingKm) / kmPerDegLng(place.lat)).toFixed(6)),
          });
        }
      }
      setGridPoints(points);
      return;
    }

    let pts: Point[] = [];
    if (drawnShape.type === "square") {
      pts = generateGridInShape(drawnShape.vertices ?? [], "square", drawnShape.center, 0, spacingKm);
    } else if (drawnShape.type === "circle") {
      pts = generateGridInShape([], "circle", drawnShape.center, drawnShape.radiusKm ?? 0, spacingKm);
    } else if (drawnShape.type === "polygon") {
      pts = generateGridInShape(drawnShape.vertices ?? [], "polygon", drawnShape.center, 0, spacingKm);
    }
    setGridPoints(pts);
  }, [drawnShape, spacingKm, place, gridSize]);

  useEffect(() => {
    // Clear old markers
    gridMarkersRef.current.forEach((m) => m.setMap?.(null));
    gridMarkersRef.current = [];

    if (!mapRef.current || !gridPoints.length) return;

    gridPoints.forEach((pt) => {
      const marker = new window.google.maps.Marker({
        position: { lat: pt.lat, lng: pt.lng },
        map: mapRef.current,
        icon: {
          path: window.google.maps.SymbolPath.CIRCLE,
          scale: 5,
          fillColor: "#475569",
          fillOpacity: 0.7,
          strokeColor: "#fff",
          strokeWeight: 1,
        },
      });
      gridMarkersRef.current.push(marker);
    });
  }, [gridPoints, mapsLoaded]);

  const parseKeywordText = useCallback(
    (value: string) =>
      value
        .split(",")
        .map((keyword) => keyword.trim())
        .filter(Boolean),
    [],
  );

  const parseKeywords = useCallback(() => {
    const parsed = keywordItems.length ? keywordItems : parseKeywordText(keywordText);
    return parsed.length ? parsed : [""];
  }, [keywordItems, keywordText, parseKeywordText]);

  const commitKeywordText = useCallback(() => {
    setKeywordItems(parseKeywordText(keywordText));
  }, [keywordText, parseKeywordText]);

  const clearShape = () => {
    if (currentOverlayRef.current) {
      if (currentOverlayRef.current.__listeners) {
        currentOverlayRef.current.__listeners.forEach((listener) => {
          try {
            listener.remove();
          } catch (e) {
            console.warn("Failed to remove listener:", e);
          }
        });
      }
      currentOverlayRef.current.setMap(null);
      currentOverlayRef.current = null;
    }
    setDrawnShape(null);
    setPolygonVertices([]);
    setIsDrawing(false);
    setGridPoints([]);
  };

  const runScan = useCallback(async () => {
    if (!place) return;

    const validKeywords = parseKeywords();
    const center = drawnShape ? drawnShape.center : { lat: place.lat, lng: place.lng };
    const pointsToScan = drawnShape ? gridPoints : null;

    setScanning(true);
    setError("");
    const totalKeywords = validKeywords.length;
    let lastScanId = null;

    try {
      for (let i = 0; i < validKeywords.length; i++) {
        const kw = validKeywords[i];
        setProgress(`Scanning keyword ${i + 1}/${totalKeywords}: "${kw || "(no keyword)"}"`);

        const res = await fetch("/api/google-shops/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetPlaceId: place.placeId,
            businessName: place.name,
            keyword: kw,
            center,
            gridSize,
            spacingKm,
            customGrid: pointsToScan,

            rankOnly,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Server error ${res.status} for keyword "${kw}"`);
        }

        const data = await res.json();
        lastScanId = data.scan.id;
        if (data.scan.warning) {
          notify.info(data.scan.warning);
          router.push(`/dashboard/google-shops/heatmap/${encodeURIComponent(data.scan.id)}`);
          return;
        }
      }

      if (totalKeywords > 1) {
        router.push("/dashboard/google-shops/scans");
      } else {
        router.push(`/dashboard/google-shops/heatmap/${lastScanId}`);
      }
    } catch (err) {
      setError(err instanceof Error ? errorMessage(err) : "Scan failed.");
    } finally {
      setScanning(false);
    }
  }, [place, parseKeywords, gridSize, spacingKm, drawnShape, gridPoints, router, rankOnly]);

  const totalPoints = drawnShape ? gridPoints.length : gridSize * gridSize;

  const parsedKeywords = parseKeywords();
  const validKw = parsedKeywords.filter((k) => k.trim()).length || 1;
  const totalScans = totalPoints * validKw;
  const usesTextSearch = parsedKeywords.some((k) => k.trim().length > 0);
  const relevantRemaining = !budgets
    ? 0
    : !usesTextSearch
      ? budgets.nearbySearchRemaining
      : rankOnly
        ? Infinity
        : budgets.textSearchRemaining;
  const scanModeLabel = usesTextSearch
    ? rankOnly
      ? "Essentials rank only"
      : "Text Search Pro"
    : "Nearby Search Pro";
  const remainingLabel = isFiniteNumber(relevantRemaining) ? relevantRemaining.toLocaleString() : "uncapped";

  const overBudget = !!budgets && totalScans > relevantRemaining;
  const overBy = totalScans - relevantRemaining;

  const handleRunScan = () => runScan();

  return (
    <div className="px-2 py-4 sm:px-5 max-w-6xl">
      {/* Header */}
      <div className="mb-7">
        <h1 className="text-2xl font-bold text-foreground">New Heatmap Scan</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Search for a business, draw the scan area on the map, add keywords, and run.
        </p>
      </div>

      <div className="flex gap-6 flex-col lg:flex-row">
        {/* Left: Map */}
        <div className="flex-1 min-w-0">
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            {/* Map toolbar */}
            <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-muted flex-wrap">
              <span className="text-xs font-semibold uppercase text-muted-foreground mr-2">Draw Area:</span>
              {["square", "circle", "polygon"].map((type) => (
                <Button disabled={scanning} variant="default"
                  key={type}
                  onClick={() => {
                    clearShape();
                    setShapeType(type);
                    setIsDrawing(true);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${shapeType === type
                      ? "bg-primary text-primary-foreground"
                      : "bg-card border border-border text-muted-foreground hover:bg-muted"
                    }`}
                >
                  {type.charAt(0).toUpperCase() + type.slice(1)}
                </Button>
              ))}
              {isDrawing && shapeType === "polygon" && polygonVertices.length >= 3 && (
                <Button disabled={scanning} variant="outline"
                  onClick={finishPolygon}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-300 border border-green-200 dark:border-green-800/60 hover:bg-green-100 dark:hover:bg-green-950/40 ml-auto"
                >
                  Finish Polygon (Right-click)
                </Button>
              )}
              {(drawnShape || isDrawing) && (
                <Button disabled={scanning} variant="outline"
                  onClick={clearShape}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-800/60 hover:bg-red-100 dark:hover:bg-red-950/40 ml-auto"
                >
                  Clear Shape
                </Button>
              )}
            </div>
            {/* Map */}
            <div ref={mapContainerRef} className="w-full" style={{ height: 480 }} />
            {/* Points counter */}
            <div className="px-4 py-2 border-t border-border bg-muted flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">
                Points: <strong className="text-sky-600 dark:text-sky-300">{totalPoints}</strong>
                {drawnShape && " (inside shape)"}
              </span>
              {drawnShape && <span className="text-xs text-green-600 dark:text-green-300 font-medium">Area drawn</span>}
            </div>
          </div>
        </div>

        {/* Right: Form */}
        <div className="lg:w-[380px] shrink-0">
          <div className="bg-card rounded-2xl border border-border shadow-sm p-5 space-y-5">
            {/* Business */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Business
              </label>
              <Input disabled={scanning}
                value={query}
                onChange={(e) => {
                  setPlace(null);
                  setQuery(e.target.value);
                  setMatches([]);
                }}
                type="text"
                placeholder="Search for your business..."
                className="w-full border border-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
              />
              {matches.map((item) => (
                <Button disabled={scanning} variant="outline"
                  type="button"
                  key={item.placeId}
                  className="h-auto min-w-0 w-full justify-start whitespace-normal break-words border-b p-2 text-left text-sm hover:bg-muted"
                  onClick={() => selectPlace(item)}
                >
                  {item.text.text}
                </Button>
              ))}
              {place && <p className="text-xs text-muted-foreground mt-1 truncate">{place.name}</p>}
            </div>

            {/* Keywords */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Keywords
              </label>
              <Textarea disabled={scanning}
                value={keywordText}
                onChange={(e) => {
                  setKeywordText(e.target.value);
                  setKeywordItems([]);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitKeywordText();
                  }
                }}
                placeholder="ordinary products, cerave products, anua products"
                rows={3}
                className="w-full resize-none border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
              />
              {keywordItems.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {keywordItems.map((keyword, index) => (
                    <span
                      key={`${keyword}-${index}`}
                      className="px-2 py-1 rounded-md bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-medium border border-sky-100 dark:border-sky-800/60"
                    >
                      {keyword}
                    </span>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                Paste comma-separated keywords, then press Enter to split them. Each keyword creates a
                separate heatmap scan.
              </p>
            </div>

            {/* Scan mode */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Scan Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Button disabled={scanning} variant="outline"
                  type="button"
                  aria-pressed={rankOnly}
                  onClick={() => setRankOnly(true)}
                  className={`h-auto min-w-0 flex-col items-start justify-start gap-1 whitespace-normal rounded-lg border px-3 py-2 text-left transition-colors ${rankOnly
                      ? "border-sky-300 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                    }`}
                >
                  <span className="block text-sm font-semibold">Essentials</span>
                  <span className="block text-xs">Rank only, IDs-only</span>
                </Button>
                <Button disabled={scanning} variant="outline"
                  type="button"
                  aria-pressed={!rankOnly}
                  onClick={() => setRankOnly(false)}
                  className={`h-auto min-w-0 flex-col items-start justify-start gap-1 whitespace-normal rounded-lg border px-3 py-2 text-left transition-colors ${!rankOnly
                      ? "border-sky-300 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                    }`}
                >
                  <span className="block text-sm font-semibold">Pro</span>
                  <span className="block text-xs">Competitors, 5,000/mo</span>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Essentials saves Pro quota by requesting only place IDs. Competitor names and pins are only
                available in Pro mode.
              </p>
            </div>

            {/* Grid config */}
            <div className={`grid gap-3 ${drawnShape ? "grid-cols-1" : "grid-cols-2"}`}>
              <div className={drawnShape ? "hidden" : ""}>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Grid Size
                </label>
                <select disabled={scanning}
                  value={gridSize}
                  onChange={(e) => setGridSize(Number(e.target.value))}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring cursor-pointer min-w-0 bg-background text-foreground"
                >
                  <option value={3}>3×3</option>
                  <option value={5}>5×5</option>
                  <option value={7}>7×7</option>
                  <option value={9}>9×9</option>
                  <option value={11}>11×11</option>
                  <option value={13}>13×13</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Spacing
                </label>
                <select disabled={scanning}
                  value={spacingKm}
                  onChange={(e) => setSpacingKm(Number(e.target.value))}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring cursor-pointer min-w-0 bg-background text-foreground"
                >
                  <option value={0.5}>0.5 km</option>
                  <option value={1}>1 km</option>
                  <option value={1.5}>1.5 km</option>
                  <option value={2}>2 km</option>
                  <option value={2.5}>2.5 km</option>
                  <option value={3}>3 km</option>
                  <option value={3.5}>3.5 km</option>
                  <option value={4}>4 km</option>
                </select>
              </div>
            </div>

            {/* Info */}
            <div
              className={`rounded-lg p-3 text-xs space-y-1 ${overBudget ? "bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300" : "bg-muted text-muted-foreground"}`}
            >
              <p>
                <strong className={overBudget ? "text-red-700 dark:text-red-300" : "text-sky-600 dark:text-sky-300"}>{totalPoints}</strong>{" "}
                {drawnShape ? "area points" : "grid points"} x{" "}
                <strong className={overBudget ? "text-red-700 dark:text-red-300" : "text-sky-600 dark:text-sky-300"}>{validKw}</strong> keyword(s)
                = <strong>{totalScans}</strong> total calls
              </p>
              <p>
                Mode: <strong>{scanModeLabel}</strong>
              </p>
              {overBudget && (
                <p className="font-semibold text-red-600 dark:text-red-300">
                  {" "}
                  {overBy.toLocaleString()} calls over the {scanModeLabel} monthly limit ({remainingLabel}{" "}
                  remaining). Reduce the grid or keywords.
                </p>
              )}
              {totalPoints > 169 && <p>Increase spacing or reduce the area to 169 points or fewer.</p>}
              {budgets && (
                <p>
                  Remaining this month · Text {budgets.textSearchRemaining} · Nearby{" "}
                  {budgets.nearbySearchRemaining} · Rank only {budgets.textSearchEssentialsCalls} used
                  (uncapped)
                </p>
              )}
              {!drawnShape && (
                <p>
                  Draw a shape on the map or we will use a {gridSize}x{gridSize} grid centered on the
                  business.
                </p>
              )}
              {drawnShape && <p>The selected area is filled using the spacing above.</p>}
            </div>

            {/* Error */}
            {error && (
              <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg px-4 py-3 text-sm text-red-600 dark:text-red-300">
                {error}
              </div>
            )}

            {/* Scan progress */}
            {scanning && (
              <div>
                <p className="text-sm text-muted-foreground mb-2">{progress}</p>
                <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className="h-full animate-pulse bg-primary rounded-full w-full" />
                </div>
              </div>
            )}

            {/* Action */}
            <Button aria-busy={scanning} variant="default"
              onClick={handleRunScan}
              disabled={
                (scanning) || (scanning || isDrawing || !place || overBudget || !budgets || totalPoints > 169 || !totalPoints)
              }
              className={`w-full py-3 rounded-lg font-semibold text-sm text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${overBudget && !scanning ? "bg-red-500 hover:bg-red-600" : "bg-primary hover:bg-primary/90"
                }`}
            >{scanning && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {scanning ? "Scanning…" : overBudget ? "Monthly limit reached" : "Run Scan"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
