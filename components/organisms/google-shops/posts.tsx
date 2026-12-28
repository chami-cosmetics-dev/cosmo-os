"use client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { notify } from "@/lib/notify";
import { loadPostSetup } from "@/lib/google-shops/client-data";
import { Card, CardContent } from "@/components/ui/card";

import type { ShopLocation } from "@/lib/google-shops/types";
import { errorMessage } from "@/lib/google-shops/types";

import Image from "next/image";
import { useState, useEffect, useRef } from "react";

// -- Gemini model picker (shared constants + localStorage helpers) -------------
type ImageData = { file: File; previewUrl: string; base64: string; mimeType: string };
type Composer = { imageData: ImageData | null; title: string; content: string; generating: boolean };
type PublishResult = { success: boolean; error?: string; scheduled?: boolean; scheduledLabel?: string };
const AI_MODEL_KEY = "gbp_gemini_model";
const MODEL_USAGE_KEY = "gbp_model_usage";

const GEMINI_MODELS = [
  {
    id: "gemini-3.5-flash",
    label: "3.5 Flash",
    badgeColor: "bg-violet-100 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300",
    description: "Latest · capable",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "3.1 Flash-Lite",
    badgeColor: "bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
    description: "Newest · fastest",
    rpd: 500,
    rpm: 15,
  },
  {
    id: "gemini-3.0-flash",
    label: "3.0 Flash",
    badgeColor: "bg-teal-100 text-teal-700",
    description: "Fast · reliable",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-2.5-flash",
    label: "2.5 Flash",
    badgeColor: "bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300",
    description: "Stable · grounded",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "2.5 Flash-Lite",
    badgeColor: "bg-muted text-muted-foreground",
    description: "Lite · low-cost",
    rpd: 20,
    rpm: 10,
  },
];
const DEFAULT_MODEL = GEMINI_MODELS[0].id;
const GBP_POST_SUMMARY_MAX_CHARS = 1500;

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}
function loadRawUsage(): Record<string, { date: string; used: number }> {
  try {
    return JSON.parse(localStorage.getItem(MODEL_USAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}
function readUsageToday() {
  const raw = loadRawUsage();
  const today = todayStr();
  const out: Record<string, number> = {};
  for (const m of GEMINI_MODELS) {
    const e = raw[m.id];
    out[m.id] = (e?.date === today ? e.used : 0) ?? 0;
  }
  return out;
}
function persistIncrement(modelId: string) {
  const raw = loadRawUsage();
  const today = todayStr();
  const e = raw[modelId];
  raw[modelId] = { date: today, used: (e?.date === today ? (e.used ?? 0) : 0) + 1 };
  localStorage.setItem(MODEL_USAGE_KEY, JSON.stringify(raw));
  return raw[modelId].used;
}
// -----------------------------------------------------------------------------

const POST_TYPES = [
  { key: "UPDATE", label: "Update" },
  { key: "OFFER", label: "Offer" },
  { key: "EVENT", label: "Event" },
];

const CTA_BUTTONS = [
  { key: "NONE", label: "None" },
  { key: "BOOK", label: "Book" },
  { key: "ORDER", label: "Order online" },
  { key: "SHOP", label: "Shop" },
  { key: "LEARN_MORE", label: "Learn more" },
  { key: "SIGN_UP", label: "Sign up" },
  { key: "CALL", label: "Call now" },
];

function isValidPublicUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function buildPostSummary(postType: string, title: string, content: string) {
  if (postType === "EVENT" || postType === "OFFER") {
    return content ?? "";
  }
  return title ? `${title}\n\n${content ?? ""}` : (content ?? "");
}

function buildScheduledTimeIso(dateStr: string, timeStr: string) {
  if (!dateStr || !timeStr) return null;
  const scheduledDate = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(scheduledDate.getTime())) return null;
  return scheduledDate.toISOString();
}

function formatScheduledTime(dateStr: string, timeStr: string) {
  if (!dateStr || !timeStr) return "";
  const scheduledDate = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(scheduledDate.getTime())) return "";
  return scheduledDate.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function UploadIcon() {
  return (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
      />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"
      />
    </svg>
  );
}

function ImageUploadZone({ imageData, onChange, disabled }: { imageData: ImageData | null; onChange: (image: ImageData | null) => void; disabled: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleFile(file: File | undefined) {
    if (disabled) return;
    if (!file || !["image/jpeg", "image/png"].includes(file.type) || file.size > 10485760 || !file.size)
      return notify.error("Select a JPEG or PNG up to 10 MiB.");
    const previewUrl = URL.createObjectURL(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      if (typeof e.target?.result !== "string") return;
      const base64 = e.target.result.split(",")[1];
      onChange({ file, previewUrl, base64, mimeType: file.type });
    };
    reader.readAsDataURL(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  if (imageData?.previewUrl) {
    return (
      <div className="relative group w-full h-36 rounded-xl overflow-hidden border border-border">
        <Image fill unoptimized src={imageData.previewUrl} alt="" className="w-full h-full object-cover" />
        <Button variant="ghost"
          disabled={disabled}
          aria-label="Remove post image"
          onClick={() => onChange(null)}
          size="icon-sm"
          className="absolute top-2 right-2 bg-black/60 hover:bg-black/80 text-white rounded-full"
        >
          <svg
            className="w-3.5 h-3.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </Button>
      </div>
    );
  }

  return (
    <div
      role="button"
      aria-label="Upload post image"
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(event) => { if (!disabled && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); inputRef.current?.click(); } }}
      onClick={() => { if (!disabled) inputRef.current?.click(); }}
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
      className="flex flex-col items-center justify-center w-full h-36 border-2 border-dashed border-border hover:border-sky-400 rounded-xl cursor-pointer transition-colors bg-muted hover:bg-sky-50 dark:hover:bg-sky-950/40"
    >
      <div className="text-muted-foreground mb-1">
        <UploadIcon />
      </div>
      <p className="text-xs text-muted-foreground font-medium">Click or drag image here</p>
      <p className="text-[10px] text-muted-foreground mt-0.5">JPG, PNG, WEBP up to 10 MB</p>
      <Input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
    </div>
  );
}

// Generates options like "00:00", "00:30", ..., "23:30"
const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const h = String(Math.floor(i / 2)).padStart(2, "0");
  const m = i % 2 === 0 ? "00" : "30";
  return `${h}:${m}`;
});

function TimeSelect({ value, onChange, placeholder = "Time (optional)", disabled }: { value: string; onChange: (value: string) => void; placeholder?: string; disabled: boolean }) {
  return (
    <select
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring min-w-0 bg-background text-foreground"
    >
      <option value="">{placeholder}</option>
      {TIME_OPTIONS.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

export default function PostsPage() {
  const [locations, setLocations] = useState<ShopLocation[]>([]);
  const [locLoading, setLocLoading] = useState(true);
  const [setupError, setSetupError] = useState("");
  const [setupRetry, setSetupRetry] = useState(0);
  const [selectedLocs, setSelectedLocs] = useState(new Set<string>());

  const [postType, setPostType] = useState("UPDATE");
  const [eventTitle, setEventTitle] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [offerTerms, setOfferTerms] = useState("");
  const [ctaActionType, setCtaActionType] = useState("LEARN_MORE");
  const [eventStartTime, setEventStartTime] = useState("");
  const [eventEndTime, setEventEndTime] = useState("");

  // CTA settings
  const [ctaMode, setCtaMode] = useState("common"); // 'common' | 'individual'
  const [commonCtaUrl, setCommonCtaUrl] = useState("");
  const [showCtaSettings, setShowCtaSettings] = useState(false);
  const [ctaDraftCommon, setCtaDraftCommon] = useState("");
  const [ctaDraftLocs, setCtaDraftLocs] = useState<Record<string, string>>({}); // locationName ? cta_url
  const [savingCta, setSavingCta] = useState(false);

  // Post prompt settings
  const [postPrompt, setPostPrompt] = useState("");
  const [showPromptSettings, setShowPromptSettings] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  const [sameContent, setSameContent] = useState(true);
  const [globalTitle, setGlobalTitle] = useState("");
  const [globalContent, setGlobalContent] = useState("");

  // perLoc[locationName] = { imageData, title, content, generating }
  const [perLoc, setPerLoc] = useState<Record<string, Composer>>({});

  const [publishing, setPublishing] = useState(false);
  const [publishResults, setPublishResults] = useState<Record<string, PublishResult> | null>(null);
  const [publishMode, setPublishMode] = useState("now");
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");

  const [geminiModel, setGeminiModel] = useState(DEFAULT_MODEL);
  const [modelUsage, setModelUsage] = useState<Record<string, number>>({});

  useEffect(() => {
    const savedModel = localStorage.getItem(AI_MODEL_KEY);
    if (savedModel && GEMINI_MODELS.some((m) => m.id === savedModel)) setGeminiModel(savedModel);
    setModelUsage(readUsageToday());
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadPostSetup().then((data) => {
      if (cancelled) return;
      setPostPrompt(data.prompt);
      setLocations(data.locations);
      setSelectedLocs(new Set(data.locations.map((location) => location.id)));
      const initial: Record<string, Composer> = {};
      for (const location of data.locations) {
        initial[location.id] = { imageData: null, title: "", content: "", generating: false };
      }
      setPerLoc(initial);
      setCommonCtaUrl(data.cta.commonCtaUrl);
      setCtaDraftLocs(Object.fromEntries(data.cta.locations.map((location) => [location.id, location.cta_url ?? ""])));
    }).catch((error) => {
      if (!cancelled) setSetupError(errorMessage(error));
    }).finally(() => {
      if (!cancelled) setLocLoading(false);
    });
    return () => { cancelled = true; };
  }, [setupRetry]);

  async function saveCtaSettings() {
    if (locLoading || setupError || publishing || savingCta || savingPrompt || anyGenerating) return;
    setSavingCta(true);
    try {
      const res = await fetch("/api/google-shops/connect/cta", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commonCtaUrl: ctaDraftCommon,
          locationCtas: locations.map((l) => ({ id: l.id, ctaUrl: ctaDraftLocs[l.id] || "" })),
        }),
      });
      if (!res.ok) return notify.error((await res.json()).error || "Save failed");
      setCommonCtaUrl(ctaDraftCommon);
      // Update cta_url on locations array so handlePublish picks up changes
      setLocations((prev) => prev.map((l) => ({ ...l, cta_url: ctaDraftLocs[l.id] ?? l.cta_url })));
      setShowCtaSettings(false);
      notify.success("Post button settings saved.");
    } catch (error) {
      notify.error(errorMessage(error));
    } finally {
      setSavingCta(false);
    }
  }

  function openCtaSettings() {
    if (locLoading || setupError || publishing || savingCta || savingPrompt || anyGenerating) return;
    setCtaDraftCommon(commonCtaUrl);
    setCtaDraftLocs(Object.fromEntries(locations.map((location) => [location.id, location.cta_url ?? ""])));
    setShowCtaSettings(true);
  }

  async function savePromptSettings() {
    if (locLoading || setupError || publishing || savingCta || savingPrompt || anyGenerating) return;
    setSavingPrompt(true);
    try {
      const res = await fetch("/api/google-shops/posts/prompt", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: promptDraft }),
      });
      if (!res.ok) return notify.error((await res.json()).error || "Save failed");
      setPostPrompt(promptDraft);
      setShowPromptSettings(false);
      notify.success("Post prompt saved.");
    } catch (error) {
      notify.error(errorMessage(error));
    } finally {
      setSavingPrompt(false);
    }
  }

  function openPromptSettings() {
    if (locLoading || setupError || publishing || savingCta || savingPrompt || anyGenerating) return;
    setPromptDraft(postPrompt);
    setShowPromptSettings(true);
  }

  function selectModel(id: string) {
    setGeminiModel(id);
    localStorage.setItem(AI_MODEL_KEY, id);
  }

  function resetComposer() {
    setPostType("UPDATE");
    setEventTitle("");
    setEventStart("");
    setEventEnd("");
    setCouponCode("");
    setOfferTerms("");
    setCtaActionType("LEARN_MORE");
    setEventStartTime("");
    setEventEndTime("");
    setSameContent(true);
    setGlobalTitle("");
    setGlobalContent("");
    setSelectedLocs(new Set(locations.map((loc) => loc.id)));
    setPerLoc((prev) => {
      const next: Record<string, Composer> = {};
      for (const loc of locations) {
        next[loc.id] = {
          imageData: null,
          title: "",
          content: "",
          generating: prev[loc.id]?.generating ?? false,
        };
      }
      return next;
    });
    setPublishMode("now");
    setScheduledDate("");
    setScheduledTime("");
    setPublishResults(null);
  }

  function toggleLocation(locationName: string) {
    setSelectedLocs((prev) => {
      const next = new Set(prev);
      if (next.has(locationName)) next.delete(locationName);
      else next.add(locationName);
      return next;
    });
  }

  function setLocImage(locationName: string, imageData: ImageData | null) {
    setPerLoc((prev) => ({
      ...prev,
      [locationName]: { ...prev[locationName], imageData },
    }));
  }

  function setLocContent(locationName: string, field: "title" | "content", value: string) {
    setPerLoc((prev) => ({
      ...prev,
      [locationName]: { ...prev[locationName], [field]: value },
    }));
  }

  async function generateForLocation(locationName: string) {
    const locData = perLoc[locationName];
    if (!locData?.imageData?.base64) return;

    setPerLoc((prev) => ({
      ...prev,
      [locationName]: { ...prev[locationName], generating: true },
    }));

    try {
      const res = await fetch("/api/google-shops/posts/generate-from-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: locData.imageData.base64,
          mimeType: locData.imageData.mimeType,
          postType,
          customPrompt: postPrompt,
          geminiModel,
        }),
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.error || "Generation failed.");
      {
        const c = persistIncrement(geminiModel);
        setModelUsage((p) => ({ ...p, [geminiModel]: c }));
      }

      // For EVENT/OFFER the title goes into eventTitle (the dedicated Title field)
      if ((postType === "EVENT" || postType === "OFFER") && data.title) {
        setEventTitle(data.title);
      }

      if (sameContent) {
        setGlobalTitle(data.title ?? "");
        setGlobalContent(data.content ?? "");
      } else {
        setPerLoc((prev) => ({
          ...prev,
          [locationName]: {
            ...prev[locationName],
            title: data.title ?? "",
            content: data.content ?? "",
          },
        }));
      }
    } catch (err) {
      notify.error(errorMessage(err));
    }

    setPerLoc((prev) => ({
      ...prev,
      [locationName]: { ...prev[locationName], generating: false },
    }));
  }

  async function uploadImage(locationName: string) {
    const imageData = perLoc[locationName]?.imageData;
    if (!imageData?.file) return "";

    const form = new FormData();
    form.set("file", imageData.file);
    const res = await fetch("/api/google-shops/post-images", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Image upload failed");
    return data.publicUrl;
  }

  function parseDateToApi(dateStr: string) {
    if (!dateStr) return null;
    const [y, m, d] = dateStr.split("-");
    return { year: parseInt(y), month: parseInt(m), day: parseInt(d) };
  }

  function parseTimeToApi(timeStr: string) {
    if (!timeStr) return null;
    const [h, mn] = timeStr.split(":");
    return { hours: parseInt(h), minutes: parseInt(mn), seconds: 0, nanos: 0 };
  }

  async function handlePublish() {
    if (locLoading || setupError || publishing || savingCta || savingPrompt || anyGenerating) return;
    const locsToPublish = locations.filter((l) => selectedLocs.has(l.id));
    if (!locsToPublish.length) return;
    if (new Set(locsToPublish.map((l) => l.location_name)).size !== locsToPublish.length) {
      setPublishResults({
        _scheduler: {
          success: false,
          error: "Choose just one connected account per location to avoid duplicate posts.",
        },
      });
      return;
    }

    const scheduledTimeIso =
      publishMode === "schedule" ? buildScheduledTimeIso(scheduledDate, scheduledTime) : null;
    if (publishMode === "schedule") {
      if (!scheduledTimeIso) {
        setPublishResults({
          _scheduler: { success: false, error: "Choose a valid schedule date and time." },
        });
        return;
      }
      if (new Date(scheduledTimeIso).getTime() <= Date.now()) {
        setPublishResults({
          _scheduler: { success: false, error: "Scheduled time must be in the future." },
        });
        return;
      }
    }

    setPublishing(true);
    setPublishResults(null);

    const results: Record<string, PublishResult> = {};

    for (const loc of locsToPublish) {
      try {
        const title = sameContent ? globalTitle : (perLoc[loc.id]?.title ?? "");
        const content = sameContent ? globalContent : (perLoc[loc.id]?.content ?? "");
        const summary = buildPostSummary(postType, title, content);

        if (!summary.trim())
          throw new Error("Post content is empty. Please add a description or generate from image.");
        if (summary.trim().length > GBP_POST_SUMMARY_MAX_CHARS) {
          throw new Error(
            `Post description is ${summary.trim().length.toLocaleString()} characters. Google Business Profile accepts ${GBP_POST_SUMMARY_MAX_CHARS.toLocaleString()} characters or fewer.`,
          );
        }

        const apiTopicType = postType === "UPDATE" ? "STANDARD" : postType;

        const resolvedCta = ctaMode === "common" ? commonCtaUrl : (loc.cta_url ?? "");

        const needsCtaUrl = postType !== "OFFER" && ctaActionType !== "NONE" && ctaActionType !== "CALL";
        if (needsCtaUrl && !isValidPublicUrl(resolvedCta)) {
          throw new Error(`A valid Button URL is required for ${ctaActionType}.`);
        }

        if (
          scheduledTimeIso &&
          perLoc[loc.id]?.imageData &&
          Date.parse(scheduledTimeIso) > Date.now() + 6 * 86400000
        )
          throw new Error("Schedule image posts within six days of upload.");
        const imageUrl = await uploadImage(loc.id);
        const body = {
          email: loc.google_email,
          locationName: loc.location_name,
          summaryText: summary,
          imageUrl,
          ctaUrl: needsCtaUrl ? resolvedCta : "",
          ctaActionType: postType !== "OFFER" ? ctaActionType : "NONE",
          topicType: apiTopicType,
          scheduledTime: scheduledTimeIso,
          ...((postType === "EVENT" || postType === "OFFER") && {
            eventData: {
              title: eventTitle,
              startDate: parseDateToApi(eventStart),
              endDate: parseDateToApi(eventEnd),
              ...((postType === "EVENT" || postType === "OFFER") && {
                startTime: parseTimeToApi(eventStartTime),
                endTime: parseTimeToApi(eventEndTime),
              }),
            },
          }),
          ...(postType === "OFFER" && {
            offerData: { couponCode, redeemUrl: resolvedCta, terms: offerTerms },
          }),
        };

        const res = await fetch("/api/google-shops/posts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        const respData = await res.json();
        if (!res.ok) throw new Error(respData.error ?? "Publish failed");

        results[loc.id] = {
          success: true,
          scheduled: publishMode === "schedule",
          scheduledLabel: publishMode === "schedule" ? formatScheduledTime(scheduledDate, scheduledTime) : "",
        };
      } catch (err) {
        results[loc.id] = { success: false, error: errorMessage(err) };
      }
    }

    setPublishResults(results);
    setPublishing(false);
  }

  const selectedCount = selectedLocs.size;
  const anyGenerating = Object.values(perLoc).some((d) => d.generating);
  const globalSummaryLength = buildPostSummary(postType, globalTitle, globalContent).trim().length;
  const globalSummaryTooLong = globalSummaryLength > GBP_POST_SUMMARY_MAX_CHARS;
  const publishActionLabel = publishMode === "schedule" ? "Schedule" : "Publish";
  const publishProgressLabel = publishMode === "schedule" ? "Scheduling" : "Publishing";
  const scheduledLabel = formatScheduledTime(scheduledDate, scheduledTime);

  if (locLoading || setupError) return (
    <Card className="mx-auto my-6 max-w-3xl">
      <CardContent className="flex items-center justify-between gap-3">
        {locLoading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin" /> Loading post settings...
        </p> : <>
          <p role="alert" className="text-sm text-destructive">{setupError}</p>
          <Button variant="outline" onClick={() => { setLocLoading(true); setSetupError(""); setSetupRetry((value) => value + 1); }}>Retry</Button>
        </>}
      </CardContent>
    </Card>
  );

  return (
    <div className="max-w-3xl mx-auto px-6 py-10 space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">GBP Post Creator</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Upload images, let Gemini write the content, and publish to one or more locations.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="outline"
            onClick={resetComposer}
            disabled={(publishing || savingCta || savingPrompt || anyGenerating) || (publishing || anyGenerating)}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground border border-border hover:border-border bg-card rounded-lg px-3 py-2 transition-colors disabled:opacity-50"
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
                d="M3 12a9 9 0 019-9 9.75 9.75 0 016.74 2.74L21 8"
              />
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 3v5h-5" />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 12a9 9 0 01-9 9 9.75 9.75 0 01-6.74-2.74L3 16"
              />
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 21v-5h5" />
            </svg>
            Reset
          </Button>
          <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="outline"
            onClick={openPromptSettings}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-sky-600 dark:hover:text-sky-300 border border-border hover:border-sky-300 bg-card rounded-lg px-3 py-2 transition-colors"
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
                d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.347.346A3.326 3.326 0 0013 18.35V19a2 2 0 11-4 0v-.65a3.326 3.326 0 00-.97-2.297l-.347-.346z"
              />
            </svg>
            AI Settings
            {(() => {
              const m = GEMINI_MODELS.find((x) => x.id === geminiModel);
              return m ? (
                <span className={`ml-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${m.badgeColor}`}>
                  {m.label}
                </span>
              ) : null;
            })()}
            {postPrompt && <span className="ml-0.5 w-1.5 h-1.5 rounded-full bg-primary inline-block" />}
          </Button>
        </div>
      </div>

      {/* Post type */}
      <div className="bg-card border border-border rounded-2xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Post Type</h2>
        <div className="flex flex-wrap gap-2">
          {POST_TYPES.map(({ key, label }) => (
            <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="default"
              key={key}
              onClick={() => setPostType(key)}
              className={`px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${postType === key
                  ? "bg-primary text-primary-foreground border-sky-500"
                  : "bg-card text-muted-foreground border-border hover:border-sky-300 hover:text-sky-600 dark:hover:text-sky-300"
                }`}
            >
              {label}
            </Button>
          ))}
        </div>

        {/* Event extra fields */}
        {postType === "EVENT" && (
          <div className="space-y-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Event Title*</label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="e.g. Summer Skincare Sale"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Start Date*</label>
                <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  type="date"
                  value={eventStart}
                  onChange={(e) => setEventStart(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Start Time</label>
                <TimeSelect disabled={publishing || savingCta || savingPrompt || anyGenerating} value={eventStartTime} onChange={setEventStartTime} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">End Date*</label>
                <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  type="date"
                  value={eventEnd}
                  onChange={(e) => setEventEnd(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">End Time</label>
                <TimeSelect disabled={publishing || savingCta || savingPrompt || anyGenerating} value={eventEndTime} onChange={setEventEndTime} />
              </div>
            </div>
          </div>
        )}

        {/* Offer extra fields */}
        {postType === "OFFER" && (
          <div className="space-y-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Offer Title*</label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="e.g. Summer Skincare Sale"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Start Date*</label>
                <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  type="date"
                  value={eventStart}
                  onChange={(e) => setEventStart(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Start Time</label>
                <TimeSelect disabled={publishing || savingCta || savingPrompt || anyGenerating} value={eventStartTime} onChange={setEventStartTime} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">End Date*</label>
                <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  type="date"
                  value={eventEnd}
                  onChange={(e) => setEventEnd(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">End Time</label>
                <TimeSelect disabled={publishing || savingCta || savingPrompt || anyGenerating} value={eventEndTime} onChange={setEventEndTime} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Coupon Code <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="text"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value)}
                placeholder="e.g. SUMMER20"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Terms &amp; Conditions <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="text"
                value={offerTerms}
                onChange={(e) => setOfferTerms(e.target.value)}
                placeholder="e.g. Valid until June 30. In-store only."
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-muted-foreground">Redeem Online URL</label>
                <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                  onClick={openCtaSettings}
                  className="flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 transition-colors"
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
                      d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                    />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                  Manage CTAs
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  { key: "common", label: "Common CTA" },
                  { key: "individual", label: "Individual CTAs" },
                ].map(({ key, label }) => (
                  <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="default"
                    key={key}
                    onClick={() => setCtaMode(key)}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-colors ${ctaMode === key
                        ? "bg-primary text-primary-foreground border-sky-500"
                        : "bg-card text-muted-foreground border-border hover:border-sky-300"
                      }`}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1.5">
                {ctaMode === "common" ? (
                  commonCtaUrl ? (
                    <>
                      <span className="text-muted-foreground font-medium">All locations ? </span>
                      {commonCtaUrl}
                    </>
                  ) : (
                    <span className="text-amber-500">No common CTA saved yet — click Manage CTAs</span>
                  )
                ) : (
                  "Each location uses its own saved CTA URL"
                )}
              </p>
            </div>
          </div>
        )}

        {/* CTA Button — UPDATE and EVENT only (OFFER uses redeemOnlineUrl) */}
        {postType !== "OFFER" && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-2">Button Type</label>
              <div className="flex flex-wrap gap-1.5">
                {CTA_BUTTONS.map(({ key, label }) => (
                  <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="default"
                    key={key}
                    onClick={() => setCtaActionType(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${ctaActionType === key
                        ? "bg-primary text-primary-foreground border-sky-500"
                        : "bg-card text-muted-foreground border-border hover:border-sky-300 hover:text-sky-600 dark:hover:text-sky-300"
                      }`}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            {ctaActionType === "CALL" && (
              <p className="text-[11px] text-muted-foreground bg-muted rounded-lg px-3 py-2">
                The &ldquo;Call now&rdquo; button uses your business phone number — no URL needed.
              </p>
            )}
            {ctaActionType !== "NONE" && ctaActionType !== "CALL" && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-muted-foreground">Button URL</label>
                  <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                    onClick={openCtaSettings}
                    className="flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 transition-colors"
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
                        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                    </svg>
                    Manage CTAs
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { key: "common", label: "Common CTA" },
                    { key: "individual", label: "Individual CTAs" },
                  ].map(({ key, label }) => (
                    <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="default"
                      key={key}
                      onClick={() => setCtaMode(key)}
                      className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-colors ${ctaMode === key
                          ? "bg-primary text-primary-foreground border-sky-500"
                          : "bg-card text-muted-foreground border-border hover:border-sky-300"
                        }`}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1.5">
                  {ctaMode === "common" ? (
                    commonCtaUrl ? (
                      <>
                        <span className="text-muted-foreground font-medium">All locations ? </span>
                        {commonCtaUrl}
                      </>
                    ) : (
                      <span className="text-amber-500">No common CTA saved yet — click Manage CTAs</span>
                    )
                  ) : (
                    "Each location uses its own saved CTA URL"
                  )}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scheduler */}
      <div className="bg-card border border-border rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Publish Time</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Send the post immediately or schedule it on Google Business Profile.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { key: "now", label: "Publish now" },
            { key: "schedule", label: "Schedule" },
          ].map(({ key, label }) => (
            <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="default"
              key={key}
              onClick={() => setPublishMode(key)}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-colors ${publishMode === key
                  ? "bg-primary text-primary-foreground border-sky-500"
                  : "bg-card text-muted-foreground border-border hover:border-sky-300"
                }`}
            >
              {label}
            </Button>
          ))}
        </div>
        {publishMode === "schedule" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Schedule Date*</label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="date"
                value={scheduledDate}
                min={todayStr()}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Schedule Time*</label>
              <TimeSelect disabled={publishing || savingCta || savingPrompt || anyGenerating} value={scheduledTime} onChange={setScheduledTime} placeholder="Choose time" />
            </div>
            {scheduledLabel && (
              <p className="sm:col-span-2 text-[11px] text-muted-foreground bg-muted rounded-lg px-3 py-2">
                Scheduled for {scheduledLabel}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Content mode toggle */}
      <div className="flex items-center justify-between gap-4 bg-card border border-border rounded-2xl px-5 py-4">
        <div>
          <p className="text-sm font-semibold text-foreground">Same content for all locations</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {sameContent
              ? "One shared title + description published to all selected locations."
              : "Each location gets its own title and description."}
          </p>
        </div>
        <Switch disabled={publishing || savingCta || savingPrompt || anyGenerating}
          checked={sameContent} onCheckedChange={setSameContent} aria-label="Same content for all locations" />
      </div>

      {/* Global content (when sameContent = true) */}
      {sameContent && (
        <div className="bg-card border border-border rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Shared Post Content</h2>
          <p className="text-xs text-muted-foreground">
            Generate content from any location&apos;s image below, or type it manually.
          </p>
          {postType === "UPDATE" && (
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Title</label>
              <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                type="text"
                value={globalTitle}
                onChange={(e) => setGlobalTitle(e.target.value)}
                placeholder="Post title…"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Description</label>
            <Textarea disabled={publishing || savingCta || savingPrompt || anyGenerating}
              value={globalContent}
              onChange={(e) => setGlobalContent(e.target.value)}
              placeholder="Post body text…"
              rows={4}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
            />
            <p
              className={`text-[10px] mt-0.5 text-right ${globalSummaryTooLong ? "text-red-500 font-medium" : "text-muted-foreground"}`}
            >
              {globalSummaryLength.toLocaleString()} / {GBP_POST_SUMMARY_MAX_CHARS.toLocaleString()} chars
            </p>
          </div>
        </div>
      )}

      {/* Locations */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">Locations</h2>
          {!locLoading && (
            <span className="text-xs text-muted-foreground">
              {selectedCount} of {locations.length} selected
            </span>
          )}
        </div>

        {locLoading ? (
          <div className="text-center py-10 text-muted-foreground text-sm">Loading locations…</div>
        ) : locations.length === 0 ? (
          <div className="bg-muted border border-border rounded-2xl px-5 py-8 text-center">
            <p className="text-sm text-muted-foreground">No enabled locations found.</p>
            <Link
              href="/dashboard/google-shops/connect"
              className="text-xs text-sky-500 underline mt-1 inline-block"
            >
              Connect a location ?
            </Link>
          </div>
        ) : (
          locations.map((loc) => {
            const isSelected = selectedLocs.has(loc.id);
            const locData = perLoc[loc.id] ?? {};
            const hasImage = !!locData.imageData?.base64;
            const locSummaryLength = buildPostSummary(
              postType,
              locData.title ?? "",
              locData.content ?? "",
            ).trim().length;
            const locSummaryTooLong = locSummaryLength > GBP_POST_SUMMARY_MAX_CHARS;

            return (
              <div
                key={loc.id}
                className={`bg-card border rounded-2xl p-5 transition-all ${isSelected ? "border-border" : "border-border opacity-60"
                  }`}
              >
                {/* Location header */}
                <div className="flex items-center gap-3 mb-4">
                  <input type="checkbox" disabled={publishing || savingCta || savingPrompt || anyGenerating}
                    checked={isSelected} onChange={() => toggleLocation(loc.id)}
                    aria-label={`Select ${loc.display_name}`} className="size-4 shrink-0 accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {loc.display_name} · {loc.google_email}
                    </p>
                    {loc.address && <p className="text-[11px] text-muted-foreground">{loc.address}</p>}
                  </div>
                </div>

                {isSelected && (
                  <div className="space-y-3">
                    {/* Image upload */}
                    <ImageUploadZone
                      disabled={publishing || savingCta || savingPrompt || anyGenerating}
                      imageData={locData.imageData}
                      onChange={(data) => setLocImage(loc.id, data)}
                    />

                    {/* Generate button */}
                    <Button variant="default"
                      onClick={() => generateForLocation(loc.id)}
                      disabled={(publishing || savingCta || savingPrompt || anyGenerating) || (!hasImage || locData.generating || anyGenerating)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/40 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 rounded-lg transition-colors w-full justify-center"
                    >
                      <SparkleIcon />
                      {locData.generating
                        ? "Generating…"
                        : sameContent
                          ? "Generate shared content from this image"
                          : "Generate content from image"}
                    </Button>

                    {/* Per-location content (when sameContent = false) */}
                    {!sameContent && (
                      <div className="space-y-3 pt-1">
                        {postType === "UPDATE" && (
                          <div>
                            <label className="block text-xs font-medium text-muted-foreground mb-1">
                              Title
                            </label>
                            <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                              type="text"
                              value={locData.title ?? ""}
                              onChange={(e) => setLocContent(loc.id, "title", e.target.value)}
                              placeholder="Post title…"
                              className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                        )}
                        <div>
                          <label className="block text-xs font-medium text-muted-foreground mb-1">
                            Description
                          </label>
                          <Textarea disabled={publishing || savingCta || savingPrompt || anyGenerating}
                            value={locData.content ?? ""}
                            onChange={(e) => setLocContent(loc.id, "content", e.target.value)}
                            placeholder="Post body text…"
                            rows={3}
                            className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                          />
                          <p
                            className={`text-[10px] mt-0.5 text-right ${locSummaryTooLong ? "text-red-500 font-medium" : "text-muted-foreground"}`}
                          >
                            {locSummaryLength.toLocaleString()} /{" "}
                            {GBP_POST_SUMMARY_MAX_CHARS.toLocaleString()} chars
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Publish */}
      {!locLoading && locations.length > 0 && (
        <Button aria-busy={publishing} variant="default"
          onClick={handlePublish}
          disabled={(publishing || savingCta || savingPrompt || anyGenerating) || (publishing || selectedCount === 0)}
          className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-3 rounded-xl text-sm transition-colors"
        >{publishing && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {publishing
            ? `${publishProgressLabel}…`
            : `${publishActionLabel} to ${selectedCount} location${selectedCount !== 1 ? "s" : ""}`}
        </Button>
      )}

      {/* Results */}
      {publishResults && (
        <div className="bg-card border border-border rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            {publishMode === "schedule" ? "Schedule Results" : "Publish Results"}
          </h2>
          {publishResults._scheduler && (
            <div className="flex items-start gap-2">
              <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-red-100 dark:bg-red-950/40 flex items-center justify-center">
                <svg
                  className="w-2.5 h-2.5 text-red-600 dark:text-red-300"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={3}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </span>
              <p className="text-xs text-red-600 dark:text-red-300">{publishResults._scheduler.error}</p>
            </div>
          )}
          {locations
            .filter((l) => publishResults[l.id])
            .map((loc) => {
              const res = publishResults[loc.id];
              return (
                <div key={loc.id} className="flex items-start gap-2">
                  {res.success ? (
                    <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-950/40 flex items-center justify-center">
                      <svg
                        className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-300"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    </span>
                  ) : (
                    <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-red-100 dark:bg-red-950/40 flex items-center justify-center">
                      <svg
                        className="w-2.5 h-2.5 text-red-600 dark:text-red-300"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </span>
                  )}
                  <div>
                    <p className="text-xs font-medium text-foreground">
                      {loc.display_name} · {loc.google_email}
                    </p>
                    {res.success && res.scheduled && (
                      <p className="text-xs text-emerald-600 dark:text-emerald-300 mt-0.5">Scheduled for {res.scheduledLabel}</p>
                    )}
                    {!res.success && <p className="text-xs text-red-600 dark:text-red-300 mt-0.5">{res.error}</p>}
                  </div>
                </div>
              );
            })}
        </div>
      )}
      {showCtaSettings && (
        <Dialog open onOpenChange={(open) => { if (!open && !(publishing || savingCta || savingPrompt || anyGenerating)) { setShowCtaSettings(false); } }}>
          <DialogContent showCloseButton={false} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { if (publishing || savingCta || savingPrompt || anyGenerating) event.preventDefault(); }} className="w-[calc(100%-2rem)] max-w-xl max-h-[90dvh] rounded-xl flex flex-col gap-0 overflow-hidden p-0">
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 px-4 sm:px-6 pt-6 pb-4 border-b border-border">
              <div>
                <DialogTitle className="text-base font-bold text-foreground">CTA URL Settings</DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Save links here to reuse them on future posts.
                </p>
              </div>
              <Button aria-label="Close settings" size="icon-sm" disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                onClick={() => setShowCtaSettings(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </Button>
            </div>

            <div className="min-h-0 overflow-y-auto px-4 py-5 sm:px-6 space-y-5">
              {/* Common CTA */}
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">Common CTA URL</label>
                <p className="text-[11px] text-muted-foreground mb-2">
                  Used for all locations when &ldquo;Common CTA&rdquo; mode is selected.
                </p>
                <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  type="url"
                  value={ctaDraftCommon}
                  onChange={(e) => setCtaDraftCommon(e.target.value)}
                  placeholder="https://cosmetics.lk"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              {/* Per-location CTAs */}
              <div>
                <p className="text-xs font-semibold text-foreground mb-1">Individual CTA URLs</p>
                <p className="text-[11px] text-muted-foreground mb-3">
                  Used when &ldquo;Individual CTAs&rdquo; mode is selected.
                </p>
                <div className="space-y-3">
                  {locations.map((loc) => (
                    <div key={loc.id}>
                      <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                        {loc.display_name}
                      </label>
                      <Input disabled={publishing || savingCta || savingPrompt || anyGenerating}
                        type="url"
                        value={ctaDraftLocs[loc.id] ?? ""}
                        onChange={(e) => setCtaDraftLocs((prev) => ({ ...prev, [loc.id]: e.target.value }))}
                        placeholder="https://cosmetics.lk/location-page"
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 flex-wrap justify-end gap-2 px-4 sm:px-6 py-4 border-t border-border">
              <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                onClick={() => setShowCtaSettings(false)}
                className="text-xs text-muted-foreground hover:text-foreground px-4 py-2 rounded-lg hover:bg-muted transition-colors"
              >
                Cancel
              </Button>
              <Button aria-busy={savingCta} variant="default"
                onClick={saveCtaSettings}
                disabled={(publishing || savingCta || savingPrompt || anyGenerating) || (savingCta)}
                className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2 rounded-lg transition-colors"
              >{savingCta && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {savingCta ? "Saving…" : "Save"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Prompt Settings modal */}
      {showPromptSettings && (
        <Dialog open onOpenChange={(open) => { if (!open && !(publishing || savingCta || savingPrompt || anyGenerating)) { setShowPromptSettings(false); } }}>
          <DialogContent showCloseButton={false} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { if (publishing || savingCta || savingPrompt || anyGenerating) event.preventDefault(); }} className="w-[calc(100%-2rem)] max-w-xl max-h-[90dvh] rounded-xl flex flex-col gap-0 overflow-hidden p-0">
            <div className="flex shrink-0 items-center justify-between px-6 pt-6 pb-4 border-b border-border">
              <div>
                <DialogTitle className="text-base font-bold text-foreground">AI Settings</DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose a model and customise how Gemini writes post content.
                </p>
              </div>
              <Button aria-label="Close settings" size="icon-sm" disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                onClick={() => setShowPromptSettings(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </Button>
            </div>
            <div className="min-h-0 overflow-y-auto px-6 py-5 space-y-5">
              {/* Model picker */}
              <div>
                <p className="text-xs font-semibold text-foreground mb-2">Gemini Model</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {GEMINI_MODELS.map((m) => {
                    const used = modelUsage[m.id] ?? 0;
                    const remaining = Math.max(0, m.rpd - used);
                    const pct = remaining / m.rpd;
                    const barColor =
                      pct > 0.5 ? "bg-emerald-400" : pct > 0.2 ? "bg-amber-400" : "bg-rose-400";
                    const remainColor =
                      pct > 0.5 ? "text-emerald-700 dark:text-emerald-300 dark:text-emerald-400" : pct > 0.2 ? "text-amber-700 dark:text-amber-300 dark:text-amber-400" : "text-rose-600 dark:text-rose-300 dark:text-rose-400";
                    return (
                      <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="outline"
                        key={m.id}
                        type="button"
                        aria-pressed={geminiModel === m.id}
                        onClick={() => selectModel(m.id)}
                        className={`h-auto min-w-0 w-full flex-col items-start justify-start gap-1 whitespace-normal rounded-xl px-3 py-2.5 text-left ${geminiModel === m.id ? "border-primary bg-primary/10 ring-1 ring-primary hover:bg-primary/15 dark:bg-primary/10 dark:hover:bg-primary/15" : "border-border bg-card hover:bg-muted dark:bg-card dark:hover:bg-muted"}`}
                      >
                        <div className="flex items-center gap-1.5 w-full flex-wrap">
                          <span className="text-xs font-semibold text-foreground">{m.label}</span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${m.badgeColor}`}
                          >
                            {m.rpd} RPD
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground leading-tight">{m.description}</span>
                        <div className="w-full mt-auto pt-1">
                          <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${barColor}`}
                              style={{ width: `${pct * 100}%` }}
                            />
                          </div>
                          <p className={`text-[10px] font-semibold mt-0.5 tabular-nums ${remainColor}`}>
                            {remaining.toLocaleString()} left
                          </p>
                        </div>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Prompt textarea */}
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">Custom Prompt</label>
                <p className="text-[11px] text-muted-foreground mb-3">
                  Leave blank to use the default prompt. When set, this replaces the default instruction sent
                  to Gemini. End your prompt with context like the type of business, tone, and any SEO goals.
                </p>
                <Textarea disabled={publishing || savingCta || savingPrompt || anyGenerating}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder={`e.g. You are a social media manager for a luxury cosmetics showroom in Sri Lanka. Analyse this product image and write an engaging Google Business Profile post. Mention visible brands and link them to our physical showroom for local SEO. Keep the tone warm and aspirational.`}
                  rows={6}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
                <p className="text-[10px] text-muted-foreground mt-1 text-right">{promptDraft.length} chars</p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 px-6 py-4 border-t border-border">
              <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                onClick={() => {
                  setPromptDraft("");
                }}
                className="text-xs text-muted-foreground hover:text-red-500 px-4 py-2 rounded-lg hover:bg-muted transition-colors"
              >
                Reset to default
              </Button>
              <div className="flex-1" />
              <Button disabled={publishing || savingCta || savingPrompt || anyGenerating} variant="ghost"
                onClick={() => setShowPromptSettings(false)}
                className="text-xs text-muted-foreground hover:text-foreground px-4 py-2 rounded-lg hover:bg-muted transition-colors"
              >
                Cancel
              </Button>
              <Button aria-busy={savingPrompt} variant="default"
                onClick={savePromptSettings}
                disabled={(publishing || savingCta || savingPrompt || anyGenerating) || (savingPrompt)}
                className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2 rounded-lg transition-colors"
              >{savingPrompt && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {savingPrompt ? "Saving…" : "Save"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
