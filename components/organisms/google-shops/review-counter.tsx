"use client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { notify } from "@/lib/notify";

import type { ShopLocation, ReportLocation, ReviewMarker, ReviewCounts, ComputedValues, ManualValues, ReviewReport, PerformanceCounts } from "@/lib/google-shops/types";
import { errorMessage, isFiniteNumber } from "@/lib/google-shops/types";
import { completeReviewCounts, snapshotReviewMetrics } from "@/lib/google-shops/report-snapshot";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx-js-style";
import Link from "next/link";

type CsvRow = Record<string, string>;
type CalculatedReviewMetrics = { lastMonth: number | null; asOfNow: number | null; collected: number | null; manualCount: number | null; newSincePrevious: number | null; lastCountedReview: ReviewMarker | null; deleted: number | null };
function toInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function startOfInputDate(value: string) {
  return new Date(`${value}T00:00:00`);
}

function defaultStartDate() {
  const now = new Date();
  return toInputDate(new Date(now.getFullYear(), now.getMonth(), 1));
}

function formatReportDate(value: string) {
  return value.replaceAll("-", "/");
}

function monthLabel(value: string) {
  return startOfInputDate(value).toLocaleString("en-US", { month: "long" });
}

function formatSavedAt(value: string) {
  return new Date(value).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function monthKey(value: string) {
  return value?.slice(0, 7) ?? "";
}

function previousMonthKey(value: string) {
  const date = startOfInputDate(`${monthKey(value)}-01`);
  date.setMonth(date.getMonth() - 1);
  return toInputDate(date).slice(0, 7);
}

function dateValue(value: string) {
  return startOfInputDate(value).getTime();
}

function numberValue(value: unknown) {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(value);
  return isFiniteNumber(parsed) ? parsed : null;
}

function displayNumber(value: number | string | null | undefined) {
  return value === null || value === undefined || value === "" ? "" : value;
}

function exportLocationLabel(location: ReportLocation) {
  const source = location.display_name || location.location_name || "";
  const normalized = source.toLowerCase();
  if (normalized.includes("kiribathgoda")) return "Kiribathgoda";
  if (
    normalized.includes("cool planet") ||
    normalized.includes("coolplanet") ||
    normalized.includes("nugegoda")
  )
    return "CoolPlanet";
  if (normalized.includes("pepiliyana")) return "Pepiliyana";
  if (normalized.includes("one galle") || normalized.includes("ogf")) return "OGF";
  if (normalized.includes("maharagama")) return "Maharagama";
  if (normalized.includes("galle")) return "Galle";
  if (normalized.includes("supplement")) return "SupplementVault";
  return source;
}
function formatPercent(value: number | null | undefined) {
  return isFiniteNumber(value) ? `${value.toFixed(1)}%` : "";
}

function formatRating(value: number | null | undefined) {
  return isFiniteNumber(value) ? value.toFixed(1) : "";
}

function normalizeHeader(value: unknown) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replaceAll(/\s+/g, "_");
}

function parseCsv(text: string) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((csvRow) => csvRow.some((value) => String(value ?? "").trim()));
}

function rowsFromCsv(text: string) {
  const parsed = parseCsv(text);
  const headers = parsed[0]?.map(normalizeHeader) ?? [];
  return parsed.slice(1).map((row) => {
    const record: CsvRow = {};
    headers.forEach((header, index) => {
      record[header] = row[index] ?? "";
    });
    return record;
  });
}

function isWithinInputDateRange(value: unknown, startDate: string, endDate: string) {
  const date = String(value ?? "")
    .trim()
    .slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return date >= startDate && date <= endDate;
}

function normalizePhone(value: unknown) {
  return String(value ?? "")
    .replaceAll(/[^\d+]/g, "")
    .trim();
}

function phoneDedupKey(value: unknown, rowIndex: number) {
  const raw = normalizePhone(value);
  const digits = raw.replaceAll(/\D/g, "");
  const localMobile = digits.startsWith("94") && digits.length === 11 ? `0${digits.slice(2)}` : digits;
  const isRealMobile = /^07\d{8}$/.test(localMobile);
  return isRealMobile ? `phone:${localMobile}` : `row:${rowIndex}:${raw}`;
}

function emptyLocationMap(locations: ReportLocation[], value: string | number | null = "") {
  const values: Record<string, string | number | null> = {};
  for (const location of locations) values[location.location_name] = value;
  return values;
}

function defaultCompanySettings(locations: ReportLocation[]) {
  const settings: Record<string, string> = {};
  for (const location of locations) {
    const label = location.display_name ?? "";
    settings[location.location_name] = label.toLowerCase().includes("supplement") ? "Pevi" : "SPK";
  }
  return settings;
}

function companyTokens(value: unknown) {
  return String(value ?? "")
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function warehouseMatchesCompany(warehouse: unknown, settingValue: string | undefined) {
  const normalizedWarehouse = String(warehouse ?? "")
    .trim()
    .toLowerCase();
  return companyTokens(settingValue).some((token) => normalizedWarehouse.includes(token));
}

function calculatePosCustomerCounts({
  rows,
  locations,
  selectedLocations,
  companySettings,
  startDate,
  endDate,
}: { rows: CsvRow[]; locations: ReportLocation[]; selectedLocations: ReportLocation[]; companySettings: Record<string, string>; startDate: string; endDate: string }) {
  const phonesByLocation: Record<string, Set<string>> = {};
  for (const location of selectedLocations) phonesByLocation[location.location_name] = new Set<string>();

  let eligibleRows = 0;
  rows.forEach((row, rowIndex) => {
    const statusValue = String(row.STATUS ?? "")
      .trim()
      .toLowerCase();
    const customerName = String(row.CUSTOMER_NAME ?? "")
      .trim()
      .toLowerCase();
    const posSale = String(row.POS_SALE ?? "").trim();
    const warehouse = String(row.POS_WAREHOUSE ?? "").trim();
    const phone = normalizePhone(row.CUSTOMER_PHONE);

    if (posSale !== "1") return;
    if (statusValue.includes("void") || statusValue.includes("returned to store")) return;
    if (customerName.includes("test")) return;
    if (!isWithinInputDateRange(row.INVOICE_DATE, startDate, endDate)) return;
    if (!phone) return;

    eligibleRows += 1;
    const customerKey = phoneDedupKey(phone, rowIndex);
    for (const location of selectedLocations) {
      if (warehouseMatchesCompany(warehouse, companySettings[location.location_name])) {
        phonesByLocation[location.location_name].add(customerKey);
      }
    }
  });

  const counts = emptyLocationMap(locations, null);
  for (const location of selectedLocations) {
    counts[location.location_name] = phonesByLocation[location.location_name]?.size ?? 0;
  }

  return { counts, eligibleRows };
}

const MANUAL_ROWS = ["manuallyCalculatedReviews", "chatClicks"];

function emptyManualValues(locations: ReportLocation[]) {
  const values: ManualValues = {};
  for (const row of MANUAL_ROWS) {
    values[row] = {};
    for (const location of locations) values[row][location.location_name] = "";
  }
  return values;
}

function computedValuesToReviewCounts(computedValues: Record<string, ComputedValues> = {}, locationNames: string[] = []) {
  const counts: Record<string, ReviewCounts> = {};
  for (const locationName of locationNames) {
    const values = computedValues?.[locationName];
    if (!values) continue;
    counts[locationName] = {
      collected: values.totalReviewsCollected ?? null,
      totalReviews: values.totalReviewsAsOfNow ?? values.totalReviews ?? null,
      reviewMarkers: values.reviewMarkers ?? [],
      lastCountedReview: values.lastCountedReview ?? null,
      lastMonth: values.totalReviewsLastMonth ?? null,
      manualCalculatedReviews: values.manuallyCalculatedReviews ?? null,
      rating: values.rating ?? null,
      googleSearchMobile: values.googleSearchMobile ?? null,
      googleSearchDesktop: values.googleSearchDesktop ?? null,
      googleMapsMobile: values.googleMapsMobile ?? null,
      googleMapsDesktop: values.googleMapsDesktop ?? null,
      calls: values.calls ?? null,
      chatClicks: null,
      directions: values.directions ?? null,
      websiteClicks: values.websiteClicks ?? null,
      errors: values.errors ?? [],
    };
  }
  return counts;
}

function markerTime(marker: ReviewMarker | null | undefined) {
  const time = new Date(marker?.createTime ?? 0).getTime();
  return isFiniteNumber(time) ? time : 0;
}

function compareReviewMarkers(a: ReviewMarker | null | undefined, b: ReviewMarker | null | undefined) {
  const timeCompare = markerTime(a) - markerTime(b);
  if (timeCompare !== 0) return timeCompare;
  return String(a?.name ?? "").localeCompare(String(b?.name ?? ""));
}

function markerAfter(marker: ReviewMarker, previousMarker: ReviewMarker | null | undefined) {
  if (!previousMarker?.createTime) return true;
  return compareReviewMarkers(marker, previousMarker) > 0;
}

function endBoundaryMarker(endDate: string) {
  const boundary = new Date(`${endDate}T00:00:00`);
  boundary.setDate(boundary.getDate() + 1);
  return { createTime: boundary.toISOString(), name: "" };
}

function EditableCell({ value, placeholder = "", onChange, className = "", disabled }: { value: string | number | null | undefined; placeholder?: string; onChange: (value: string) => void; className?: string; disabled: boolean }) {
  return (
    <td className={`border border-black p-0 ${className}`}>
      <Input
        disabled={disabled}
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="h-full w-full min-w-20 bg-transparent dark:bg-transparent px-1.5 py-0.5 text-right text-base text-black outline-none focus:bg-white dark:focus:bg-white focus:ring-2 focus:ring-green-600"
        inputMode="decimal"
      />
    </td>
  );
}

export default function ReviewCounterPage({ canManage }: { canManage: boolean }) {
  const [locations, setLocations] = useState<ShopLocation[]>([]);
  const [reports, setReports] = useState<ReviewReport[]>([]);
  const [selected, setSelected] = useState(new Set<string>());
  const [manualValues, setManualValues] = useState<ManualValues>({});
  const [companySettings, setCompanySettings] = useState<Record<string, string>>({});
  const [savingCompanySettings, setSavingCompanySettings] = useState(false);
  const [loadingCompanySettings, setLoadingCompanySettings] = useState(false);
  const [companySettingsReady, setCompanySettingsReady] = useState(false);
  const [companySettingsError, setCompanySettingsError] = useState("");
  const [uploadingDump, setUploadingDump] = useState(false);
  const [posDumpRows, setPosDumpRows] = useState<CsvRow[]>([]);
  const [posDumpFileName, setPosDumpFileName] = useState("");
  const [posCustomerCounts, setPosCustomerCounts] = useState<Record<string, string | number | null>>({});
  const [posDumpStatus, setPosDumpStatus] = useState("");
  const [posDumpError, setPosDumpError] = useState("");
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [endDate, setEndDate] = useState(toInputDate(new Date()));
  const [loading, setLoading] = useState(true);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsReady, setReportsReady] = useState(false);
  const [counterLoading, setCounterLoading] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [deletingReportId, setDeletingReportId] = useState("");
  const [loadingReportId, setLoadingReportId] = useState("");
  const [snapshotLocations, setSnapshotLocations] = useState<ReportLocation[]>([]);
  const [activeReportId, setActiveReportId] = useState("");
  const [activeReportTitle, setActiveReportTitle] = useState("");
  const [error, setError] = useState("");
  const [reportError, setReportError] = useState("");
  const [counterError, setCounterError] = useState("");
  const [reviewCounts, setReviewCounts] = useState<Record<string, ReviewCounts>>({});
  const [status, setStatus] = useState("");
  const [startupHydrated, setStartupHydrated] = useState(false);
  const [savedSnapshotKey, setSavedSnapshotKey] = useState("");
  const [savedComputedValues, setSavedComputedValues] = useState<Record<string, ComputedValues>>({});
  const [editedManualCells, setEditedManualCells] = useState(new Set<string>());
  const buildRequestIdRef = useRef(0);
  const savedSnapshotKeyRef = useRef("");
  const editorBusy = loading || reportsLoading || counterLoading || loadingCompanySettings || uploadingDump ||
    savingCompanySettings || savingReport || Boolean(deletingReportId) || Boolean(loadingReportId);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const locationsRes = await fetch("/api/google-shops/connect/saved?distinct=1");
      const locationsData = await locationsRes.json();

      if (!locationsRes.ok) throw new Error(locationsData.error ?? "Failed to load GBP profiles");

      const enabledLocations = (locationsData.locations ?? []).filter((location: ShopLocation) => location.is_enabled);
      setLocations(enabledLocations);
      if (!savedSnapshotKeyRef.current) {
        setSelected(new Set(enabledLocations.map((location: ShopLocation) => location.location_name)));
      }
      setManualValues((prev) => {
        if (savedSnapshotKeyRef.current) return prev;
        const next = emptyManualValues(enabledLocations);
        for (const row of MANUAL_ROWS) {
          for (const location of enabledLocations) {
            next[row][location.location_name] = prev?.[row]?.[location.location_name] ?? "";
          }
        }
        return next;
      });
      setCompanySettings((prev) => ({
        ...defaultCompanySettings(enabledLocations),
        ...prev,
      }));
      setPosCustomerCounts((prev) => ({
        ...emptyLocationMap(enabledLocations, null),
        ...prev,
      }));
    } catch (err) {
      setError(errorMessage(err));
      setLocations([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadCompanySettings = useCallback(
    async (enabledLocations = locations) => {
      setLoadingCompanySettings(true);
      setCompanySettingsReady(false);
      setCompanySettingsError("");
      try {
        const res = await fetch("/api/google-shops/review-counter-settings");
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load customer dump settings");
        setCompanySettings({
          ...defaultCompanySettings(enabledLocations),
          ...(data.companySettings ?? {}),
        });
        setCompanySettingsReady(true);
      } catch (err) {
        setCompanySettingsError(errorMessage(err));
      } finally {
        setLoadingCompanySettings(false);
      }
    },
    [locations],
  );

  useEffect(() => {
    if (!locations.length) return;
    loadCompanySettings(locations);
  }, [loadCompanySettings, locations]);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsReady(false);
    setReportError("");
    try {
      const res = await fetch("/api/google-shops/review-reports");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load reports");
      setReports(data.reports ?? []);
      setReportsReady(true);
    } catch (err) {
      setReportError(errorMessage(err));
    } finally {
      setReportsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const hydrateSavedReport = useCallback(
    (saved: ReviewReport) => {
      const nextManualValues = emptyManualValues(locations);
      for (const row of MANUAL_ROWS) {
        for (const [locationName, value] of Object.entries(saved.manualValues?.[row] ?? {})) {
          nextManualValues[row][locationName] = value;
        }
      }
      const savedLocationNames = (saved.locations ?? []).map((location) => location.locationName);
      setPosDumpRows([]);
      setPosDumpFileName("");
      setPosDumpStatus("");
      setPosCustomerCounts(
        Object.fromEntries(
          savedLocationNames.map((name) => [name, saved.computedValues?.[name]?.totalCustomers ?? null]),
        ),
      );
      setSnapshotLocations(
        (saved.locations ?? []).map((l) => ({
          location_name: l.locationName,
          display_name: l.displayName,
          google_email: l.googleEmail,
        })),
      );
      const savedReviewCounts = computedValuesToReviewCounts(saved.computedValues, savedLocationNames);
      const hasSavedSnapshot =
        savedLocationNames.length > 0 &&
        savedLocationNames.every(
          (locationName) =>
            Object.prototype.hasOwnProperty.call(savedReviewCounts, locationName) &&
            completeReviewCounts(savedReviewCounts[locationName]),
        );
      const nextSnapshotKey = `${saved.startDate}|${saved.endDate}|${[...savedLocationNames].sort().join("|")}`;

      buildRequestIdRef.current += 1;
      savedSnapshotKeyRef.current = nextSnapshotKey;
      setSavedSnapshotKey(nextSnapshotKey);
      setSavedComputedValues(saved.computedValues ?? {});
      setEditedManualCells(new Set());
      setStartDate(saved.startDate);
      setEndDate(saved.endDate);
      setManualValues(nextManualValues);
      setSelected(new Set(savedLocationNames));
      setActiveReportId(saved.id ?? "");
      setActiveReportTitle(saved.title);

      setCounterLoading(false);
      setCounterError(hasSavedSnapshot ? "" : "This saved report is incomplete. Rebuild it before saving or exporting.");
      setReviewCounts(savedReviewCounts);
      setStatus(`Loaded ${saved.title}.`);
      return true;
    },
    [locations],
  );

  const selectedLocations = useMemo(
    () =>
      (activeReportId && snapshotLocations.length ? snapshotLocations : locations).filter((location) =>
        selected.has(location.location_name),
      ),
    [activeReportId, snapshotLocations, locations, selected],
  );

  const reportSelectionKey = useMemo(() => {
    const locationNames = [...selected].sort().join("|");
    return `${startDate}|${endDate}|${locationNames}`;
  }, [endDate, selected, startDate]);

  const loadReviewCounts = useCallback(async () => {
    const requestId = buildRequestIdRef.current + 1;
    buildRequestIdRef.current = requestId;

    if (!startDate || !endDate || selectedLocations.length === 0) {
      if (requestId === buildRequestIdRef.current) setReviewCounts({});
      return;
    }

    savedSnapshotKeyRef.current = "";
    setSavedSnapshotKey("");
    setCounterLoading(true);
    setCounterError("");
    setReviewCounts({});
    try {
      const params = new URLSearchParams({ startDate, endDate });
      for (const location of selectedLocations) params.append("location", location.location_name);
      const res = await fetch(`/api/google-shops/review-counter?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load review counts");
      if (requestId !== buildRequestIdRef.current) return;
      setReviewCounts(data.counts ?? {});
      if (data.fetchErrors?.length) setCounterError(data.fetchErrors.join(" | "));
    } catch (err) {
      if (requestId !== buildRequestIdRef.current) return;
      setCounterError(errorMessage(err));
      setReviewCounts({});
    } finally {
      if (requestId === buildRequestIdRef.current) setCounterLoading(false);
    }
  }, [endDate, selectedLocations, startDate]);

  useEffect(() => {
    if (!startupHydrated) return;
    if (savedSnapshotKeyRef.current === reportSelectionKey) return;
    loadReviewCounts();
  }, [loadReviewCounts, reportSelectionKey, startupHydrated]);

  useEffect(() => {
    if (loading || reportsLoading || startupHydrated) return;
    const latestSavedReport = reports[0];
    if (latestSavedReport) {
      hydrateSavedReport(latestSavedReport);
    }
    setStartupHydrated(true);
  }, [hydrateSavedReport, loading, reports, reportsLoading, startupHydrated]);

  const report = (() => {
    if (!startDate || !endDate) return { metrics: {} };

    const metrics: Record<string, CalculatedReviewMetrics> = {};
    const priorMonth = previousMonthKey(startDate);
    const currentEnd = dateValue(endDate);

    for (const location of selectedLocations) {
      const name = location.location_name;
      const frozen = savedValue(name);
      if (frozen) {
        metrics[name] = snapshotReviewMetrics(frozen,
          manualChanged("manuallyCalculatedReviews", name) ? manualNumber("manuallyCalculatedReviews", name) : undefined);
        continue;
      }
      const googleCollected = reviewCounts[name]?.collected;
      const googleTotalReviews = reviewCounts[name]?.totalReviews;

      const previousMonthReports = reports
        .filter((savedReport) => monthKey(savedReport.endDate) === priorMonth)
        .filter((savedReport) => isFiniteNumber(savedReport.computedValues?.[name]?.totalReviewsAsOfNow))
        .sort((a, b) => dateValue(b.endDate) - dateValue(a.endDate));
      const savedLastMonth = previousMonthReports[0]?.computedValues?.[name]?.totalReviewsAsOfNow;

      const previousReports = reports
        .filter((savedReport) => savedReport.id !== activeReportId)
        .filter((savedReport) => dateValue(savedReport.endDate) < currentEnd)
        .filter((savedReport) =>
          isFiniteNumber(savedReport.computedValues?.[name]?.manuallyCalculatedReviews),
        )
        .sort((a, b) => dateValue(b.endDate) - dateValue(a.endDate));
      const previousReport = previousReports[0];
      const previousManual = previousReport?.computedValues?.[name]?.manuallyCalculatedReviews;
      const previousMarker = previousReport?.computedValues?.[name]?.lastCountedReview;
      const savedSnapshotManual =
        savedSnapshotKey && savedSnapshotKey === reportSelectionKey
          ? reviewCounts[name]?.manualCalculatedReviews
          : null;
      const savedSnapshotMarker =
        savedSnapshotKey && savedSnapshotKey === reportSelectionKey
          ? reviewCounts[name]?.lastCountedReview
          : null;

      const asOfNow = isFiniteNumber(googleTotalReviews) ? googleTotalReviews : null;
      const fallbackLastMonth =
        isFiniteNumber(asOfNow) && isFiniteNumber(googleCollected) ? asOfNow - googleCollected : null;
      const lastMonth = isFiniteNumber(savedLastMonth) ? savedLastMonth : fallbackLastMonth;
      const collected =
        lastMonth === null || asOfNow === null
          ? isFiniteNumber(googleCollected)
            ? googleCollected
            : null
          : asOfNow - lastMonth;
      const currentMarkers = Array.isArray(reviewCounts[name]?.reviewMarkers)
        ? reviewCounts[name].reviewMarkers
        : [];
      const currentLastMarker = currentMarkers.length ? currentMarkers[currentMarkers.length - 1] : null;
      const fallbackPreviousMarker =
        previousReport && !previousMarker ? endBoundaryMarker(previousReport.endDate) : null;
      const markerToCompare = previousMarker ?? fallbackPreviousMarker;
      const newSincePrevious = markerToCompare
        ? currentMarkers.filter((marker) => markerAfter(marker, markerToCompare)).length
        : null;
      const suggestedManualCount =
        isFiniteNumber(previousManual) && newSincePrevious !== null
          ? previousManual + newSincePrevious
          : collected;
      const manualOverride = manualNumber("manuallyCalculatedReviews", name);
      const manualCount = isFiniteNumber(manualOverride)
        ? manualOverride
        : isFiniteNumber(savedSnapshotManual)
          ? savedSnapshotManual
          : suggestedManualCount;

      metrics[name] = {
        lastMonth,
        asOfNow,
        collected,
        manualCount,
        newSincePrevious,
        lastCountedReview: savedSnapshotMarker ?? currentLastMarker,
        deleted: manualCount === null || collected === null ? null : manualCount - collected,
      };
    }

    return { metrics };
  })();

  function updateManual(row: string, locationName: string, value: string) {
    if (editorBusy) return;
    setEditedManualCells((previous) => new Set(previous).add(`${row}|${locationName}`));
    setManualValues((prev) => ({
      ...prev,
      [row]: {
        ...(prev[row] ?? {}),
        [locationName]: value,
      },
    }));
  }

  function manual(row: string, locationName: string) {
    return manualValues?.[row]?.[locationName] ?? "";
  }

  function manualNumber(row: string, locationName: string) {
    return numberValue(manual(row, locationName));
  }

  function savedValue(locationName: string) {
    return savedSnapshotKey === reportSelectionKey ? savedComputedValues[locationName] : undefined;
  }

  function manualChanged(row: string, locationName: string) {
    return editedManualCells.has(`${row}|${locationName}`);
  }

  function manualOrCalculatedReviews(locationName: string) {
    if (savedValue(locationName) && !manualChanged("manuallyCalculatedReviews", locationName))
      return displayNumber(report.metrics[locationName]?.manualCount);
    const value = manual("manuallyCalculatedReviews", locationName);
    return value === "" ? displayNumber(report.metrics[locationName]?.manualCount) : value;
  }

  function totalCustomers(locationName: string) {
    const posCount = posCustomerCounts[locationName];
    return isFiniteNumber(posCount) ? posCount : null;
  }

  function updateCompanySetting(locationName: string, value: string) {
    if (editorBusy || !companySettingsReady) return;
    setCompanySettings((prev) => ({
      ...prev,
      [locationName]: value,
    }));
  }

  async function saveCompanySettings() {
    if (editorBusy || !companySettingsReady || !canManage) return;
    setSavingCompanySettings(true);
    setReportError("");
    setStatus("");
    try {
      const res = await fetch("/api/google-shops/review-counter-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companySettings }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save customer dump settings");
      setCompanySettings(data.companySettings ?? companySettings);
      notify.success("Customer dump settings saved.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSavingCompanySettings(false);
    }
  }

  async function uploadPosDump(event: React.ChangeEvent<HTMLInputElement>) {
    if (editorBusy || !companySettingsReady) return;
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setPosDumpStatus("");
    setPosDumpError("");
    setUploadingDump(true);
    try {
      const text = await file.text();
      const rows = rowsFromCsv(text);
      if (!rows.length) throw new Error("The uploaded dump has no data rows.");

      setPosDumpRows(rows);
      setPosDumpFileName(file.name);
      const { counts, eligibleRows } = calculatePosCustomerCounts({
        rows,
        locations,
        selectedLocations,
        companySettings,
        startDate,
        endDate,
      });
      setPosCustomerCounts(counts);
      setPosDumpStatus(
        `Loaded ${file.name}: ${eligibleRows} eligible POS row${eligibleRows === 1 ? "" : "s"} for ${formatReportDate(startDate)}-${formatReportDate(endDate)}.`,
      );
    } catch (err) {
      setPosDumpError(errorMessage(err));
      setPosDumpRows([]);
      setPosDumpFileName("");
      setPosCustomerCounts(emptyLocationMap(locations, null));
    } finally {
      setUploadingDump(false);
    }
  }

  useEffect(() => {
    if (!posDumpRows.length || !posDumpFileName) return;
    const { counts, eligibleRows } = calculatePosCustomerCounts({
      rows: posDumpRows,
      locations,
      selectedLocations,
      companySettings,
      startDate,
      endDate,
    });
    setPosCustomerCounts(counts);
    setPosDumpStatus(
      `Loaded ${posDumpFileName}: ${eligibleRows} eligible POS row${eligibleRows === 1 ? "" : "s"} for ${formatReportDate(startDate)}-${formatReportDate(endDate)}.`,
    );
  }, [companySettings, endDate, locations, posDumpFileName, posDumpRows, selectedLocations, startDate]);
  function conversionRate(locationName: string) {
    const customers = totalCustomers(locationName);
    const frozen = savedValue(locationName);
    if (frozen && customers === (frozen.totalCustomers ?? null)) return frozen.conversionRate ?? null;
    const collected = report.metrics[locationName]?.collected;
    if (collected === null || collected === undefined || !customers) return null;
    return (collected / customers) * 100;
  }

  function performanceMetric(locationName: string, metricName: keyof PerformanceCounts) {
    const googleValue = reviewCounts[locationName]?.[metricName];
    if (isFiniteNumber(googleValue)) return googleValue;
    return null;
  }

  function chatClicks(locationName: string) {
    const frozen = savedValue(locationName);
    if (frozen && !manualChanged("chatClicks", locationName)) return frozen.chatClicks ?? null;
    const googleValue = performanceMetric(locationName, "chatClicks");
    if (googleValue !== null) return googleValue;
    return manualNumber("chatClicks", locationName);
  }

  function engagementPer100Views(locationName: string) {
    const frozen = savedValue(locationName);
    if (frozen && !manualChanged("chatClicks", locationName)) return frozen.engagementPer100Views ?? null;
    const websiteClicks = performanceMetric(locationName, "websiteClicks") ?? 0;
    const calls = performanceMetric(locationName, "calls") ?? 0;
    const chats = chatClicks(locationName) ?? 0;
    const directions = performanceMetric(locationName, "directions") ?? 0;
    const views =
      (performanceMetric(locationName, "googleSearchMobile") ?? 0) +
      (performanceMetric(locationName, "googleSearchDesktop") ?? 0) +
      (performanceMetric(locationName, "googleMapsMobile") ?? 0) +
      (performanceMetric(locationName, "googleMapsDesktop") ?? 0);

    if (!views) return null;
    return ((websiteClicks + calls + chats + directions) / views) * 100;
  }

  function toggleLocation(locationName: string) {
    setActiveReportId("");
    setActiveReportTitle("");
    savedSnapshotKeyRef.current = "";
    setSavedSnapshotKey("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(locationName)) next.delete(locationName);
      else next.add(locationName);
      return next;
    });
  }

  function selectAll() {
    setActiveReportId("");
    setActiveReportTitle("");
    savedSnapshotKeyRef.current = "";
    setSavedSnapshotKey("");
    setSelected(new Set(locations.map((location) => location.location_name)));
  }

  function clearSelection() {
    setActiveReportId("");
    setActiveReportTitle("");
    savedSnapshotKeyRef.current = "";
    setSavedSnapshotKey("");
    setSelected(new Set<string>());
  }

  function buildComputedValues() {
    const values: Record<string, ComputedValues> = {};
    for (const location of selectedLocations) {
      const name = location.location_name;
      values[name] = {
        ...savedValue(name),
        totalCustomers: totalCustomers(name),
        totalReviewsLastMonth: report.metrics[name]?.lastMonth ?? null,
        totalReviewsAsOfNow: report.metrics[name]?.asOfNow ?? null,
        totalReviewsCollected: report.metrics[name]?.collected ?? null,
        manuallyCalculatedReviews: report.metrics[name]?.manualCount ?? null,
        actualReviewsSincePreviousReport: report.metrics[name]?.newSincePrevious ?? null,
        lastCountedReview: report.metrics[name]?.lastCountedReview ?? null,
        reviewMarkers: reviewCounts[name]?.reviewMarkers ?? [],
        deletedReviews: report.metrics[name]?.deleted ?? null,
        conversionRate: conversionRate(name),
        rating: performanceMetric(name, "rating"),
        googleSearchMobile: performanceMetric(name, "googleSearchMobile"),
        googleSearchDesktop: performanceMetric(name, "googleSearchDesktop"),
        googleMapsMobile: performanceMetric(name, "googleMapsMobile"),
        googleMapsDesktop: performanceMetric(name, "googleMapsDesktop"),
        calls: performanceMetric(name, "calls"),
        chatClicks: chatClicks(name),
        directions: performanceMetric(name, "directions"),
        websiteClicks: performanceMetric(name, "websiteClicks"),
        engagementPer100Views: engagementPer100Views(name),
        errors: reviewCounts[name]?.errors ?? [],
      };
    }
    return values;
  }

  async function saveReportRun() {
    if (!reportReady || editorBusy || !canManage) return;
    setSavingReport(true);
    setStatus("");
    setReportError("");
    try {
      const title = `Google Reviews ${monthLabel(startDate)} ${formatReportDate(startDate)}-${formatReportDate(endDate)}`;
      const res = await fetch("/api/google-shops/review-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          startDate,
          endDate,
          monthLabel: monthLabel(startDate),
          locations: selectedLocations.map((location) => ({
            locationName: location.location_name,
            displayName: location.display_name,
            googleEmail: location.google_email,
          })),
          manualValues,
          computedValues: buildComputedValues(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save report");
      setReports((prev) => [data.report, ...prev]);
      hydrateSavedReport(data.report);
      notify.success("Report saved.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSavingReport(false);
    }
  }

  async function loadSavedReport(id: string) {
    if (editorBusy) return;
    setLoadingReportId(id);
    setStatus("");
    setReportError("");
    try {
      const res = await fetch(`/api/google-shops/review-reports/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load report");
      const saved = data.report;
      const loadedFromSnapshot = hydrateSavedReport(saved);
      if (loadedFromSnapshot) setLoadingReportId("");
    } catch (err) {
      setReportError(errorMessage(err));
      setLoadingReportId("");
    }
  }

  async function deleteSavedReport(id: string) {
    if (editorBusy || !canManage) return;
    if (!confirm("Delete this saved review report? This frees the database space used by this report."))
      return;
    setDeletingReportId(id);
    setStatus("");
    setReportError("");
    try {
      const res = await fetch(`/api/google-shops/review-reports/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to delete report");
      setReports((prev) => prev.filter((report) => report.id !== id));
      setActiveReportTitle((prev) => {
        const deleted = reports.find((report) => report.id === id);
        return deleted?.title === prev ? "" : prev;
      });
      setActiveReportId((prev) => (prev === id ? "" : prev));
      notify.success("Report deleted.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setDeletingReportId("");
    }
  }

  function exportDesignedReport() {
    if (!reportReady || editorBusy) return;
    const exportOrder = ["Kiribathgoda", "CoolPlanet", "Pepiliyana", "OGF", "Maharagama", "Galle"];
    const orderedLocations = exportOrder
      .map((label) => selectedLocations.find((location) => exportLocationLabel(location) === label))
      .filter((location): location is ReportLocation => Boolean(location));
    const remainingLocations = selectedLocations.filter((location) => !orderedLocations.includes(location));
    const exportLocations = [...orderedLocations, ...remainingLocations];
    const locationLabels = exportLocations.map(exportLocationLabel);
    const byLocation = (getValue: (name: string) => string | number | null) => exportLocations.map((location) => getValue(location.location_name));
    const reportRange = `${formatReportDate(startDate)}-${formatReportDate(endDate)}`;
    const rows = [
      ["Google Reviews"],
      [monthLabel(startDate)],
      [reportRange],
      ["Criteria & Location", ...locationLabels],
      ["Total Customers", ...byLocation((name) => displayNumber(totalCustomers(name)))],
      ["Total Reviews last Month", ...byLocation((name) => displayNumber(report.metrics[name]?.lastMonth))],
      ["Total Reviews as of now", ...byLocation((name) => displayNumber(report.metrics[name]?.asOfNow))],
      ["Total Reviews Collected", ...byLocation((name) => displayNumber(report.metrics[name]?.collected))],
      [
        "Manually Calculated Reviews",
        ...byLocation((name) => displayNumber(report.metrics[name]?.manualCount)),
      ],
      ["No of Deleted Reviews", ...byLocation((name) => displayNumber(report.metrics[name]?.deleted))],
      ["Conversion Rate", ...byLocation((name) => {
        const value = conversionRate(name);
        return value === null ? "" : value / 100;
      })],
      ["Monthly Target", ...byLocation(() => 0.25)],
      [],
      [],
      [monthLabel(startDate)],
      [reportRange],
      ["Criteria & Location", ...locationLabels],
      [
        "Manually Calculated Reviews",
        ...byLocation((name) => displayNumber(report.metrics[name]?.manualCount)),
      ],
      ["Ratings", ...byLocation((name) => numberValue(formatRating(performanceMetric(name, "rating"))))],
      [
        "Google Search - Mobile",
        ...byLocation((name) => displayNumber(performanceMetric(name, "googleSearchMobile"))),
      ],
      [
        "Google Search - Desktop",
        ...byLocation((name) => displayNumber(performanceMetric(name, "googleSearchDesktop"))),
      ],
      [
        "Google Maps - Mobile",
        ...byLocation((name) => displayNumber(performanceMetric(name, "googleMapsMobile"))),
      ],
      [
        "Google Maps - Desktop",
        ...byLocation((name) => displayNumber(performanceMetric(name, "googleMapsDesktop"))),
      ],
      ["Calls", ...byLocation((name) => displayNumber(performanceMetric(name, "calls")))],
      [
        "Chat Clicks",
        ...byLocation((name) => {
          return displayNumber(chatClicks(name));
        }),
      ],
      ["Directions", ...byLocation((name) => displayNumber(performanceMetric(name, "directions")))],
      ["Website clicks", ...byLocation((name) => displayNumber(performanceMetric(name, "websiteClicks")))],
      ["Engagement per 100 views", ...byLocation((name) => {
        const value = engagementPer100Views(name);
        return value === null ? "" : value / 100;
      })],
    ];

    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    const columnCount = Math.max(...rows.map((row) => row.length));
    const thinBorder = { style: "thin" as const, color: { rgb: "000000" } };
    const bordered = { top: thinBorder, right: thinBorder, bottom: thinBorder, left: thinBorder };
    const fill = (rgb: string) => ({ patternType: "solid" as const, fgColor: { rgb } });
    const headerRows = new Set([3, 16]);
    const greenRows = new Set([8, 17]);
    const yellowRows = new Set([10]);
    const borderedRows = new Set([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
    ]);
    const titleRows = new Set([0, 1, 2, 14, 15]);
    const percentRows = new Set([10, 11, 27]);
    const decimalRows = new Set([18]);

    rows.forEach((row, rowIndex) => {
      for (let colIndex = 0; colIndex < columnCount; colIndex += 1) {
        const address = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
        if (!worksheet[address]) worksheet[address] = { t: "s", v: "" };
        const style: XLSX.CellStyle = {
          font: {
            name: "Aptos Narrow",
            sz: 10,
            color: { rgb: rowIndex === 9 ? "FF0000" : "000000" },
            bold: titleRows.has(rowIndex) || headerRows.has(rowIndex),
          },
          alignment: {
            horizontal: colIndex === 0 ? (headerRows.has(rowIndex) ? "center" : "left") : "right",
            vertical: "center",
          },
        };
        if (borderedRows.has(rowIndex)) {
          style.border = bordered;
          if (headerRows.has(rowIndex)) style.fill = fill("CAEDFB");
          else if (greenRows.has(rowIndex)) style.fill = fill("8ED973");
          else if (yellowRows.has(rowIndex)) style.fill = fill("FFFF00");
          else style.fill = fill("F2F2F2");
        }
        worksheet[address].s = style;
        if (percentRows.has(rowIndex) && colIndex > 0 && worksheet[address].v !== "")
          worksheet[address].z = "0.0%";
        if (decimalRows.has(rowIndex) && colIndex > 0 && worksheet[address].v !== "")
          worksheet[address].z = "0.00";
      }
    });

    for (let colIndex = 1; colIndex < columnCount; colIndex += 1) {
      // Frozen snapshots retain their stored values when opened in a spreadsheet too.
      if (savedSnapshotKey === reportSelectionKey) continue;
      const totalCustomersCell = XLSX.utils.encode_cell({ r: 4, c: colIndex });
      const lastMonthCell = XLSX.utils.encode_cell({ r: 5, c: colIndex });
      const asOfNowCell = XLSX.utils.encode_cell({ r: 6, c: colIndex });
      const collectedCell = XLSX.utils.encode_cell({ r: 7, c: colIndex });
      const manualCell = XLSX.utils.encode_cell({ r: 8, c: colIndex });
      const deletedCell = XLSX.utils.encode_cell({ r: 9, c: colIndex });
      const conversionCell = XLSX.utils.encode_cell({ r: 10, c: colIndex });
      const searchMobileCell = XLSX.utils.encode_cell({ r: 19, c: colIndex });
      const mapsDesktopCell = XLSX.utils.encode_cell({ r: 22, c: colIndex });
      const callsCell = XLSX.utils.encode_cell({ r: 23, c: colIndex });
      const chatsCell = XLSX.utils.encode_cell({ r: 24, c: colIndex });
      const directionsCell = XLSX.utils.encode_cell({ r: 25, c: colIndex });
      const websiteCell = XLSX.utils.encode_cell({ r: 26, c: colIndex });
      const engagementCell = XLSX.utils.encode_cell({ r: 27, c: colIndex });
      worksheet[collectedCell].f = `${asOfNowCell}-${lastMonthCell}`;
      worksheet[deletedCell].f = `${manualCell}-${collectedCell}`;
      worksheet[conversionCell].f = `IF(${totalCustomersCell}=0,"",${collectedCell}/${totalCustomersCell})`;
      worksheet[engagementCell].f =
        `IF(SUM(${searchMobileCell}:${mapsDesktopCell})=0,"",(${callsCell}+${chatsCell}+${directionsCell}+${websiteCell})/SUM(${searchMobileCell}:${mapsDesktopCell}))`;
    }

    worksheet["!cols"] = [
      { wch: 25 },
      ...exportLocations.map((location) => ({ wch: Math.max(10, exportLocationLabel(location).length + 1) })),
    ];
    worksheet["!rows"] = rows.map((row) => ({ hpt: row.length === 0 ? 18 : 15 }));
    XLSX.utils.book_append_sheet(workbook, worksheet, "Report");
    XLSX.writeFile(workbook, `google-reviews-${startDate}-to-${endDate}.xlsx`);
  }

  const invalidRange = Boolean(startDate && endDate && startOfInputDate(startDate) > startOfInputDate(endDate));
  const missingSelectedCount = [...selected].filter(
    (locationName) => !locations.some((location) => location.location_name === locationName),
  ).length;
  const reportBuilt =
    !counterLoading &&
    selectedLocations.length > 0 &&
    selectedLocations.every((location) => completeReviewCounts(reviewCounts[location.location_name]));
  const reportReady = reportBuilt && !invalidRange &&
    (savedSnapshotKey === reportSelectionKey || reportsReady);
  const reportBuilding = counterLoading;

  useEffect(() => {
    if (loadingReportId && !counterLoading && (reportReady || counterError)) {
      setLoadingReportId("");
      if (reportReady && activeReportTitle) setStatus(`Loaded ${activeReportTitle}.`);
    }
  }, [activeReportTitle, counterError, counterLoading, loadingReportId, reportReady]);

  async function updateSnapshot() {
    if (!activeReportId || !reportReady || editorBusy || !canManage) return;
    setSavingReport(true);
    setReportError("");
    try {
      const res = await fetch(`/api/google-shops/review-reports/${activeReportId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manualValues, computedValues: buildComputedValues() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update saved report.");
      setReports((prev) => prev.map((row) => (row.id === activeReportId ? data.report : row)));
      hydrateSavedReport(data.report);
      notify.success("Report updated.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSavingReport(false);
    }
  }

  return (
    <div className="px-2 py-4 sm:px-5 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Review Counter</h1>
          <p className="text-sm text-muted-foreground mt-1">Spreadsheet-style Google review count report.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline"
            onClick={loadData}
            disabled={(editorBusy) || (loading)}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground bg-card border border-border hover:border-border px-3 py-2 rounded-lg transition-colors disabled:opacity-50"
          >
            <Loader2 className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </Button>
          <Button variant="ghost"
            onClick={exportDesignedReport}
            disabled={(editorBusy) || (loading || invalidRange || !reportReady)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-200 text-white px-4 py-2 rounded-lg transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M8 12l4 4m0 0l4-4m-4 4V4"
              />
            </svg>
            Export Report
          </Button>
          {canManage && activeReportId && (
            <Button aria-busy={savingReport} variant="outline"
              disabled={(editorBusy) || (savingReport || !reportReady)}
              onClick={updateSnapshot}
              className="rounded-lg border bg-card px-4 py-2 text-sm font-medium disabled:opacity-50"
            >{savingReport && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {savingReport ? "Saving..." : "Update saved report"}
            </Button>
          )}
          <Button aria-busy={savingReport} variant="default"
            hidden={!canManage}
            onClick={saveReportRun}
            disabled={(editorBusy) || (loading || savingReport || invalidRange || !reportReady)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-lg transition-colors"
          >{savingReport && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            {reportBuilding ? "Building report..." : savingReport ? "Saving..." : "Run / Save Report"}
          </Button>
        </div>
      </div>

      {(status || reportError) && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${reportError ? "border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300" : "border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"}`}
        >
          {reportError || status}
        </div>
      )}

      {reportBuilding && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50 dark:bg-sky-950/40 px-4 py-3 text-sm font-medium text-sky-800 dark:text-sky-300">
          Building report...
        </div>
      )}

      {activeReportTitle && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50 dark:bg-sky-950/40 px-4 py-3 text-sm text-sky-800 dark:text-sky-300">
          Active report: <span className="font-semibold">{activeReportTitle}</span>
          {missingSelectedCount > 0 && (
            <span className="ml-2 text-amber-700 dark:text-amber-300">
              {missingSelectedCount} saved profile{missingSelectedCount === 1 ? "" : "s"} no longer enabled.
            </span>
          )}
        </div>
      )}

      <section className="bg-card border border-border rounded-xl px-5 py-4">
        <div className="grid gap-4 md:grid-cols-[220px_220px_1fr]">
          <label className="block">
            <span className="text-xs font-semibold text-muted-foreground">Start Date</span>
            <Input disabled={editorBusy}
              type="date"
              value={startDate}
              onChange={(event) => {
                setActiveReportId("");
                setActiveReportTitle("");
                savedSnapshotKeyRef.current = "";
                setSavedSnapshotKey("");
                setStartDate(event.target.value);
              }}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-muted-foreground">End Date</span>
            <Input disabled={editorBusy}
              type="date"
              value={endDate}
              onChange={(event) => {
                setActiveReportId("");
                setActiveReportTitle("");
                savedSnapshotKeyRef.current = "";
                setSavedSnapshotKey("");
                setEndDate(event.target.value);
              }}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          <div className="flex flex-wrap items-end justify-end gap-2">
            <Button variant="ghost"
              onClick={loadReviewCounts}
              disabled={(editorBusy) || (counterLoading || invalidRange)}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-300 underline disabled:text-muted-foreground"
            >
              {counterLoading && <Loader2 aria-hidden className="size-4 animate-spin" />}
              {counterLoading ? "Counting reviews..." : "Refresh review counts"}
            </Button>
            <Button variant="ghost"
              onClick={selectAll}
              disabled={(editorBusy) || (counterLoading)}
              className="text-xs font-medium text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 underline disabled:text-muted-foreground"
            >
              Select all profiles
            </Button>
            <Button variant="ghost"
              onClick={clearSelection}
              disabled={(editorBusy) || (counterLoading)}
              className="text-xs font-medium text-muted-foreground hover:text-foreground underline disabled:text-muted-foreground"
            >
              Clear profiles
            </Button>
          </div>
        </div>
        {invalidRange && (
          <p className="mt-3 text-xs font-medium text-rose-600 dark:text-rose-300">
            Start date must be before or equal to end date.
          </p>
        )}
        {counterError && <p className="mt-3 text-xs font-medium text-amber-700 dark:text-amber-300">{counterError}</p>}
      </section>

      {error ? (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-xl px-5 py-4">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">Error</p>
          <p className="text-sm text-red-600 dark:text-red-300 mt-1">{error}</p>
        </div>
      ) : loading ? (
        <div className="text-center py-16 text-muted-foreground text-sm">Loading GBP profiles...</div>
      ) : locations.length === 0 && reports.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <p className="text-sm">No enabled GBP profiles found.</p>
          <p className="text-xs mt-2">
            Enable profiles from{" "}
            <Link href="/dashboard/google-shops/connect" className="text-sky-500 underline">
              GBP Connect
            </Link>
            .
          </p>
        </div>
      ) : (
        <>
          <section className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-border">
              <h2 className="text-sm font-semibold text-foreground">Customer Dump</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Upload the order invoice dump to fill Total Customers from unique POS customer phone counts.
              </p>
            </div>
            <div className="px-5 py-4 space-y-4">
              {companySettingsError && <div className="flex items-center justify-between gap-3">
                <p role="alert" className="text-sm text-destructive">{companySettingsError}</p>
                <Button variant="outline" disabled={editorBusy} onClick={() => loadCompanySettings()}>Retry settings</Button>
              </div>}
              {loadingCompanySettings && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="size-4 animate-spin" /> Loading customer dump settings...</p>}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {locations.map((location) => (
                  <label key={location.location_name} className="block min-w-0">
                    <span className="block text-xs font-semibold text-muted-foreground truncate">
                      {location.display_name}
                    </span>
                    <Input disabled={editorBusy || !companySettingsReady}
                      value={companySettings[location.location_name] ?? ""}
                      onChange={(event) => updateCompanySetting(location.location_name, event.target.value)}
                      placeholder="Company in POS warehouse"
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Use comma-separated values when one location should match multiple POS warehouse names.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button aria-busy={savingCompanySettings} variant="default"
                  type="button"
                  hidden={!canManage}
                  onClick={saveCompanySettings}
                  disabled={editorBusy || !companySettingsReady}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >{savingCompanySettings && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                  {savingCompanySettings ? "Saving..." : "Save settings"}
                </Button>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground hover:border-sky-300">
                  <svg
                    className="h-4 w-4 text-muted-foreground"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M12 4v12m0-12l4 4m-4-4L8 8"
                    />
                  </svg>
                  {uploadingDump && <Loader2 aria-hidden className="size-4 animate-spin" />}
                  {uploadingDump ? "Reading dump..." : "Upload dump report"}
                  <input disabled={editorBusy || !companySettingsReady} type="file" accept=".csv,text/csv" onChange={uploadPosDump} className="sr-only" />
                </label>
                <Button disabled={editorBusy} variant="ghost"
                  type="button"
                  onClick={() => {
                    setPosDumpRows([]);
                    setPosDumpFileName("");
                    setPosCustomerCounts(emptyLocationMap(locations, null));
                    setPosDumpStatus("");
                    setPosDumpError("");
                  }}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground underline"
                >
                  Clear dump counts
                </Button>
                {posDumpStatus && (
                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{posDumpStatus}</span>
                )}
                {posDumpError && <span className="text-xs font-medium text-red-600 dark:text-red-300">{posDumpError}</span>}
              </div>
            </div>
          </section>

          <section className="bg-card border border-border rounded-xl px-5 py-4">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {locations.map((location) => (
                <label
                  key={location.location_name}
                  className="flex min-w-0 items-start gap-3 rounded-lg border border-border px-3 py-2.5 cursor-pointer hover:border-sky-300 transition-colors"
                >
                  <input disabled={editorBusy}
                    type="checkbox"
                    checked={selected.has(location.location_name)}
                    onChange={() => toggleLocation(location.location_name)}
                    className="mt-0.5 h-4 w-4 rounded border-border text-sky-500 focus:ring-ring"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground truncate">
                      {location.display_name}
                    </span>
                    <span className="block text-[11px] text-muted-foreground truncate">{location.google_email}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Previous Reports</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Load stored manual counts or delete old report snapshots.
                </p>
              </div>
              <Button variant="ghost"
                onClick={loadReports}
                disabled={(editorBusy) || (reportsLoading)}
                className="text-xs font-medium text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 underline disabled:text-muted-foreground"
              >
                {reportsLoading ? "Refreshing..." : "Refresh"}
              </Button>
            </div>
            {reportsLoading ? (
              <p className="px-5 py-8 text-sm text-muted-foreground text-center">Loading reports...</p>
            ) : reports.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted-foreground text-center">No saved review reports yet.</p>
            ) : (
              <div className="max-h-80 overflow-auto">
                <table className="min-w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-muted shadow-[0_1px_0_0_rgb(226_232_240)]">
                    <tr>
                      <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Report
                      </th>
                      <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Date Range
                      </th>
                      <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Profiles
                      </th>
                      <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Saved
                      </th>
                      <th className="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {reports.map((savedReport) => (
                      <tr key={savedReport.id} className="hover:bg-muted">
                        <td className="px-5 py-3 font-medium text-foreground">{savedReport.title}</td>
                        <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                          {formatReportDate(savedReport.startDate)}-{formatReportDate(savedReport.endDate)}
                        </td>
                        <td className="px-5 py-3 text-muted-foreground">{savedReport.locations?.length ?? 0}</td>
                        <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                          {formatSavedAt(savedReport.createdAt)}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button variant="default"
                              onClick={() => loadSavedReport(savedReport.id)}
                              disabled={(editorBusy) || (Boolean(loadingReportId) || counterLoading || reportBuilding)}
                              className="text-xs font-semibold text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/40 disabled:opacity-50 px-3 py-1.5 rounded-lg transition-colors"
                            >
                              {loadingReportId === savedReport.id
                                ? "Loading..."
                                : counterLoading
                                  ? "Building..."
                                  : "Load"}
                            </Button>
                            <Button variant="ghost"
                              hidden={!canManage}
                              onClick={() => deleteSavedReport(savedReport.id)}
                              disabled={
                                (editorBusy) || (deletingReportId === savedReport.id || counterLoading || reportBuilding)
                              }
                              className="text-xs font-semibold text-red-600 dark:text-red-300 hover:text-red-800 dark:hover:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/40 disabled:opacity-50 px-3 py-1.5 rounded-lg transition-colors"
                            >
                              {deletingReportId === savedReport.id ? "Deleting..." : "Delete"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto p-3">
              <table className="border-collapse bg-white text-base text-black">
                <caption className="caption-top text-left pb-1">
                  <div className="font-bold">Google Reviews</div>
                  <div className="font-bold">{monthLabel(startDate)}</div>
                  <div className="font-bold">
                    {formatReportDate(startDate)}-{formatReportDate(endDate)}
                  </div>
                </caption>
                <thead>
                  <tr>
                    <th className="border border-black bg-sky-100 px-1.5 py-0.5 text-left font-bold min-w-55">
                      Criteria &amp; Location
                    </th>
                    {selectedLocations.map((location) => (
                      <th
                        key={location.location_name}
                        className="border border-black bg-sky-100 px-1.5 py-0.5 text-right font-bold whitespace-nowrap min-w-24"
                      >
                        {location.display_name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Total Customers
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {displayNumber(totalCustomers(location.location_name))}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Total Reviews last Month
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {counterLoading
                          ? "..."
                          : displayNumber(report.metrics[location.location_name]?.lastMonth)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Total Reviews as of now
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {counterLoading
                          ? "..."
                          : displayNumber(report.metrics[location.location_name]?.asOfNow)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Total Reviews Collected
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {counterLoading
                          ? "..."
                          : displayNumber(report.metrics[location.location_name]?.collected)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-green-300 px-1.5 py-0.5 text-left font-normal">
                      Manually Calculated Reviews
                    </th>
                    {selectedLocations.map((location) =>
                      counterLoading ? (
                        <td
                          key={location.location_name}
                          className="border border-black bg-green-300 px-1.5 py-0.5 text-right tabular-nums font-bold"
                        >
                          ...
                        </td>
                      ) : (
                        <EditableCell
                          disabled={editorBusy}
                          key={location.location_name}
                          value={manualOrCalculatedReviews(location.location_name)}
                          onChange={(value) =>
                            updateManual("manuallyCalculatedReviews", location.location_name, value)
                          }
                          className="bg-green-300 font-bold"
                        />
                      ),
                    )}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal text-red-600">
                      No of Deleted Reviews
                    </th>
                    {selectedLocations.map((location) => {
                      const deleted = report.metrics[location.location_name]?.deleted;
                      return (
                        <td
                          key={location.location_name}
                          className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums text-red-600"
                        >
                          {displayNumber(deleted)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <th className="border border-black bg-yellow-300 px-1.5 py-0.5 text-left font-normal">
                      Conversion Rate
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-yellow-300 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {formatPercent(conversionRate(location.location_name))}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Monthly Target
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        25%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="h-6" colSpan={selectedLocations.length + 1}></td>
                  </tr>
                  <tr>
                    <td className="h-6" colSpan={selectedLocations.length + 1}></td>
                  </tr>
                  <tr>
                    <th className="border border-black px-1.5 py-0.5 text-left font-bold">
                      {monthLabel(startDate)}
                    </th>
                    {selectedLocations.map((location) => (
                      <td key={location.location_name} className="border border-black px-1.5 py-0.5"></td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black px-1.5 py-0.5 text-left font-bold">
                      {formatReportDate(startDate)}-{formatReportDate(endDate)}
                    </th>
                    {selectedLocations.map((location) => (
                      <td key={location.location_name} className="border border-black px-1.5 py-0.5"></td>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-sky-100 px-1.5 py-0.5 text-left font-bold min-w-55">
                      Criteria &amp; Location
                    </th>
                    {selectedLocations.map((location) => (
                      <th
                        key={location.location_name}
                        className="border border-black bg-sky-100 px-1.5 py-0.5 text-right font-bold whitespace-nowrap min-w-24"
                      >
                        {location.display_name}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Manually Calculated Reviews
                    </th>
                    {selectedLocations.map((location) =>
                      counterLoading ? (
                        <td
                          key={location.location_name}
                          className="border border-black bg-green-300 px-1.5 py-0.5 text-right tabular-nums font-bold"
                        >
                          ...
                        </td>
                      ) : (
                        <EditableCell
                          disabled={editorBusy}
                          key={location.location_name}
                          value={manualOrCalculatedReviews(location.location_name)}
                          onChange={(value) =>
                            updateManual("manuallyCalculatedReviews", location.location_name, value)
                          }
                          className="bg-green-300 font-bold"
                        />
                      ),
                    )}
                  </tr>
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Ratings
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {counterLoading
                          ? "..."
                          : formatRating(performanceMetric(location.location_name, "rating"))}
                      </td>
                    ))}
                  </tr>
                  {([
                    ["Google Search - Mobile", "googleSearchMobile"],
                    ["Google Search - Desktop", "googleSearchDesktop"],
                    ["Google Maps - Mobile", "googleMapsMobile"],
                    ["Google Maps - Desktop", "googleMapsDesktop"],
                    ["Calls", "calls"],
                  ] as const).map(([label, metric]) => (
                    <tr key={metric}>
                      <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                        {label}
                      </th>
                      {selectedLocations.map((location) => (
                        <td
                          key={location.location_name}
                          className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                        >
                          {counterLoading
                            ? "..."
                            : displayNumber(performanceMetric(location.location_name, metric))}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Chat Clicks
                    </th>
                    {selectedLocations.map((location) => {
                      const googleValue = performanceMetric(location.location_name, "chatClicks");
                      return googleValue !== null ? (
                        <td
                          key={location.location_name}
                          className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                        >
                          {counterLoading ? "..." : displayNumber(googleValue)}
                        </td>
                      ) : (
                        <EditableCell
                          disabled={editorBusy}
                          key={location.location_name}
                          value={savedValue(location.location_name) && !manualChanged("chatClicks", location.location_name)
                            ? displayNumber(chatClicks(location.location_name)) : manual("chatClicks", location.location_name)}
                          onChange={(value) => updateManual("chatClicks", location.location_name, value)}
                          className="bg-neutral-100"
                        />
                      );
                    })}
                  </tr>
                  {([
                    ["Directions", "directions"],
                    ["Website clicks", "websiteClicks"],
                  ] as const).map(([label, metric]) => (
                    <tr key={metric}>
                      <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                        {label}
                      </th>
                      {selectedLocations.map((location) => (
                        <td
                          key={location.location_name}
                          className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                        >
                          {counterLoading
                            ? "..."
                            : displayNumber(performanceMetric(location.location_name, metric))}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th className="border border-black bg-neutral-100 px-1.5 py-0.5 text-left font-normal">
                      Engagement per 100 views
                    </th>
                    {selectedLocations.map((location) => (
                      <td
                        key={location.location_name}
                        className="border border-black bg-neutral-100 px-1.5 py-0.5 text-right tabular-nums"
                      >
                        {counterLoading
                          ? "..."
                          : formatPercent(engagementPer100Views(location.location_name))}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
